import { deconstruct, judgeApplicability } from '../../src/lib/pipeline';
import type { UserProfile } from '../../src/lib/schema/user-profile';

/**
 * 验证 OAuth 画像补全是否真的影响 applicability 判定
 *
 * 用一个「用户没说平台」的输入，对比有无画像补全时的判定差异。
 */
async function main() {
  // 用户完全没提平台
  const input = 'Docker 里跑 PyTorch，容器里看不到 GPU，nvidia-smi 没输出';
  const { profile } = await deconstruct(input);

  console.log('='.repeat(70));
  console.log('画像补全对 applicability 的影响');
  console.log('='.repeat(70));
  console.log(`\n用户输入未声明平台 → profile.environment.platform = ${profile.environment.platform}`);

  // 一个限定 Linux 的解法
  const linuxOnlySolution = {
    versions: [],
    platform: ['Linux'],
    buildTool: null,
    scale: null,
    prerequisites: [],
    stated: true,
  };

  console.log('\n--- 场景 A：无画像补全 ---');
  const a = judgeApplicability(linuxOnlySolution, profile);
  console.log(`  Linux 专属方案判定: ${a.applicability}${a.conflictReason ? ` (${a.conflictReason})` : ''}`);

  console.log('\n--- 场景 B：画像推断出 Windows ---');
  const withWin: UserProfile = {
    ...profile,
    environment: { ...profile.environment, platform: 'Windows' },
  };
  const b = judgeApplicability(linuxOnlySolution, withWin);
  console.log(`  Linux 专属方案判定: ${b.applicability}${b.conflictReason ? ` (${b.conflictReason})` : ''}`);

  console.log('\n--- 场景 C：画像推断出 Linux ---');
  const withLinux: UserProfile = {
    ...profile,
    environment: { ...profile.environment, platform: 'Linux' },
  };
  const c = judgeApplicability(linuxOnlySolution, withLinux);
  console.log(`  Linux 专属方案判定: ${c.applicability}${c.conflictReason ? ` (${c.conflictReason})` : ''}`);

  console.log('\n结论：');
  console.log(`  无画像 → ${a.applicability}（无法判断）`);
  console.log(`  画像=Windows → ${b.applicability}（能提前拦截不适用方案）`);
  console.log(`  画像=Linux → ${c.applicability}（确认适用）`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
