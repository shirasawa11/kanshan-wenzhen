import { deconstruct } from '../../src/lib/pipeline';
import { multiAngleSearch } from '../../src/lib/zhihu/client';

async function main() {
  const input =
    '给模型定义了工具，但它就是不调用，直接用自然语言回答了。代码按文档写的，格式应该没错。换了个模型好像行为也不一样。';
  const { queries } = await deconstruct(input);
  console.log('queries:');
  queries.forEach((q, i) => console.log(`  ${i + 1}. ${q}`));

  const c = await multiAngleSearch(queries);
  const hit = c.filter((x) => x.Url.includes('1903404570018837046'));
  console.log(`\n候选总数: ${c.length} | 命中目标问题: ${hit.length}`);
  hit.forEach((h) => console.log('  ', h.Url.split('?')[0], '|', h.hitQueries));
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
