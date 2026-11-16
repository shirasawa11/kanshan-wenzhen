#!/usr/bin/env node
/**
 * 直答 API 速率上限探测
 *
 * 背景：快速连续调用在第 4 次触发 429；20s 间隔下 4 次调用零 429。
 * 本脚本二分探测可用间隔，确定架构需要的并发/节流策略。
 *
 * 用法：node scripts/probe-zhida-rate.mjs
 */

const SECRET = process.env.ZHIHU_ACCESS_SECRET;
if (!SECRET) { console.error('ZHIHU_ACCESS_SECRET 未设置'); process.exit(1); }

const URL = 'https://developer.zhihu.com/v1/chat/completions';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (s) => `\x1b[32m✓\x1b[0m ${s}`;
const bad = (s) => `\x1b[31m✗\x1b[0m ${s}`;

async function ping() {
  const t0 = Date.now();
  try {
    const res = await fetch(URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${SECRET}`,
        'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'zhida-fast-1p5',
        messages: [{ role: 'user', content: '回复一个字：好' }],
        stream: false,
      }),
    });
    return { status: res.status, ms: Date.now() - t0 };
  } catch (e) {
    return { status: 0, err: e.message, ms: Date.now() - t0 };
  }
}

console.log('='.repeat(70));
console.log('直答 API 速率上限探测');
console.log('='.repeat(70));

// 先等一段时间确保窗口重置
console.log('\n等待 30s 让速率窗口重置...');
await sleep(30000);

for (const gap of [10000, 6000, 3000]) {
  console.log(`\n【间隔 ${gap / 1000}s】连续 4 次调用`);
  let fail = 0;
  for (let i = 1; i <= 4; i++) {
    const r = await ping();
    const tag = r.status === 200 ? ok(`第${i}次 200 (${r.ms}ms)`)
              : r.status === 429 ? bad(`第${i}次 429 限流`)
              : bad(`第${i}次 ${r.status} ${r.err ?? ''}`);
    console.log('  ' + tag);
    if (r.status !== 200) fail++;
    if (i < 4) await sleep(gap);
  }
  console.log(`  → ${fail === 0 ? ok(`间隔 ${gap / 1000}s 可用`) : bad(`间隔 ${gap / 1000}s 有 ${fail} 次失败`)}`);
  if (fail > 0) {
    console.log(`\n结论：安全间隔应 > ${gap / 1000}s`);
    break;
  }
  console.log('  等待 30s 后测试更短间隔...');
  await sleep(30000);
}

console.log('\n' + '='.repeat(70) + '\n');
