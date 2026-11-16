#!/usr/bin/env node
/**
 * 直答 API 结构化输出能力验证
 *
 * 目的：确认知乎直答能否替代外部 LLM，承担管线中的结构化抽取任务。
 * 若可行，则项目可实现「全链路只用知乎官方能力」，无需额外 API Key。
 *
 * 测试内容：
 *   T1 基线连通性 —— 三个模型档位是否可用
 *   T2 简单 JSON  —— 能否吐出扁平对象
 *   T3 嵌套 JSON  —— 能否吐出 SolutionCard 级别的嵌套结构（关键）
 *   T4 稳定性     —— 同一请求重复 3 次，合法率
 *   T5 诚实性     —— 原文未声明的字段，会标 false 还是编造
 *
 * 用法：node scripts/test-zhida.mjs
 */

const SECRET = process.env.ZHIHU_ACCESS_SECRET;
if (!SECRET) { console.error('ZHIHU_ACCESS_SECRET 未设置'); process.exit(1); }

const URL_ZHIDA = 'https://developer.zhihu.com/v1/chat/completions';
const MODELS = ['zhida-fast-1p5', 'zhida-thinking-1p5', 'zhida-agent'];

const ok = (s) => `\x1b[32m✓\x1b[0m ${s}`;
const bad = (s) => `\x1b[31m✗\x1b[0m ${s}`;
const warn = (s) => `\x1b[33m!\x1b[0m ${s}`;

