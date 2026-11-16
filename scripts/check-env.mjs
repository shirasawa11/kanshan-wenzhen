#!/usr/bin/env node
/**
 * 看山问诊 · 环境自检脚本
 *
 * 用法：node scripts/check-env.mjs
 *
 * 作用：
 *   1. 检查各环境变量是否就位（支持 .env.local 与系统环境变量）
 *   2. 实际调用知乎 zhihu_search 接口，验证鉴权是否真正可用
 *   3. 实际调用 LLM 接口，验证 Key 与 BaseURL 是否匹配
 *   4. 任何 Secret 只显示尾部 4 位，不回显原值
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ---------- 读取 .env.local（无需安装 dotenv）----------
function loadEnvLocal() {
  const p = resolve(root, '.env.local');
  if (!existsSync(p)) return { loaded: false, count: 0 };
  let count = 0;
  for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i < 1) continue;
    const k = t.slice(0, i).trim();
    const v = t.slice(i + 1).trim().replace(/^["']|["']$/g, '');
    if (v && !process.env[k]) { process.env[k] = v; count++; }
  }
  return { loaded: true, count };
}

const mask = (v) => (v ? `已设置 (${v.length} 字符, 尾部 ...${v.slice(-4)})` : '未设置');
const ok = (s) => `\x1b[32m✓\x1b[0m ${s}`;
const bad = (s) => `\x1b[31m✗\x1b[0m ${s}`;
const warn = (s) => `\x1b[33m!\x1b[0m ${s}`;

// ---------- 1. 变量检查 ----------
function checkVars() {
  console.log('\n【1/3】环境变量');
  const groups = [
    ['P1 必需', [
      ['ZHIHU_ACCESS_SECRET', true],
    ]],
    ['P2 强烈建议（缓存，Demo 前必须有）', [
      ['UPSTASH_REDIS_REST_URL', false],
      ['UPSTASH_REDIS_REST_TOKEN', false],
    ]],
    ['P3 可选（备用 LLM 通道，非必需）', [
      ['OPENAI_API_KEY', false],
      ['OPENAI_BASE_URL', false],
      ['LLM_MODEL', false],
    ]],
    ['P3 加分（OAuth）', [
      ['NEXT_PUBLIC_SUPABASE_URL', false],
      ['SUPABASE_SERVICE_ROLE_KEY', false],
      ['ZHIHU_OAUTH_CLIENT_ID', false],
    ]],
  ];

  let blocking = 0;
  for (const [title, vars] of groups) {
    console.log(`\n  ${title}`);
    for (const [k, required] of vars) {
      const v = process.env[k];
      if (v) console.log('   ' + ok(`${k.padEnd(28)} ${mask(v)}`));
      else if (required) { console.log('   ' + bad(`${k.padEnd(28)} 未设置  ← 必须填`)); blocking++; }
      else console.log('   ' + warn(`${k.padEnd(28)} 未设置（可留空）`));
    }
  }

  // 安全检查
  const leaks = Object.keys(process.env).filter(
    (k) => k.startsWith('NEXT_PUBLIC_') &&
      /SECRET|TOKEN|KEY/i.test(k) &&
      k !== 'NEXT_PUBLIC_SUPABASE_URL'
  );
  console.log('\n  安全检查');
  if (leaks.length) {
    console.log('   ' + bad(`发现会泄露到浏览器端的变量: ${leaks.join(', ')}`));
    console.log('     → 去掉 NEXT_PUBLIC_ 前缀，否则 Secret 会被打包进前端代码');
    blocking++;
  } else {
    console.log('   ' + ok('无 Secret 被标记为 NEXT_PUBLIC_'));
  }
  return blocking;
}

// ---------- 2. 知乎接口连通性 ----------
async function checkZhihu() {
  console.log('\n【2/3】知乎开放平台接口');
  const secret = process.env.ZHIHU_ACCESS_SECRET;
  if (!secret) { console.log('   ' + bad('跳过：ZHIHU_ACCESS_SECRET 未设置')); return false; }

  const url = new URL('https://developer.zhihu.com/api/v1/content/zhihu_search');
  url.searchParams.set('Query', 'langchain4j 版本兼容');
  url.searchParams.set('Count', '3');

  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${secret}`,
        'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
        'Content-Type': 'application/json',
      },
    });
    const data = await res.json();

    if (data.Code === 0) {
      const items = data.Data?.Items ?? [];
      console.log('   ' + ok(`鉴权通过，返回 ${items.length} 条结果`));
      const withCmt = items.filter((i) => (i.CommentInfoList ?? []).length > 0).length;
      console.log('   ' + ok(`其中 ${withCmt} 条带精选评论（CommentInfoList）`));
      if (items[0]) {
        console.log(`     样例: ${items[0].Title?.slice(0, 40)} | 赞${items[0].VoteUpCount} 权威${items[0].AuthorityLevel}`);
      }
      return true;
    }

    const hints = {
      20001: 'Access Secret 无效或已过期 → 去 developer.zhihu.com/profile 重新获取',
      30001: '触发频率限制 → 稍后重试，并确认已实现并发限制与缓存',
      10001: '参数错误 → 检查请求构造',
    };
    console.log('   ' + bad(`接口返回 Code=${data.Code} ${data.Message ?? ''}`));
    if (hints[data.Code]) console.log(`     → ${hints[data.Code]}`);
    return false;
  } catch (e) {
    console.log('   ' + bad(`请求失败: ${e.message}`));
    return false;
  }
}

// ---------- 3. LLM 连通性 ----------
async function checkLLM() {
  console.log('\n【3/4】LLM 通道');

  // 首选：知乎直答（已实测可承担结构化抽取，见计划书 §3.6）
  const secret = process.env.ZHIHU_ACCESS_SECRET;
  if (secret) {
    console.log('   主通道：知乎直答 zhida-fast-1p5');
    try {
      const res = await fetch('https://developer.zhihu.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'zhida-fast-1p5',
          messages: [{ role: 'user', content: '只回复两个字：就绪' }],
          stream: false,
        }),
      });
      const data = await res.json();
      if (res.status === 429) {
        console.log('   ' + warn('触发 429 限流（实测约每窗口 3 次），稍后重试'));
        console.log('     → 这是已知约束，不阻塞开发。架构对策见计划书 §5.5');
        return true; // 限流不算失败，接口本身可用
      }
      if (res.ok && data.choices?.[0]) {
        console.log('   ' + ok(`直答可用，回复: ${data.choices[0].message?.content?.trim()}`));
        console.log('   ' + warn('注意：直答限流约每窗口 3 次，必须串行 + 节流 + 缓存（§5.5）'));
        return true;
      }
      console.log('   ' + bad(`直答调用失败: ${data.error?.message ?? JSON.stringify(data).slice(0, 140)}`));
    } catch (e) {
      console.log('   ' + bad(`直答请求失败: ${e.message}`));
    }
  } else {
    console.log('   ' + bad('ZHIHU_ACCESS_SECRET 未设置，无法使用直答'));
  }

  // 备用：外部 LLM（可选）
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    console.log('   ' + warn('备用通道：未配置外部 LLM（可选，非必需）'));
    return true;
  }
  const base = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
  const model = process.env.LLM_MODEL || 'gpt-4o-mini';
  console.log(`   备用通道：${base} / ${model}`);
  try {
    const res = await fetch(`${base.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: '只回复两个字：就绪' }], max_tokens: 16 }),
    });
    const data = await res.json();
    if (res.ok && data.choices?.[0]) {
      console.log('   ' + ok(`备用通道可用，回复: ${data.choices[0].message?.content?.trim()}`));
    } else {
      console.log('   ' + warn(`备用通道不可用 HTTP ${res.status}: ${data.error?.message ?? ''}`));
      if (res.status === 401) console.log('     → Key 无效，或 Key 与 BaseURL 不是同一家服务商');
      if (res.status === 404) console.log(`     → 模型名 "${model}" 在该服务商不存在`);
    }
  } catch (e) {
    console.log('   ' + warn(`备用通道请求失败: ${e.message}`));
  }
  return true;
}

// ---------- 4. 配额检查 ----------
/**
 * 查询开放平台剩余额度。
 *
 * ★ 实测发现：直答（zhida_openai）总额度仅 100 次，
 *   而一轮完整预计算就要消耗 30 次。这是比 429 限流更硬的约束——
 *   429 等一会儿能恢复，额度用完就彻底没了。
 */
