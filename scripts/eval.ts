/**
 * 离线评测脚本
 *
 * 用 cases/ 下的真实 case 跑完整管线，对照 groundTruth 与 expectedBehavior 打分。
 *
 * ★ P1 阶段只跑这个脚本，不碰 UI（计划书 §8.2）。
 *   产品成败全在解法卡质量，先把内容跑到满意再包界面。
 *
 * 用法：
 *   npm run eval              跑全部 case
 *   npm run eval -- case-001  只跑指定 case
 *   npm run eval -- --dry     只做检索与重排，不调直答（省配额）
 */

import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { diagnose, deconstruct } from '../src/lib/pipeline';
import { multiAngleSearch } from '../src/lib/zhihu/client';
import { rankCandidates } from '../src/lib/scoring';

const CASES_DIR = join(process.cwd(), 'cases');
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
  groundTruth?: {
    evidenceUrl?: string;
    evidenceUrls?: string[];
    keyInsightFromComment?: boolean;
    solutions?: Array<{ name: string; premise?: string }>;
  };
  expectedBehavior?: Record<string, unknown>;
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
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * 检查目标证据是否被检索到，以及排在第几。
 *
 * 支持两种匹配模式：
 *   - answer 级：完整 URL 相等
 *   - question 级：候选 URL 以目标问题 URL 为前缀
 *     （知乎同一问题下有多条回答，接口返回的具体 answer 会变，
 *      用单条 answer URL 作锚点不稳定——见 case-009 标注修正记录）
 */
function findTargetRank(
  ranked: Array<{ item: { Url: string } }>,
  targets: string[],
): { found: boolean; rank: number } {
  if (!targets.length) return { found: false, rank: -1 };
  const norm = (u: string) => u.split('?')[0].replace(/\/$/, '');
  const match = (candidate: string, target: string) => {
    const c = norm(candidate);
    const t = norm(target);
    return c === t || c.startsWith(t + '/');
  };
  for (let i = 0; i < ranked.length; i++) {
    if (targets.some((t) => match(ranked[i].item.Url, t))) {
      return { found: true, rank: i + 1 };
    }
  }
  return { found: false, rank: -1 };
}

async function evalDry(c: CaseFile) {
  console.log(`\n${'='.repeat(74)}`);
  console.log(`${c.isDemoPrimary ? '★ ' : ''}${c.id} [${c.domain}] ${c.title}`);
  console.log('='.repeat(74));

  const { profile, queries } = await deconstruct(c.userInput);
  console.log(`\n  症状: ${profile.symptom.slice(0, 60)}`);
  console.log(`  环境: platform=${profile.environment.platform} buildTool=${profile.environment.buildTool} hardware=${profile.environment.hardware}`);
  console.log(`  缺失关键条件: ${profile.missingCritical.length ? y(profile.missingCritical.join(' / ')) : dim('无')}`);
  console.log(`  检索角度 (${queries.length}):`);
  queries.forEach((q, i) => console.log(dim(`    ${i + 1}. ${q}`)));

  const candidates = await multiAngleSearch(queries);
  const withCmt = candidates.filter((x) => x.CommentInfoList?.length).length;
  console.log(`\n  候选: ${candidates.length} 条，其中 ${withCmt} 条带评论`);

  const ranked = rankCandidates(candidates, profile);
  const targets = [
    ...(c.groundTruth?.evidenceUrl ? [c.groundTruth.evidenceUrl] : []),
    ...(c.groundTruth?.evidenceUrls ?? []),
  ];
  const hit = findTargetRank(ranked, targets);
  console.log(
    `  目标证据: ${hit.found ? g(`命中，重排后第 ${hit.rank} 位`) : targets.length ? r('未检索到') : dim('本 case 未指定')}`,
  );

  console.log('\n  重排 Top5:');
  ranked.slice(0, 5).forEach((x, i) => {
    const isTarget = targets.some((t) => x.item.Url.split('?')[0] === t.split('?')[0]);
    const tag = isTarget ? g(' ← 目标') : '';
    console.log(
      `    ${i + 1}. [${x.score.toFixed(3)}] 赞${x.item.VoteUpCount} 权威${x.item.AuthorityLevel} ${x.item.Title.slice(0, 36)}${tag}`,
    );
  });

  return { id: c.id, found: hit.found, rank: hit.rank, candidates: candidates.length };
}

