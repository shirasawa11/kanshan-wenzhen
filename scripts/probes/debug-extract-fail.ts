import { deconstruct } from '../../src/lib/pipeline';
import { multiAngleSearch, zhidaJson } from '../../src/lib/zhihu/client';
import { rankCandidates } from '../../src/lib/scoring';
import { buildExtractPrompt, toEvidenceInput } from '../../src/lib/prompts/extract';
import { ExtractionResultSchema } from '../../src/lib/schema/solution-card';

/**
 * 复现「解法抽取结构校验失败」
 *
 * 打印直答的原始返回与 zod 的具体报错，定位是哪个字段不合规。
 */
async function main() {
  const input = process.argv[2] ?? 'npm install 报错 ERESOLVE unable to resolve dependency tree';
  console.log('输入:', input);

  const { profile, queries } = await deconstruct(input);
  console.log(`\n解构完成，${queries.length} 条 query`);

  const candidates = await multiAngleSearch(queries);
  console.log(`检索到 ${candidates.length} 条候选`);

  const ranked = rankCandidates(candidates, profile);
  const top = ranked.slice(0, 18).map((r) => r.item);
  const evidenceInput = toEvidenceInput(top as any);

  const prompt = buildExtractPrompt(profile, evidenceInput);
  console.log(`prompt 长度: ${prompt.length} 字符`);

  const raw = await zhidaJson<unknown>(prompt);
  console.log('\n--- 直答返回的顶层结构 ---');
  console.log('类型:', Array.isArray(raw) ? 'array' : typeof raw);
  if (raw && typeof raw === 'object') {
    console.log('顶层字段:', Object.keys(raw as object));
  }
  console.log('\n原始内容（前 1200 字符）:');
  console.log(JSON.stringify(raw, null, 2).slice(0, 1200));

  const parsed = ExtractionResultSchema.safeParse(raw);
  console.log('\n--- zod 校验结果 ---');
  if (parsed.success) {
    console.log(`✓ 通过，${parsed.data.solutions.length} 个解法`);
  } else {
    console.log('✗ 失败，具体问题:');
    for (const issue of parsed.error.issues) {
      console.log(`  path=${issue.path.join('.')} | ${issue.code} | ${issue.message}`);
    }
  }
}

main().catch((e) => {
  console.error('脚本异常:', e.message);
  process.exitCode = 1;
});
