import { readFile } from 'node:fs/promises';
import { fetchRecentCollections, fetchUserContents } from '../../src/lib/zhihu/oauth';
import { inferTechProfile, toPrefillHint } from '../../src/lib/profile-infer';

/** 用真实账号数据验证画像推断的抗噪能力 */
async function main() {
  console.log('='.repeat(70));
  console.log('OAuth 画像推断实测（本人账号，不传 X-OAuth-Token）');
  console.log('='.repeat(70));

  const collections = await fetchRecentCollections(30);
  console.log(`\n近期收藏: ${collections.length} 条`);

  let contents: Awaited<ReturnType<typeof fetchUserContents>> = [];
  try {
    contents = await fetchUserContents(20);
    console.log(`创作内容: ${contents.length} 条${contents.length === 0 ? '（空，验证降级路径）' : ''}`);
  } catch (e: any) {
    console.log(`创作内容读取失败: ${e.message}`);
  }

  const p = inferTechProfile(collections, contents);

  console.log('\n--- 推断结果 ---');
  console.log(`样本总数:   ${p.totalItemCount}`);
  console.log(`技术类条目: ${p.techItemCount}（占 ${((p.techItemCount / p.totalItemCount) * 100).toFixed(0)}%）`);
  console.log(`识别技术栈: ${p.stacks.map((s) => `${s.name}×${s.hits}`).join(', ') || '无'}`);
  console.log(`推断领域:   ${p.domain ?? '未识别'}`);
  console.log(`推断平台:   ${p.platform ?? '未识别'}`);
  console.log(`熟练度:     ${p.level}`);
  console.log(`置信度:     ${p.confidence}`);
  console.log(`说明文案:   ${p.note}`);
  console.log(`预填提示:   ${toPrefillHint(p) ?? '（置信度不足，不预填）'}`);

  console.log('\n--- 抗噪检查：被忽略的非技术内容样例 ---');
  const techTexts = new Set<string>();
  for (const s of p.stacks) techTexts.add(s.name);
  const ignored = collections.filter((c) => {
    const t = `${c.Title} ${c.Summary ?? ''}`.toLowerCase();
    return !['python', 'docker', 'agent', 'langchain', 'vllm', 'cuda', 'vscode', 'git', 'java', 'node', '微调', 'codex', 'claude'].some(
      (k) => t.includes(k),
    );
  });
  console.log(`被忽略 ${ignored.length} 条，样例：`);
  ignored.slice(0, 5).forEach((c) => console.log(`  · ${c.Title.slice(0, 44)}`));
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
