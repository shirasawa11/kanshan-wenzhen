/**
 * 直答网关返回 HTML 时的处理（2026-11-17 真实事故回归）
 *
 * 事故现象：界面只显示「直答返回非 JSON: <!doctype html>…」，
 * 没有状态码、没有重试、分类器还把它判成「模型没按格式返回」。
 *
 * 覆盖：
 *   1. 503 + HTML → 自动重试，第二次拿到 JSON 应成功
 *   2. 401 + HTML → 不重试，错误串里带状态码
 *   3. 网关页错误必须被分类为 server（而不是 structure）
 *
 * 全部 mock fetch，**不消耗任何知乎额度**。
 * 运行：node node_modules\tsx\dist\cli.mjs scripts\tests\zhida-gateway.test.ts
 * 注意：受 MIN_GAP_MS 节流影响，整轮约 20-30 秒。
 */
import { zhida } from '../../src/lib/zhihu/client';
import { classifyError } from '../../src/lib/errors';

process.env.ZHIHU_ACCESS_SECRET ||= 'test-secret-not-real';
// 把节流与退避压到毫秒级，让整轮测试在 1 秒内跑完（真实值仍是 7s / 1.5s）
process.env.ZHIDA_MIN_GAP_MS = '5';
process.env.ZHIDA_SHORT_BACKOFF_MS = '5';

const HTML = `<!doctype html><html lang=zh-CN><meta charset=UTF-8><title></title><style>*{margin:0;padding:0}</style>`;

function htmlResponse(status: number) {
  return new Response(HTML, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

function jsonResponse(content: string) {
  return new Response(
    JSON.stringify({
      id: 'chatcmpl-test',
      object: 'chat.completion',
      model: 'zhida-fast-1p5',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

const realFetch = globalThis.fetch;
const T = Date.now().toString(36);

async function main() {
  const rows: Array<[string, boolean, string]> = [];

  // ---- 0. 200 + HTML（事故原型）：必须重试，不能只对 4xx/5xx 生效 ----
  {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return calls === 1 ? htmlResponse(200) : jsonResponse('收到');
    }) as typeof fetch;
    let out: string | null = null;
    let err: string | null = null;
    try {
      out = await zhida(`收到-${T}-case0`);
    } catch (e: any) {
      err = e.message;
    } finally {
      globalThis.fetch = realFetch;
    }
    rows.push([
      '200 + HTML（事故原型）：也重试，第二次拿到 JSON',
      calls === 2 && out === '收到' && !err,
      `fetch ${calls} 次，结果 ${JSON.stringify(out)}，抛错 ${err ?? '无'}`,
    ]);
  }

  // ---- 1. 先 503 HTML，重试后成功 ----
  {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return calls === 1 ? htmlResponse(503) : jsonResponse('收到');
    }) as typeof fetch;

    let out: string | null = null;
    let err: string | null = null;
    try {
      out = await zhida(`收到-${T}-case1`);
    } catch (e: any) {
      err = e.message;
    } finally {
      globalThis.fetch = realFetch;
    }
    rows.push([
      '503 + HTML：自动重试后拿到 JSON',
      calls === 2 && out === '收到' && !err,
      `fetch ${calls} 次，结果 ${JSON.stringify(out)}，抛错 ${err ?? '无'}`,
    ]);
  }

  // ---- 1b. 始终 503：必须恰好 4 次（retries=3），错误串带状态码 ----
  {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return htmlResponse(503);
    }) as typeof fetch;
    let err: string | null = null;
    try {
      await zhida(`收到-${T}-case1b`);
    } catch (e: any) {
      err = e.message;
    } finally {
      globalThis.fetch = realFetch;
    }
    rows.push([
      '始终 503：恰好重试 3 次（共 4 次请求），错误串含状态码与 content-type',
      calls === 4 && !!err && err.includes('HTTP 503') && err.includes('text/html'),
      `fetch ${calls} 次，抛错「${(err ?? '无').slice(0, 90)}…」`,
    ]);
  }

  // ---- 1c. 网络层失败（连接重置）后成功 ----
  {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) throw new Error('ECONNRESET');
      return jsonResponse('收到');
    }) as typeof fetch;
    let out: string | null = null;
    let err: string | null = null;
    try {
      out = await zhida(`收到-${T}-case1c`);
    } catch (e: any) {
      err = e.message;
    } finally {
      globalThis.fetch = realFetch;
    }
    rows.push([
      '网络层抛错（ECONNRESET）：也重试，第二次成功',
      calls === 2 && out === '收到' && !err,
      `fetch ${calls} 次，结果 ${JSON.stringify(out)}，抛错 ${err ?? '无'}`,
    ]);
  }

  // ---- 2. 401 + HTML：不重试，错误串带状态码 ----
  {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return htmlResponse(401);
    }) as typeof fetch;

    let err: string | null = null;
    try {
      await zhida(`收到-${T}-case2`);
    } catch (e: any) {
      err = e.message;
    } finally {
      globalThis.fetch = realFetch;
    }
    rows.push([
      '401 + HTML：不重试，错误串含状态码与 content-type',
      calls === 1 && !!err && err.includes('HTTP 401') && err.includes('text/html'),
      `fetch ${calls} 次，抛错「${(err ?? '无').slice(0, 90)}…」`,
    ]);

    // ---- 3. 分类必须是 server，不是 structure ----
    const kind = err ? classifyError(err).kind : 'n/a';
    rows.push([
      '网关页错误分类为 server（不是 structure）',
      kind === 'server',
      `classifyError → ${kind}`,
    ]);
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
