/**
 * 本机历史 + 知乎 uid 无损解析（一期）
 *
 * 覆盖：
 *   1. 写入后能读回
 *   2. 超过上限淘汰最旧
 *   3. 单条坏数据只丢那一条，不让整个历史打不开
 *   4. 存储写满：先砍半重试，仍失败才报 quota
 *   5. 按登录 uid 过滤（匿名记录不混入账号历史）
 *   6. uid 无损解析（超 JS 安全整数范围）
 *
 * 全部纯本地，**不消耗任何额度**。
 */
import {
  HISTORY_KEY,
  MAX_RECORDS,
  clearHistory,
  deleteRecord,
  listForOwner,
  loadHistory,
  saveRecord,
  buildRecord,
  type HistoryRecord,
  type StorageLike,
} from '../../src/lib/history';
import { extractUid } from '../../src/lib/zhihu/identity';

class FakeStorage implements StorageLike {
  map = new Map<string, string>();
  failNextWrites = 0;
  failReads = false;
  getItem(k: string) {
    if (this.failReads) throw new Error('read blocked');
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.failNextWrites > 0) {
      this.failNextWrites -= 1;
      throw new Error('QuotaExceededError');
    }
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

function card(id: string) {
  return {
    id,
    title: `解法 ${id}`,
    steps: ['步骤一'],
    premise: { stated: true, versions: [], platform: [], buildTool: null, scale: null, prerequisites: [] },
    applicability: 'fits' as const,
    evidence: [],
    confidence: 0.8,
  };
}

function rec(i: number, ownerUid: string | null = null): HistoryRecord {
  return buildRecord({
    input: `问题 ${i}`,
    answers: [],
    cards: [card(`c${i}`)],
    candidateCount: i,
    ownerUid,
  });
}

const rows: Array<[string, boolean, string]> = [];

async function main() {
  // ---- 1. 写入后读回 ----
  {
    const s = new FakeStorage();
    const r = rec(1);
    const res = saveRecord(r, s);
    const back = loadHistory(s);
    rows.push([
      '写入后能读回',
      res.ok && back.length === 1 && back[0].input === '问题 1' && back[0].cards[0].title === '解法 c1',
      `save=${JSON.stringify(res)}，读回 ${back.length} 条`,
    ]);
  }

  // ---- 2. 上限淘汰最旧 ----
  {
    const s = new FakeStorage();
    for (let i = 1; i <= MAX_RECORDS + 5; i++) {
      saveRecord({ ...rec(i), createdAt: 1000 + i }, s);
    }
    const back = loadHistory(s);
    rows.push([
      `超过 ${MAX_RECORDS} 条时淘汰最旧`,
      back.length === MAX_RECORDS && back[0].createdAt === 1000 + MAX_RECORDS + 5,
      `剩 ${back.length} 条，最新 createdAt=${back[0]?.createdAt}`,
    ]);
  }

  // ---- 3. 坏数据容错 ----
  {
    const s = new FakeStorage();
    saveRecord(rec(1), s);
    const raw = JSON.parse(s.getItem(HISTORY_KEY)!);
    raw.push({ id: 'broken' }); // 缺字段
    s.setItem(HISTORY_KEY, JSON.stringify(raw));
    const back = loadHistory(s);
    rows.push([
      '单条坏数据只丢那一条',
      back.length === 1 && back[0].id !== 'broken',
      `读回 ${back.length} 条（坏数据已丢弃）`,
    ]);
  }

  // ---- 4. 写满时砍半重试 ----
  {
    const s = new FakeStorage();
    for (let i = 0; i < 10; i++) saveRecord({ ...rec(i), createdAt: 1000 + i }, s);
    s.failNextWrites = 1; // 下一次写入失败一次
    const res = saveRecord({ ...rec(99), createdAt: 9999 }, s);
    const back = loadHistory(s);
    rows.push([
      '写入失败一次：砍半后成功，并报告淘汰数量',
      res.ok && back.length <= 10 && back.some((r) => r.input === '问题 99'),
      `结果 ${JSON.stringify(res)}，最终 ${back.length} 条`,
    ]);
  }

  // ---- 4b. 一直写不进去：报 quota ----
  {
    const s = new FakeStorage();
    s.failNextWrites = 99;
    const res = saveRecord(rec(1), s);
    rows.push(['持续写不进去：返回 quota 而不是静默丢失', !res.ok && res.reason === 'quota', `结果 ${JSON.stringify(res)}`]);
  }

  // ---- 5. 按 uid 过滤 ----
  {
    const s = new FakeStorage();
    saveRecord(rec(1, 'uid-A'), s);
    saveRecord(rec(2, 'uid-B'), s);
    saveRecord(rec(3, null), s);
    const all = loadHistory(s);
    const a = listForOwner(all, 'uid-A');
    const anon = listForOwner(all, null);
    rows.push([
      '按登录 uid 过滤：账号只看到自己的，匿名单独',
      a.length === 1 && a[0].input === '问题 1' && anon.length === 1 && anon[0].input === '问题 3',
      `A=${a.length} 条，匿名=${anon.length} 条，总 ${all.length} 条`,
    ]);
  }

  // ---- 5b. 删除与清空 ----
  {
    const s = new FakeStorage();
    const r1 = rec(1);
    saveRecord(r1, s);
    saveRecord(rec(2), s);
    deleteRecord(r1.id, s);
    const afterDelete = loadHistory(s).length;
    clearHistory(s);
    const afterClear = loadHistory(s).length;
    rows.push(['删除单条 / 清空全部', afterDelete === 1 && afterClear === 0, `删除后 ${afterDelete} 条，清空后 ${afterClear} 条`]);
  }

  // ---- 6. uid 无损解析 ----
  {
    const raw = '{"uid":969570047710216200,"hash_id":"0e4f7a","name":"张三"}';
    const uid = extractUid(raw);
    // 2^53+1 是必然失真的典型值，用来说明"为什么不能先 JSON.parse"
    const lossyRaw = '{"uid":9007199254740993}';
    const lossy = String(JSON.parse(lossyRaw).uid);
    rows.push([
      'uid 无损解析（超 JS 安全整数范围）',
      uid === '969570047710216200' && extractUid(lossyRaw) === '9007199254740993',
      `真实 uid 提取=${uid}；2^53+1 提取=${extractUid(lossyRaw)}，若走 JSON.parse 会变成 ${lossy}`,
    ]);
  }

  // ---- 7. uid 出现多次：必须 fail-closed ----
  {
    const ambiguous = '{"author":{"uid":999},"uid":123}';
    // JSON 字符串里的引号是转义的（\"uid\"），原始文本层面不会被误命中
    const inName = '{"name":"x \\"uid\\":123","uid":456}';
    rows.push([
      'uid 出现多次 → 返回 null；字符串内嵌的不算（转义后不命中）',
      extractUid(ambiguous) === null && extractUid(inName) === '456',
      `嵌套对象=${extractUid(ambiguous)}，昵称含 uid=${extractUid(inName)}（取到真实的 456）`,
    ]);
  }

  // ---- 8. 读失败时不得覆盖写 ----
  {
    const s = new FakeStorage();
    saveRecord(rec(1), s);
    const before = s.getItem(HISTORY_KEY);
    s.failReads = true; // 之后读一律抛错
    const saved = saveRecord(rec(2), s);
    const deleted = deleteRecord('whatever', s);
    s.failReads = false;
    const after = s.getItem(HISTORY_KEY);
    rows.push([
      '读失败时拒绝写入，已有数据不被冲掉',
      !saved.ok && saved.reason === 'unavailable' && deleted === false && before === after,
      `save=${JSON.stringify(saved)}，delete=${deleted}，数据是否原样：${before === after}`,
    ]);
  }

  // ---- 9. 删除成功返回 true ----
  {
    const s = new FakeStorage();
    const r = rec(1);
    saveRecord(r, s);
    rows.push(['删除成功返回 true', deleteRecord(r.id, s) === true, `返回 ${deleteRecord('x', s)}（不存在时返回 false）`]);
  }

  let pass = 0;
  for (const [name, ok, detail] of rows) {
    if (ok) pass++;
    console.log(`${ok ? '✓' : '✗'} ${name}`);
    console.log(`   ${detail}`);
  }
  console.log(`\n${pass}/${rows.length} 通过`);
  if (pass !== rows.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
