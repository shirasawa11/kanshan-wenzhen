import type { ZhihuItem } from './zhihu/client';
import type { UserProfile } from './schema/user-profile';

/**
 * 多信号重排（计划书 §5.2 阶段三）
 *
 * score = w1·align + w2·authority + w3·fresh + w4·symptom + w5·vote + w6·signature
 *
 * ★ 权重设计依据来自 10 个 case 的实测（见 §10.9）：
 *
 *   1. w_vote 最低（0.05）
 *      对「高赞不等于有用」的工程表态。case-001 实证：
 *      18 赞的通用 Arthas 教程无用，0 赞权威 4 的文章精准命中。
 *
 *   2. w_authority 从 0.25 降到 0.12
 *      实测 90 条样本中 L4 占 54 条（60%）。在同质候选集中该信号几乎无分辨力，
 *      它适合用来「排除低质」（L1/L2），不适合在一堆 L4 里挑优。
 *      case-005 目标排第 51 就是因为 123 条候选全是 L4，权威分完全拉不开差距。
 *
 *   3. 新增 w_signature（0.28），权重最高
 *      特征串 = 报错类名、API 名、组件名、异常名这类高区分度标识。
 *      case-001 与 case-007 能排第 1，靠的就是 NoSuchMethodError / ModuleNotFoundError
 *      这类特征串命中——此前它被混在 symptomMatch 里只有 0.15 权重，属于撞对。
 */

export const WEIGHTS = {
  /** ★ 特征串精确匹配：报错名、类名、API 名。最高权重 */
  signature: 0.28,
  /** 适用性对齐：产品内核 */
  align: 0.25,
  /** 时效新鲜度：前沿领域时效敏感 */
  freshness: 0.18,
  /** 症状语义匹配（泛词层面） */
  symptomMatch: 0.12,
  /** 官方权威等级：降权，主要用于排除低质 */
  authority: 0.12,
  /** 赞同数：故意最低 */
  voteUp: 0.05,
} as const;

/** 新鲜度：半衰期 180 天的指数衰减 */
export function freshness(editTime: number, now = Date.now()): number {
  if (!editTime) return 0.3;
  const ageDays = (now / 1000 - editTime) / 86400;
  if (ageDays < 0) return 1;
  return Math.exp(-ageDays / 180);
}

/** 赞数归一化：log 压缩，1000 赞约得 0.69 */
export function voteScore(v: number): number {
  return Math.min(1, Math.log1p(Math.max(0, v)) / Math.log1p(1000));
}

/**
 * 权威等级归一化。
 *
 * 注意曲线是刻意非线性的：L1/L2 显著惩罚，L3/L4 差异很小。
 * 因为实测 L4 占 60%，把它当作「优秀」信号会失效；
 * 它真正的价值是把 L1/L2 的低质内容压下去。
 */
export function authorityScore(level: string | number): number {
  const n = typeof level === 'string' ? parseInt(level, 10) : level;
  if (!n || Number.isNaN(n)) return 0.4;
  return { 1: 0.0, 2: 0.3, 3: 0.85, 4: 1.0 }[Math.min(4, Math.max(1, n))] ?? 0.4;
}

/**
 * ★ 提取高区分度特征串
 *
 * 这类 token 的共同点是：在无关文档中几乎不会出现。
 *   - 驼峰异常名：NoSuchMethodError、ModuleNotFoundError
 *   - 点分 API 路径：langchain.schema、dev.langchain4j
 *   - 带连字符的包名：langchain4j-spring-boot-starter、nvidia-container-toolkit
 *   - 含数字的版本标识：beta5、0.7.2
 *   - 全大写常量：PYTORCH_CUDA_ALLOC_CONF、CUDA
 */
export function extractSignatures(text: string): string[] {
  if (!text) return [];
  const out = new Set<string>();
  const patterns = [
    /\b[A-Z][a-zA-Z]*(?:Error|Exception|Warning|Fault)\b/g,     // 异常类名
    /\b[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*){1,}\b/g,        // 点分路径
    /\b[a-z][a-z0-9]*(?:-[a-z0-9]+){1,}\b/g,                    // 连字符包名
    /\b[A-Z][A-Z0-9_]{3,}\b/g,                                   // 全大写常量
    /\b[a-zA-Z]+\d+[a-zA-Z0-9]*\b/g,                             // 含数字标识 langchain4j
  ];
  for (const p of patterns) {
    for (const m of text.match(p) ?? []) {
      const t = m.toLowerCase();
      // 过滤过短与常见噪音词
      if (t.length >= 4 && !['https', 'http', 'www', 'com', 'json'].includes(t)) out.add(t);
    }
  }
  return [...out];
}

/**
 * 特征串命中度。
 *
 * 与 symptomMatch 的区别：后者统计所有词的重合率（泛词会稀释信号），
 * 这里只看高区分度 token，命中一个就是强证据。
 */
