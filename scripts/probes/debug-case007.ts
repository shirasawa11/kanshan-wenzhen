import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deconstruct } from '../../src/lib/pipeline';
import { cacheKey, cacheStats } from '../../src/lib/cache';

/** 排查 case-007 离线校验穿透：确认两次解构产出的 queries 是否一致 */
async function main() {
  const c = JSON.parse(
    await readFile(join(process.cwd(), 'cases', 'case-007-pip-modulenotfound.json'), 'utf8'),
  );
  for (let i = 1; i <= 2; i++) {
    cacheStats.clear();
    const { queries, profile } = await deconstruct(c.userInput);
    console.log(`\n第 ${i} 次解构：${queries.length} 条 query`);
    queries.forEach((q: string, n: number) => console.log(`  ${n + 1}. ${q}`));
    console.log('  symptom:', profile.symptom.slice(0, 50));
    // 打印检索缓存 key，看是否一致
    const keys = queries.map((q: string) => cacheKey('zhihu_search', { query: q, count: 10 }));
    console.log('  首个检索 key:', keys[0]);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