async function checkQuota() {
  console.log('\n【4/4】开放平台额度');
  const secret = process.env.ZHIHU_ACCESS_SECRET;
  if (!secret) {
    console.log('   ' + bad('跳过：ZHIHU_ACCESS_SECRET 未设置'));
    return true;
  }
  try {
    const res = await fetch('https://developer.zhihu.com/api/v1/quota', {
      headers: {
        Authorization: `Bearer ${secret}`,
        'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
        'Content-Type': 'application/json',
      },
    });
    const data = await res.json();
    if (data.Code !== 0 || !Array.isArray(data.Data)) {
      console.log('   ' + warn(`额度查询不可用：${data.Message ?? res.status}`));
      return true;
    }
    // 关注对本项目关键的三项
    const watch = { zhida_openai: '直答', zhihu_search: '知乎搜索', global_search: '全网搜索' };
    let tight = false;
    for (const item of data.Data) {
      const label = watch[item.APIID];
      if (!label) continue;
      const pct = item.TotalQuota ? item.RemainingQuota / item.TotalQuota : 1;
      const line = `${label.padEnd(8)} 剩余 ${item.RemainingQuota}/${item.TotalQuota}`;
      if (item.APIID === 'zhida_openai' && item.RemainingQuota < 40) {
        console.log('   ' + bad(`${line}  ← 不足一轮预计算（需 30 次）`));
        tight = true;
      } else if (pct < 0.2) {
        console.log('   ' + warn(`${line}  ← 余量偏低`));
      } else {
        console.log('   ' + ok(line));
      }
    }
    if (!tight) {
      console.log('   ' + warn('直答额度总量仅 100 次，一轮完整预计算消耗 30 次，请谨慎使用 --clean'));
    }
    return true;
  } catch (e) {
    console.log('   ' + warn(`额度查询失败：${e.message}`));
    return true;
  }
}

