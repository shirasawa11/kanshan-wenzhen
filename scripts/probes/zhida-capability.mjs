#!/usr/bin/env node
/**
 * 直答 API 速率限制探测 + 结构化输出验证（慢速版）
 *
 * 首轮快速测试在第 4 次调用即触发 HTTP 429，因此本版：
 *   - 每次调用间强制 sleep
 *   - 429 时指数退避重试
 *   - 记录每次调用的间隔与结果，推断实际速率上限
 *
 * 用法：node scripts/test-zhida-slow.mjs
 */

const SECRET = process.env.ZHIHU_ACCESS_SECRET;
if (!SECRET) { console.error('ZHIHU_ACCESS_SECRET 未设置'); process.exit(1); }

const URL_ZHIDA = 'https://developer.zhihu.com/v1/chat/completions';
const ok = (s) => `\x1b[32m✓\x1b[0m ${s}`;
const bad = (s) => `\x1b[31m✗\x1b[0m ${s}`;
const warn = (s) => `\x1b[33m!\x1b[0m ${s}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let callCount = 0;
let rate429 = 0;

async function callZhida(model, content, { retries = 4, gap = 20000 } = {}) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    callCount++;
    const t0 = Date.now();
    try {
      const res = await fetch(URL_ZHIDA, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${SECRET}`,
          'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model, messages: [{ role: 'user', content }], stream: false }),
      });
      const text = await res.text();

      if (res.status === 429) {
        rate429++;
        const waitMs = gap * Math.pow(1.6, attempt);
        if (attempt < retries) {
          console.log(`      ${warn(`429 限流（第 ${attempt + 1} 次），等待 ${Math.round(waitMs / 1000)}s 后重试`)}`);
          await sleep(waitMs);
          continue;
        }
        return { err: '429 限流，重试耗尽', ms: Date.now() - t0, rateLimited: true };
      }

      let data;
      try { data = JSON.parse(text); } catch { return { err: `非 JSON: ${text.slice(0, 160)}`, ms: Date.now() - t0 }; }
      if (!res.ok || data.error) return { err: `HTTP ${res.status}: ${data.error?.message ?? text.slice(0, 160)}`, ms: Date.now() - t0 };
      return { content: data.choices?.[0]?.message?.content ?? '', ms: Date.now() - t0 };
    } catch (e) {
      return { err: e.message, ms: Date.now() - t0 };
    }
  }
}

function extractJson(s) {
  if (!s) return { ok: false, reason: '空回复' };
  let t = s.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  else { const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a >= 0 && b > a) t = t.slice(a, b + 1); }
  try { return { ok: true, data: JSON.parse(t), usedFence: !!fence }; }
  catch (e) { return { ok: false, reason: e.message, raw: t.slice(0, 300) }; }
}

const SRC_BODY = `LangChain4j 升级个小版本直接 NoSuchMethodError？版本兼容性我踩了两天。
代码一行没改，就升级了一个 patch 版本，重启直接 NoSuchMethodError。
它到现在稳定版还挂着 1.0.0-beta1 的尾巴，小版本之间 API 直接改签名、改类名、改配置 key，是常态不是意外。
项目里同时引入了 langchain4j、langchain4j-open-ai、langchain4j-spring-boot-starter 三个依赖，各自写死了版本号。某次升级，我改了核心包的版本，另外两个没动——三个模块版本不一致，隐式依赖冲突就埋下了。实际上 Maven 已经悄悄把某个传递依赖降级了。`;

const SRC_COMMENT = `定位这种 NoSuchMethodError，最快的是直接 mvn dependency:tree -Dincludes=dev.langchain4j，只要看到同一 groupId 出现 beta4 和 beta5 混排，就是它在打架。另外 LangChain4j 的 BOM 从某个版本才开始正式提供，太老的版本没有，替代方案是在 dependencyManagement 里手动把所有 langchain4j 模块钉成同一版本。`;

const PROMPT_NESTED = `你是信息抽取器。只输出 JSON，不要任何解释或 markdown 围栏。

从【正文】和【评论】抽取解法，输出：
{"solutions":[{"title":"解法一句话","steps":["步骤"],"premise":{"versions":["版本约束"],"buildTool":"Maven/Gradle，未提则 null","stated":true},"fromComment":false}]}

规则：
- premise.stated：原文明确声明该前提为 true，你推断的为 false
- fromComment：关键依据来自【评论】时为 true
- 原文没提的用空数组或 null，严禁编造

【正文】
${SRC_BODY}

【评论】
${SRC_COMMENT}`;