export function signatureScore(item: ZhihuItem, signatures: string[]): number {
  if (!signatures.length) return 0.4; // 无特征串可比时取中性值，不惩罚
  const hay = `${item.Title} ${item.ContentText}`.toLowerCase();
  let hit = 0;
  for (const s of signatures) if (hay.includes(s)) hit++;
  const ratio = hit / signatures.length;
  // 命中任意一个特征串即给较高基线，命中越多越高
  return hit === 0 ? 0 : Math.min(1, 0.55 + 0.45 * ratio);
}

/** 粗粒度症状匹配：泛词重合度，用于初排兜底 */
export function symptomMatch(item: ZhihuItem, profile: UserProfile): number {
  const hay = `${item.Title} ${item.ContentText}`.toLowerCase();
  const terms = new Set<string>();
  const push = (s: string | null | undefined) => {
    if (!s) return;
    for (const t of s.toLowerCase().split(/[\s,，。、:：;；()（）\[\]]+/)) {
      if (t.length >= 2) terms.add(t);
    }
  };
  push(profile.symptom);
  push(profile.rawError);
  profile.environment.versions.forEach(push);

  if (!terms.size) return 0.3;
  let hit = 0;
  for (const t of terms) if (hay.includes(t)) hit++;
  return hit / terms.size;
}

/**
 * 环境对齐度。
 * 返回 0.5 表示「未知」而非「不匹配」——对应 applicability 的 unknown 态。
 */
export function alignScore(item: ZhihuItem, profile: UserProfile): number {
  const hay = `${item.Title} ${item.ContentText}`.toLowerCase();
  const signals: number[] = [];

  if (profile.environment.platform) {
    const p = profile.environment.platform.toLowerCase();
    if (hay.includes(p)) signals.push(1);
    else {
      const others = ['windows', 'macos', 'linux', 'wsl'].filter((o) => o !== p && hay.includes(o));
      signals.push(others.length ? 0.2 : 0.5);
    }
  }
  if (profile.environment.buildTool) {
    const b = profile.environment.buildTool.toLowerCase();
    signals.push(hay.includes(b) ? 1 : 0.5);
  }
  if (profile.environment.hardware) {
    const h = profile.environment.hardware.toLowerCase();
    const vendors = ['nvidia', 'intel', 'amd'];
    const mine = vendors.find((v) => h.includes(v));
    if (mine) {
      if (hay.includes(mine)) signals.push(1);
      else signals.push(vendors.some((v) => v !== mine && hay.includes(v)) ? 0.15 : 0.5);
    }
  }
  for (const v of profile.environment.versions) {
    const base = v.toLowerCase().replace(/[>=<~^]/g, '').split(/[\s@]/)[0];
    if (base.length >= 3) signals.push(hay.includes(base) ? 1 : 0.5);
  }

  if (!signals.length) return 0.5;
  return signals.reduce((a, b) => a + b, 0) / signals.length;
}

export interface ScoredItem {
  item: ZhihuItem & { hitCount?: number };
  score: number;
  breakdown: Record<string, number>;
}

/** 对候选集打分并降序排列 */
export function rankCandidates(
  items: Array<ZhihuItem & { hitCount?: number }>,
  profile: UserProfile,
): ScoredItem[] {
  const now = Date.now();

  // 特征串从症状与报错原文中提取，全局计算一次
  const signatures = extractSignatures(
    `${profile.symptom} ${profile.rawError ?? ''} ${profile.environment.versions.join(' ')}`,
  );

  return items
    .map((item) => {
      const b = {
        signature: signatureScore(item, signatures),
        align: alignScore(item, profile),
        freshness: freshness(item.EditTime, now),
        symptomMatch: symptomMatch(item, profile),
        authority: authorityScore(item.AuthorityLevel),
        voteUp: voteScore(item.VoteUpCount),
      };
      let score =
        WEIGHTS.signature * b.signature +
        WEIGHTS.align * b.align +
        WEIGHTS.freshness * b.freshness +
        WEIGHTS.symptomMatch * b.symptomMatch +
        WEIGHTS.authority * b.authority +
        WEIGHTS.voteUp * b.voteUp;

      // 多角度命中加成：被多个不同 query 命中说明相关性更稳健
      if (item.hitCount && item.hitCount > 1) {
        score *= 1 + Math.min(0.15, 0.05 * (item.hitCount - 1));
      }
      // 带评论小幅加成——评论是一等证据
      if (item.CommentInfoList?.length) score *= 1.05;

      return { item, score, breakdown: b };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      // 分数相同时按 ContentID 兜底排序，保证顺序确定性。
      // 候选顺序会进入抽取 prompt（即直答的缓存 key），不确定的顺序会导致缓存穿透。
      const ka = a.item.ContentID || a.item.Url;
      const kb = b.item.ContentID || b.item.Url;
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
}
