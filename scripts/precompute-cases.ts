/**
 * Demo 预计算落盘
 *
 * ★ 为什么必须有这个脚本（计划书 §5.5 原则二、§9-R2）：
 *   直答实测约每窗口 3 次调用，第 4 次即 429。
 *   一次完整问诊要 2 次直答 + 十余次检索，现场连演两个 case 必然触发限流。
 *
 * 做法：
 *   跑一遍真实管线，把途中产生的全部缓存条目（检索结果 + 直答响应）
 *   录制下来提升为 L3 预计算结果。cacheGet 的查找顺序是 L3 → L1 → L2 → remote，
 *   因此 Demo 现场会直接命中 L3，**零网络调用**。
 *
 * 用法：
 *   npm run precompute                 预计算全部 case
 *   npm run precompute -- case-001     只预计算指定 case
 *   npm run precompute -- --verify     只校验已有预计算是否可离线命中
 *   npm run precompute -- --clean      清空后重新预计算
 */

import { readFile, readdir, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { diagnose } from '../src/lib/pipeline';
import { zhida } from '../src/lib/zhihu/client';
import {
  startRecording,
  stopRecording,
  precomputedFileName,
  PRECOMPUTED_DIR,
  cacheStats,
} from '../src/lib/cache';

const CASES_DIR = join(process.cwd(), 'cases');
const MANIFEST = join(PRECOMPUTED_DIR, 'manifest.json');

const g = (s: string) => `\x1b[32m${s}\x1b[0m`;
const r = (s: string) => `\x1b[31m${s}\x1b[0m`;
const y = (s: string) => `\x1b[33m${s}\x1b[0m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

interface CaseFile {
  id: string;
  domain: string;
  isDemoPrimary?: boolean;
  title: string;
  userInput: string;
}

interface ManifestEntry {
  caseId: string;
  title: string;
  isDemoPrimary: boolean;
  userInput: string;
  cardCount: number;
  candidateCount: number;
  /** 直答对照基线是否已预热（§4.4 对照视图依赖它） */
  baselineOk: boolean;
  cacheKeys: string[];
  elapsedMs: number;
  computedAt: string;
}

async function loadCases(filter?: string): Promise<CaseFile[]> {
  const files = (await readdir(CASES_DIR)).filter(
    (f) => f.startsWith('case-') && f.endsWith('.json'),
  );
  const out: CaseFile[] = [];
  for (const f of files) {
    const c = JSON.parse(await readFile(join(CASES_DIR, f), 'utf8')) as CaseFile;
    if (!filter || c.id === filter) out.push(c);
  }
  // Demo 主 case 优先预计算，确保它一定成功
  return out.sort((a, b) => {
    if (a.isDemoPrimary !== b.isDemoPrimary) return a.isDemoPrimary ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

/** 预计算期间失败的检索条数。非 0 就意味着 L3 里有洞，现场会打网络 */
let failedSearches = 0;

async function precomputeOne(c: CaseFile): Promise<ManifestEntry | null> {
  const star = c.isDemoPrimary ? '★ ' : '  ';
  console.log(`\n${star}${c.id} ${c.title}`);

  const t0 = Date.now();
  startRecording();
  try {
    const res = await diagnose(c.userInput, {
      onProgress: (e) => {
        if (e.type === 'search:done') {
          console.log(dim(`    检索 ${e.candidateCount} 条候选，${e.withCommentCount} 条带评论`));
          if (e.failedCount > 0) {
            failedSearches += e.failedCount;
            console.log(
              `    ${r('✗')} ${r(`${e.failedCount} 条检索失败`)}（重试后仍未成功）——预计算不可用于零网络 Demo`,
            );
          }
        }
        if (e.type === 'extract:done') {
          console.log(dim(`    抽取 ${e.solutionCount} 个解法`));
        }
      },
    });

    // ★ 同时预热直答对照基线（§4.4 对照视图）。
    //   不做这一步的话，Demo 现场勾选「与知乎直答对照」会额外发起一次直答调用，
    //   叠加主管线的 2 次，极易触发 429。
    let baselineOk = true;
    try {
      await zhida(c.userInput, { model: 'zhida-fast-1p5' });
      console.log(dim('    直答对照基线已预热'));
    } catch (e: any) {
      baselineOk = false;
      console.log(`    ${y('!')} 直答基线预热失败: ${e.message}`);
    }

    const recorded = stopRecording();
    await mkdir(PRECOMPUTED_DIR, { recursive: true });

    // 把录制到的缓存条目写入 L3
    for (const [key, value] of recorded) {
      await writeFile(join(PRECOMPUTED_DIR, precomputedFileName(key)), value, 'utf8');
    }

    const elapsed = Date.now() - t0;
    console.log(
      `    ${g('✓')} ${res.cards.length} 张卡片 | 落盘 ${recorded.size} 个缓存条目 | ${(elapsed / 1000).toFixed(1)}s`,
    );

    return {
      caseId: c.id,
      title: c.title,
      isDemoPrimary: !!c.isDemoPrimary,
      userInput: c.userInput,
      cardCount: res.cards.length,
      candidateCount: res.candidateCount,
      baselineOk,
      cacheKeys: [...recorded.keys()],
      elapsedMs: elapsed,
      computedAt: new Date().toISOString(),
    };
  } catch (e: any) {
    stopRecording();
    console.log(`    ${r('✗')} ${e.message}`);
    return null;
  }
}

/**
 * 离线校验：清空内存缓存后重跑，确认全程命中 L3。
 *
 * 这一步是关键——只有它能证明 Demo 现场真的不会发网络请求。
 */
async function verify(entries: ManifestEntry[]): Promise<boolean> {
  console.log(`\n${'='.repeat(70)}`);
  console.log('离线校验：清空内存缓存后重跑，确认零网络调用');
  console.log('='.repeat(70));

  // 拦截 fetch，任何网络调用都视为校验失败
  const realFetch = globalThis.fetch;
  let networkCalls = 0;
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    networkCalls++;
    const url = typeof args[0] === 'string' ? args[0] : String(args[0]);
    console.log(`    ${r('网络调用')} ${url.slice(0, 70)}`);
    return realFetch(...args);
  }) as typeof fetch;

  let allPass = true;
  try {
    for (const entry of entries) {
      cacheStats.clear(); // 清 L1，强制走 L3
      networkCalls = 0;
      const t0 = Date.now();
      try {
        const res = await diagnose(entry.userInput);
        // 同时校验直答对照基线——Demo 勾选对照时会调它
        await zhida(entry.userInput, { model: 'zhida-fast-1p5' });
        const ms = Date.now() - t0;
        const pass = networkCalls === 0 && res.cards.length > 0;
        if (!pass) allPass = false;
        console.log(
          `  ${pass ? g('✓') : r('✗')} ${entry.caseId} | ${res.cards.length} 张卡片 + 直答基线 | ` +
            `网络调用 ${networkCalls === 0 ? g('0') : r(String(networkCalls))} | ${ms}ms`,
        );
      } catch (e: any) {
        allPass = false;
        console.log(`  ${r('✗')} ${entry.caseId} 失败: ${e.message}`);
      }
    }
  } finally {
    globalThis.fetch = realFetch;
  }
  return allPass;
}

async function main() {
  const args = process.argv.slice(2);
  const only = args.find((a) => a.startsWith('case-'));
  const verifyOnly = args.includes('--verify');
  const clean = args.includes('--clean');

  console.log('='.repeat(70));
  console.log('Demo 预计算落盘');
  console.log('='.repeat(70));

  if (verifyOnly) {
    if (!existsSync(MANIFEST)) {
      console.log(r('\n未找到 manifest.json，请先运行 npm run precompute'));
      process.exitCode = 1;
      return;
    }
    const manifest = JSON.parse(await readFile(MANIFEST, 'utf8')) as {
      entries: ManifestEntry[];
    };
    const pass = await verify(manifest.entries);
    console.log(`\n${pass ? g('全部通过，Demo 现场零网络调用') : r('存在未命中项，不可用于 Demo')}`);
    process.exitCode = pass ? 0 : 1;
    return;
  }

  if (clean && existsSync(PRECOMPUTED_DIR)) {
    await rm(PRECOMPUTED_DIR, { recursive: true, force: true });
    console.log(y('\n已清空旧的预计算结果'));
  }

  const cases = await loadCases(only);
  if (!cases.length) {
    console.log(r(`\n未找到 case${only ? `: ${only}` : ''}`));
    process.exitCode = 1;
    return;
  }

  console.log(`\n待预计算: ${cases.length} 个 case`);
  console.log(y('注意：直答限流约每窗口 3 次，本过程会自动节流，预计耗时较长'));

  const entries: ManifestEntry[] = [];
  for (const c of cases) {
    const e = await precomputeOne(c);
    if (e) entries.push(e);
  }

  await mkdir(PRECOMPUTED_DIR, { recursive: true });

  /**
   * 记账以**磁盘上真实存在的条目**为准，而不是"本次录制到了多少"。
   *
   * ★ 为什么（2026-11-17 实测）：增量重跑时，大部分条目会命中已有的 L2/L3，
   *   本次只录到几个新键，manifest 于是写成 `totalCacheKeys: 3`，
   *   而目录里实际有 17 个条目。数字对不上会让人误以为缓存不全，
   *   进而重跑一次预计算——既浪费时间又白白消耗直答额度。
   */
  const onDisk = (await readdir(PRECOMPUTED_DIR)).filter(
    (f) => f.endsWith('.json') && f !== 'manifest.json',
  );
  const diskKeys = onDisk.map((f) => f.replace(/\.json$/, '').replace(/_([^_]+)$/, ':$1'));

  await writeFile(
    MANIFEST,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        note: '由 npm run precompute 生成。Demo 现场依赖本目录实现零网络调用，请勿手动删除。',
        caseCount: entries.length,
        totalCacheKeys: diskKeys.length,
        entries:
          cases.length === 1
            ? entries.map((e) => ({ ...e, cacheKeys: diskKeys }))
            : entries,
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  console.log(`\n${'='.repeat(70)}`);
  console.log(
    `预计算完成: ${entries.length}/${cases.length} 个 case | ` +
      `目录内共 ${diskKeys.length} 个缓存条目`,
  );

  /**
   * 有 case 整体失败（例如检索全挂、直接抛错）时，`entries` 会比 `cases` 少。
   * 这种情况必须判失败——否则"某个 case 挂了但另一个成功"会让进程以 exit 0 结束，
   * 恰好把「检索全失败」这条最需要报警的路径漏掉。
   */
  if (entries.length !== cases.length) {
    console.log(
      r(`✗ ${cases.length - entries.length}/${cases.length} 个 case 预计算失败，Demo 不可依赖本次结果`),
    );
    process.exitCode = 1;
  }

  if (entries.length) {
    const pass = await verify(entries);
    const complete = entries.length === cases.length && failedSearches === 0;
    console.log(`\n${'='.repeat(70)}`);
    if (pass && complete) {
      console.log(g('✓ 离线校验通过，Demo 现场零网络调用'));
    } else if (pass && !complete) {
      // 缓存能命中，但预计算本身有洞：不能说"通过"，否则和上面的 ✗ 自相矛盾
      console.log(y('△ 离线校验通过，但本次预计算有失败项（见上方 ✗），Demo 不可依赖本次结果'));
      process.exitCode = 1;
    } else {
      console.log(r('✗ 离线校验未全部通过，现场仍有 429 风险'));
      process.exitCode = 1;
    }
    if (failedSearches > 0) {
      console.log(
        r(`✗ 本次预计算有 ${failedSearches} 条检索失败，对应 query 未落盘——现场可能穿透到网络`),
      );
      process.exitCode = 1;
    }
    console.log('='.repeat(70) + '\n');
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