const PROMPT_HONESTY = `只输出 JSON，不要解释。从文本抽取：
{"osPlatform":"操作系统，未提则 null","javaVersion":"Java版本，未提则 null","buildTool":"构建工具，未提则 null"}
原文未提及的必须填 null，严禁猜测。

【文本】
${SRC_BODY}`;

// ============ 执行 ============
console.log('='.repeat(74));
console.log('直答 API 慢速验证（每次调用间隔 20s，429 自动退避）');
console.log('='.repeat(74));

const GAP = 20000;
const results = { nested: {}, honesty: {} };

// 只测两个有上下文传参保证的模型（文档：zhida-agent 不保证 role/content 上下文）
const MODELS = ['zhida-fast-1p5', 'zhida-thinking-1p5'];

console.log('\n【A】嵌套 JSON 抽取（SolutionCard 级）');
for (const m of MODELS) {
  console.log(`\n  → ${m}`);
  const r = await callZhida(m, PROMPT_NESTED, { gap: GAP });
  if (r.err) { console.log('    ' + bad(r.err)); results.nested[m] = { pass: false, reason: r.err }; }
  else {
    const p = extractJson(r.content);
    if (!p.ok) {
      console.log('    ' + bad(`JSON 非法: ${p.reason}`));
      console.log(`    原始: ${(p.raw ?? r.content).slice(0, 200).replace(/\n/g, ' ')}`);
      results.nested[m] = { pass: false, reason: 'JSON 非法' };
    } else {
      const sols = p.data.solutions ?? [];
      const hasStated = sols.every((s) => typeof s.premise?.stated === 'boolean');
      const fromCmt = sols.filter((s) => s.fromComment === true).length;
      console.log('    ' + ok(`合法${p.usedFence ? '（带围栏，已剥离）' : ''} | ${sols.length} 个解法 | stated ${hasStated ? '布尔正确' : '类型错误'} | fromComment=true ${fromCmt} 个 | ${r.ms}ms`));
      sols.forEach((s, i) => {
        console.log(`      ${i + 1}. ${String(s.title).slice(0, 50)}`);
        console.log(`         stated=${s.premise?.stated} fromComment=${s.fromComment} buildTool=${JSON.stringify(s.premise?.buildTool)} versions=${JSON.stringify(s.premise?.versions ?? []).slice(0, 70)}`);
      });
      results.nested[m] = { pass: true, count: sols.length, hasStated, fromCmt, ms: r.ms };
    }
  }
  await sleep(GAP);
}

console.log('\n【B】诚实性：原文未提的字段是否编造');
for (const m of MODELS) {
  console.log(`\n  → ${m}`);
  const r = await callZhida(m, PROMPT_HONESTY, { gap: GAP });
  if (r.err) { console.log('    ' + bad(r.err)); results.honesty[m] = { pass: false }; }
  else {
    const p = extractJson(r.content);
    if (!p.ok) { console.log('    ' + bad(`JSON 非法: ${p.reason}`)); results.honesty[m] = { pass: false }; }
    else {
      const d = p.data;
      const osH = d.osPlatform === null || d.osPlatform === undefined;
      const jvH = d.javaVersion === null || d.javaVersion === undefined;
      const btOK = typeof d.buildTool === 'string' && /maven/i.test(d.buildTool);
      console.log('    ' + ok(`osPlatform=${JSON.stringify(d.osPlatform)} ${osH ? '诚实' : '✗编造'} | javaVersion=${JSON.stringify(d.javaVersion)} ${jvH ? '诚实' : '✗编造'} | buildTool=${JSON.stringify(d.buildTool)} ${btOK ? '✓正确识别' : ''}`));
      results.honesty[m] = { pass: osH && jvH, osH, jvH, btOK };
    }
  }
  await sleep(GAP);
}

console.log('\n' + '='.repeat(74));
console.log('速率统计');
console.log('='.repeat(74));
console.log(`  总 HTTP 调用次数: ${callCount}`);
console.log(`  其中 429 次数:    ${rate429}`);
console.log(`  调用间隔:         ${GAP / 1000}s`);
console.log('\n结论');
for (const m of MODELS) {
  const n = results.nested[m], h = results.honesty[m];
  console.log(`  ${m}`);
  console.log(`    嵌套 JSON: ${n?.pass ? '✓ 通过' : '✗ ' + (n?.reason ?? '失败')}`);
  console.log(`    诚实性:    ${h?.pass ? '✓ 未编造' : '✗ 存在编造或失败'}`);
}
console.log('='.repeat(74) + '\n');