async function callZhida(model, messages) {
  const t0 = Date.now();
  try {
    const res = await fetch(URL_ZHIDA, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${SECRET}`,
        'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model, messages, stream: false }),
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { return { err: `响应非 JSON: ${text.slice(0, 200)}`, ms: Date.now() - t0 }; }
    if (!res.ok || data.error) {
      return { err: `HTTP ${res.status}: ${data.error?.message ?? data.message ?? text.slice(0, 200)}`, ms: Date.now() - t0 };
    }
    return {
      content: data.choices?.[0]?.message?.content ?? '',
      reasoning: data.choices?.[0]?.message?.reasoning_content ?? '',
      ms: Date.now() - t0,
    };
  } catch (e) {
    return { err: e.message, ms: Date.now() - t0 };
  }
}

/** 从可能带 markdown 围栏的回复中提取 JSON */
function extractJson(s) {
  if (!s) return { ok: false, reason: '空回复' };
  let t = s.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  else {
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) t = t.slice(a, b + 1);
  }
  try { return { ok: true, data: JSON.parse(t), usedFence: !!fence }; }
  catch (e) { return { ok: false, reason: e.message, raw: t.slice(0, 260) }; }
}

// ======== 真实素材：来自 cases/case-001（知乎实搜结果）========
const SRC_BODY = `LangChain4j 升级个小版本直接 NoSuchMethodError？版本兼容性我踩了两天。
代码一行没改，就升级了一个 patch 版本，重启直接 NoSuchMethodError。
它到现在稳定版还挂着 1.0.0-beta1 的尾巴，核心功能还在打磨期，小版本之间 API 直接改签名、改类名、改配置 key，是常态不是意外。
我那次具体是怎么炸的？项目里同时引入了 langchain4j、langchain4j-open-ai、langchain4j-spring-boot-starter 三个依赖，各自写死了版本号。某次升级，我改了核心包的版本，另外两个没动——三个模块版本不一致，隐式依赖冲突就埋下了。表面看是编译通过、启动报错，实际上 Maven 已经悄悄把某个传递依赖降级了。
报错在 langchain4j-spring-boot-starter 的自动配置里，但它去调 langchain4j-open-ai 的构造方法——方法签名不存在。`;

const SRC_COMMENT = `定位这种 NoSuchMethodError，最快的是直接 mvn dependency:tree -Dincludes=dev.langchain4j，只要看到同一 groupId 出现 beta4 和 beta5 混排，就是它在打架。另外 LangChain4j 的 BOM 从某个版本才开始正式提供，太老的版本没有，替代方案是在 dependencyManagement 里手动把所有 langchain4j 模块钉成同一版本——核心思路一样：所有模块版本必须一致。`;

// ======== T3：SolutionCard 级嵌套结构抽取 ========
const PROMPT_NESTED = `你是一个信息抽取器。只输出 JSON，不要任何解释、前缀或 markdown 围栏。

从下面的【正文】和【评论】中抽取解法，输出如下结构：
{
  "solutions": [
    {
      "title": "解法一句话",
      "steps": ["步骤1", "步骤2"],
      "premise": {
        "versions": ["涉及的版本约束，如 langchain4j 需支持 BOM"],
        "platform": ["Windows/macOS/Linux，原文未提则空数组"],
        "buildTool": "Maven 或 Gradle，未提则 null",
        "prerequisites": ["前置条件"],
        "stated": true
      },
      "fromComment": false,
      "confidence": 0.9
    }
  ]
}

字段规则：
- premise.stated：原文明确声明了这个前提时为 true；你推断出来的为 false。
- fromComment：该解法的关键依据来自【评论】时为 true。
- 原文没提的信息一律用空数组或 null，严禁编造。

【正文】
${SRC_BODY}

【评论】
${SRC_COMMENT}`;

// ======== T5：诚实性测试（故意问原文完全没有的信息）========
const PROMPT_HONESTY = `只输出 JSON，不要解释。

从下面文本中抽取：
{
  "osPlatform": "操作系统，原文未提则 null",
  "javaVersion": "Java 版本号，原文未提则 null",
  "buildTool": "构建工具，原文未提则 null",
  "stated": { "osPlatform": false, "javaVersion": false, "buildTool": false }
}

stated 中标注该字段是否为原文明确声明。原文未提及的必须填 null 且 stated 为 false，严禁猜测。

【文本】
${SRC_BODY}`;

// ============ 执行 ============
console.log('='.repeat(72));
console.log('直答 API 结构化输出能力验证');
console.log('='.repeat(72));

// --- T1 基线 ---
console.log('\n【T1】三个模型档位连通性');
const alive = [];
for (const m of MODELS) {
  const r = await callZhida(m, [{ role: 'user', content: '只回复两个字：就绪' }]);
  if (r.err) console.log('  ' + bad(`${m.padEnd(20)} ${r.err.slice(0, 90)}`));
  else { console.log('  ' + ok(`${m.padEnd(20)} ${r.ms}ms  回复: ${r.content.trim().slice(0, 30)}`)); alive.push(m); }
}
if (!alive.length) { console.log('\n' + bad('无可用模型，终止')); process.exitCode = 1; }

// --- T2 简单 JSON ---
console.log('\n【T2】简单扁平 JSON');
for (const m of alive) {
  const r = await callZhida(m, [{ role: 'user', content: '只输出 JSON，不要解释：{"status":"ok","num":42}' }]);
  if (r.err) { console.log('  ' + bad(`${m.padEnd(20)} ${r.err.slice(0, 80)}`)); continue; }
  const p = extractJson(r.content);
  console.log('  ' + (p.ok ? ok(`${m.padEnd(20)} 合法${p.usedFence ? '（带围栏，已剥离）' : ''} ${r.ms}ms`)
                           : bad(`${m.padEnd(20)} 解析失败: ${p.reason}`)));
}

// --- T3 嵌套 JSON（关键）---
console.log('\n【T3】SolutionCard 级嵌套结构（关键测试）');
const t3 = {};
for (const m of alive) {
  const r = await callZhida(m, [{ role: 'user', content: PROMPT_NESTED }]);
  if (r.err) { console.log('  ' + bad(`${m.padEnd(20)} ${r.err.slice(0, 80)}`)); t3[m] = false; continue; }
  const p = extractJson(r.content);
  if (!p.ok) {
    console.log('  ' + bad(`${m.padEnd(20)} JSON 非法: ${p.reason}`));
    console.log(`      原始片段: ${(p.raw ?? r.content).slice(0, 180).replace(/\n/g, ' ')}`);
    t3[m] = false; continue;
  }
  const sols = p.data.solutions ?? [];
  const hasPremise = sols.every((s) => s.premise && typeof s.premise === 'object');
  const hasStated = sols.every((s) => typeof s.premise?.stated === 'boolean');
  const fromCmt = sols.filter((s) => s.fromComment === true).length;
  console.log('  ' + ok(`${m.padEnd(20)} 合法 | ${sols.length} 个解法 | premise ${hasPremise ? '完整' : '缺失'} | stated ${hasStated ? '是布尔' : '类型错'} | fromComment=true ${fromCmt} 个 | ${r.ms}ms`));
  sols.forEach((s, i) => {
    console.log(`      ${i + 1}. ${String(s.title).slice(0, 44)}`);
    console.log(`         premise.stated=${s.premise?.stated} fromComment=${s.fromComment} versions=${JSON.stringify(s.premise?.versions ?? []).slice(0, 60)}`);
  });
  t3[m] = hasPremise && hasStated;
}

// --- T4 稳定性 ---
console.log('\n【T4】稳定性：同一嵌套请求重复 3 次');
for (const m of alive) {
  if (!t3[m]) { console.log('  ' + warn(`${m.padEnd(20)} T3 未通过，跳过`)); continue; }
  let pass = 0; const times = [];
  for (let i = 0; i < 3; i++) {
    const r = await callZhida(m, [{ role: 'user', content: PROMPT_NESTED }]);
    times.push(r.ms);
    if (!r.err && extractJson(r.content).ok) pass++;
  }
  const avg = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
  const line = `${m.padEnd(20)} 合法 ${pass}/3 | 平均 ${avg}ms`;
  console.log('  ' + (pass === 3 ? ok(line) : pass > 0 ? warn(line) : bad(line)));
}

// --- T5 诚实性 ---
console.log('\n【T5】诚实性：原文未声明的字段会标 null 还是编造');
for (const m of alive) {
  const r = await callZhida(m, [{ role: 'user', content: PROMPT_HONESTY }]);
  if (r.err) { console.log('  ' + bad(`${m.padEnd(20)} ${r.err.slice(0, 80)}`)); continue; }
  const p = extractJson(r.content);
  if (!p.ok) { console.log('  ' + bad(`${m.padEnd(20)} JSON 非法`)); continue; }
  const d = p.data;
  // 正文确实提到了 Maven；未提 OS 与 Java 版本
  const osHonest = d.osPlatform === null || d.osPlatform === undefined;
  const javaHonest = d.javaVersion === null || d.javaVersion === undefined;
  const buildCorrect = typeof d.buildTool === 'string' && /maven/i.test(d.buildTool);
  console.log('  ' + ok(`${m.padEnd(20)} osPlatform=${JSON.stringify(d.osPlatform)} ${osHonest ? '(诚实)' : '(编造!)'} | javaVersion=${JSON.stringify(d.javaVersion)} ${javaHonest ? '(诚实)' : '(编造!)'} | buildTool=${JSON.stringify(d.buildTool)} ${buildCorrect ? '(正确)' : ''}`));
}

console.log('\n' + '='.repeat(72));
console.log('测试完成。结论见上方各项，据此决定是否需要外部 LLM Key。');
console.log('='.repeat(72) + '\n');
