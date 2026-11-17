/**
 * `multiAngleSearch` 的失败处理单测（O29）
 *
 * 覆盖：失败重试 / 持续失败 / 全部失败抛错 / 合法空结果 / 双端点失败计数 /
 *       聚合错误串的原因透传与分类（auth vs rate）
 *
 * 全部用 mock fetch，**不消耗任何知乎额度**。
 * 运行：node node_modules\tsx\dist\cli.mjs scripts\tests\multi-angle-search.test.ts
 */
import { multiAngleSearch } from '../../src/lib/zhihu/client';
import { classifyError } from '../../src/lib/errors';

// client 的 headers() 在发请求前会读这个变量；mock fetch 下不需要真实值
process.env.ZHIHU_ACCESS_SECRET ||= 'test-secret-not-real';

/** 造一个合法检索响应 */
function okResponse(query: string) {
  return new Response(
    JSON.stringify({
      Code: 0,
      Message: 'success',
      Data: {
        HasMore: false,
        Items: [
          {
            Title: `关于 ${query} 的内容`,
            ContentType: 'Article',
            ContentID: `id-${query}`,
            ContentText: '正文',
            Url: `https://zhuanlan.zhihu.com/p/${encodeURIComponent(query)}`,
            CommentCount: 0,
            VoteUpCount: 1,
            AuthorName: 'a',
            AuthorAvatar: '',
            AuthorBadge: '1',
            AuthorBadgeText: '',
            EditTime: 1700000000,
            AuthorityLevel: '3',
          },
        ],
      },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function emptyResponse() {
  return new Response(JSON.stringify({ Code: 0, Message: 'success', Data: { HasMore: false, Items: [] } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function rateLimited() {
  return new Response(JSON.stringify({ Code: 30001, Message: 'rate limit' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

const realFetch = globalThis.fetch;

async function scenario(
  name: string,
  handler: (url: string, call: number) => Response,
  queries: string[],
  includeGlobal = false,
) {
  let call = 0;
  globalThis.fetch = (async (input: any) => {
    call += 1;
    return handler(String(input), call);
  }) as typeof fetch;

  const failures: Array<{ query: string; endpoint: string; message: string }> = [];
  let result: unknown = null;
  let thrown: string | null = null;
  try {
    result = await multiAngleSearch(queries, {
      includeGlobal,
      onQueryFailure: (i) => failures.push({ query: i.query, endpoint: i.endpoint, message: i.error.message }),
    });
  } catch (e: any) {
    thrown = e.message;
  } finally {
    globalThis.fetch = realFetch;
  }
  return { name, call, result, failures, thrown };
}

async function main() {
  /**
   * 每次运行换一批 query 名，避免命中上一次的 L2 缓存。
   * 否则第二次跑时 fetch 调用次数会变成 0，断言全错——这不是代码错，是测试没隔离。
   */
  const T = Date.now().toString(36);
  const q = (name: string) => `${name}-${T}`;

  // 场景 1：第一次 30001，重试成功
  const s1 = await scenario(
    '失败一次后重试成功',
    (_url, n) => (n === 1 ? rateLimited() : okResponse(q('retry-ok'))),
    [q('retry-ok')],
  );

  // 场景 2：某条 query 永远失败，另一条正常
  const s2 = await scenario(
    '一条 query 持续失败',
    (url) => (url.includes('dead-query') ? rateLimited() : okResponse(q('alive-query'))),
    [q('dead-query'), q('alive-query')],
  );

  // 场景 3：全部失败 → 应抛错
  const s3 = await scenario('全部失败', () => rateLimited(), [q('all-fail-1'), q('all-fail-2')]);

  // 场景 4：接口正常但返回 0 条 → 不得抛错（合法空结果）
  const s4 = await scenario('接口正常但无内容', () => emptyResponse(), [q('empty-query')]);

  // 场景 5：同一 query 的两个端点都失败 → 上报 2 次（计的是请求数，不是 query 数）
  const s5 = await scenario(
    '一个 query 两个端点都挂',
    (url) => (url.includes('double-dead') ? rateLimited() : okResponse(q('alive-2'))),
    [q('double-dead'), q('alive-2')],
    true,
  );

  // 场景 6：底层是鉴权错误 → 聚合串必须带着它，分类器要判成 auth 而不是 rate
  const s6 = await scenario(
    '全失败但底层是鉴权错误',
    () => {
      throw new Error('ZHIHU_ACCESS_SECRET 未设置。运行 npm run check-env 检查环境。');
    },
    [q('auth-dead-1'), q('auth-dead-2')],
  );

  const rows: Array<[string, boolean, string]> = [
    [
      '失败一次后重试成功：候选非空、无失败回调',
      s1.call === 2 && (s1.result as any[]).length === 1 && s1.failures.length === 0 && !s1.thrown,
      `fetch 调用 ${s1.call} 次，候选 ${(s1.result as any[])?.length ?? 'n/a'}，失败回调 ${s1.failures.length}，抛错 ${s1.thrown ?? '无'}`,
    ],
    [
      '一条持续失败：另一条候选保留、回调被调用一次',
      s2.call === 3 && (s2.result as any[]).length === 1 && s2.failures.length === 1 && !s2.thrown,
      `fetch 调用 ${s2.call} 次，候选 ${(s2.result as any[])?.length ?? 'n/a'}，失败回调 ${s2.failures.length}，抛错 ${s2.thrown ?? '无'}`,
    ],
    [
      '全部失败：抛出可读错误（不是返回空数组）',
      !!s3.thrown && s3.failures.length === 2 && s3.result === null,
      `抛错「${s3.thrown ?? '无'}」，失败回调 ${s3.failures.length} 次`,
    ],
    [
      '接口正常但 0 条：返回空数组、不抛错（不误伤合法空结果）',
      !s4.thrown && Array.isArray(s4.result) && (s4.result as any[]).length === 0 && s4.failures.length === 0,
      `候选 ${(s4.result as any[])?.length ?? 'n/a'}，抛错 ${s4.thrown ?? '无'}，失败回调 ${s4.failures.length}`,
    ],
    [
      '一个 query 两个端点都挂：上报 2 次（按请求计），另一 query 的候选保留',
      s5.failures.length === 2 && (s5.result as any[]).length === 1 && !s5.thrown,
      `失败回调 ${s5.failures.length} 次（${s5.failures.map((f) => f.endpoint).join('/')}），候选 ${(s5.result as any[])?.length ?? 'n/a'}`,
    ],
    [
      '全失败但底层是鉴权错误：错误串带原因，分类为 auth（不是 rate）',
      !!s6.thrown && s6.thrown.includes('ZHIHU_ACCESS_SECRET') && classifyError(s6.thrown).kind === 'auth',
      `抛错「${(s6.thrown ?? '无').slice(0, 60)}…」→ 分类 ${s6.thrown ? classifyError(s6.thrown).kind : 'n/a'}`,
    ],
    [
      '全失败且底层是限流：分类为 rate',
      !!s3.thrown && classifyError(s3.thrown).kind === 'rate',
      `分类 ${s3.thrown ? classifyError(s3.thrown).kind : 'n/a'}`,
    ],
  ];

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