async function evalFull(c: CaseFile) {
  console.log(`\n${'='.repeat(74)}`);
  console.log(`${c.isDemoPrimary ? '★ ' : ''}${c.id} [${c.domain}] ${c.title}`);
  console.log('='.repeat(74));

  const res = await diagnose(c.userInput, {
    onProgress: (e) => {
      if (e.type === 'deconstruct:done') {
        console.log(`  ${dim('解构完成')} 缺失条件: ${e.profile.missingCritical.length ? y(e.profile.missingCritical.join('/')) : '无'}`);
        console.log(`  ${dim('检索角度:')} ${e.queries.length} 条`);
      }
      if (e.type === 'search:done') console.log(`  ${dim('检索完成')} ${e.candidateCount} 条候选，${e.withCommentCount} 条带评论`);
      if (e.type === 'extract:done') console.log(`  ${dim('抽取完成')} ${e.solutionCount} 个解法`);
    },
  });

  console.log(`\n  解法卡 (${res.cards.length}):`);
  for (const card of res.cards) {
    const badge =
      card.applicability === 'fits' ? g('[适用]')
      : card.applicability === 'conflicts' ? r('[冲突]')
      : y('[条件未知]');
    console.log(`\n    ${badge} ${card.title}`);
    console.log(`      前提: versions=${JSON.stringify(card.premise.versions)} platform=${JSON.stringify(card.premise.platform)} buildTool=${JSON.stringify(card.premise.buildTool)}`);
    console.log(`      stated=${card.premise.stated ? g('true (原文声明)') : y('false (系统推断)')}  confidence=${card.confidence}`);
    if (card.conflictReason) console.log(`      冲突原因: ${r(card.conflictReason)}`);
    if (card.staleness?.warning) console.log(`      ${y('⚠ ' + card.staleness.warning)}`);
    const fromCmt = card.evidence.filter((e) => e.fromComment).length;
    console.log(`      证据 ${card.evidence.length} 条${fromCmt ? g(`，其中 ${fromCmt} 条来自评论`) : ''}`);
    card.evidence.slice(0, 2).forEach((e) => {
      console.log(dim(`        · ${e.fromComment ? '[评论] ' : ''}赞${e.voteUpCount} 权威${e.authorityLevel} ${e.title.slice(0, 40)}`));
    });
  }

  const targets = [
    ...(c.groundTruth?.evidenceUrl ? [c.groundTruth.evidenceUrl] : []),
    ...(c.groundTruth?.evidenceUrls ?? []),
  ];
  const norm = (u: string) => u.split('?')[0].replace(/\/$/, '');
  const allUrls = res.cards.flatMap((x) => x.evidence.map((e) => norm(e.url)));
  const hitTarget = targets.some((t) =>
    allUrls.some((u) => u === norm(t) || u.startsWith(norm(t) + '/')),
  );
  const expectComment = c.groundTruth?.keyInsightFromComment === true;
  const hasComment = res.cards.some((x) => x.evidence.some((e) => e.fromComment));

  console.log('\n  验收:');
  console.log(`    目标证据被引用: ${targets.length ? (hitTarget ? g('是') : r('否')) : dim('未指定')}`);
  console.log(`    产出解法卡:     ${res.cards.length >= 1 ? g(`${res.cards.length} 张`) : r('0 张')}`);
  if (expectComment) console.log(`    评论证据标注:   ${hasComment ? g('是') : r('否，但本 case 期望有')}`);

  return { id: c.id, cards: res.cards.length, hitTarget, hasComment, expectComment };
}

// ============ main ============
async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry');
  const only = args.find((a) => a.startsWith('case-'));

  const cases = await loadCases(only);
  if (!cases.length) {
    console.error(`未找到 case${only ? `: ${only}` : ''}`);
    process.exitCode = 1;
    return;
  }

  console.log(`\n评测模式: ${dry ? '检索与重排（不调直答，省配额）' : '完整管线'}`);
  console.log(`待跑 case: ${cases.length} 个\n`);

  const results: any[] = [];
  for (const c of cases) {
    try {
      results.push(dry ? await evalDry(c) : await evalFull(c));
    } catch (e: any) {
      console.log(`\n  ${r('失败')}: ${e.message}`);
      results.push({ id: c.id, error: e.message });
    }
  }

  console.log(`\n${'='.repeat(74)}`);
  console.log('汇总');
  console.log('='.repeat(74));
  const okCount = results.filter((x) => !x.error && (dry ? x.found : x.cards > 0)).length;
  console.log(`  通过: ${okCount}/${results.length}`);
  console.log(`  P1 验收标准: ≥7/10 能产出「前提准确、适用性正确、证据可追溯」的解法卡`);
  console.log('='.repeat(74) + '\n');
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