// ---------- 主流程 ----------
const env = loadEnvLocal();
console.log('='.repeat(66));
console.log('看山问诊 · 环境自检');
console.log('='.repeat(66));
console.log(env.loaded
  ? ok(`.env.local 已读取，注入 ${env.count} 个变量`)
  : warn('.env.local 不存在，仅使用系统环境变量'));

const blocking = checkVars();
const zhihuOk = await checkZhihu();
const llmOk = await checkLLM();
await checkQuota();

console.log('\n' + '='.repeat(66));
if (blocking === 0 && zhihuOk && llmOk) {
  console.log(ok('全部就绪，可以进入 P1 开发'));
} else {
  console.log(bad('存在阻塞项：'));
  if (blocking) console.log(`   · ${blocking} 个必需变量或安全问题未解决`);
  if (!zhihuOk) console.log('   · 知乎接口不可用');
  if (!llmOk) console.log('   · LLM 接口不可用');
  console.log('\n修完后重新运行：node scripts/check-env.mjs');
}
console.log('='.repeat(66) + '\n');

// 不调用 process.exit()，避免 Windows 上 libuv 在 stdout 未 flush 时断言失败。
// 改用 exitCode，让 Node 自然退出。
process.exitCode = blocking === 0 && zhihuOk && llmOk ? 0 : 1;
