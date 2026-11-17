import { randomUUID } from 'node:crypto';
import { multiAngleSearch, zhidaJson, type ZhihuItem } from './zhihu/client';
import { rankCandidates } from './scoring';
import { buildDeconstructPrompt } from './prompts/deconstruct';
import { buildExtractPrompt, toEvidenceInput } from './prompts/extract';
import {
  DeconstructResultSchema,
  type Background,
  type DeconstructResult,
  type UserProfile,
  type Domain,
} from './schema/user-profile';
import {
  ExtractionResultSchema,
  SolutionCardSchema,
  type SolutionCard,
  type Evidence,
} from './schema/solution-card';

/**
 * 看山问诊 · 主管线
 *
 * 四阶段（计划书 §5.2），但 LLM 调用压缩为 2 次（§5.5 原则一）：
 *   阶段一 问题解构 + 阶段二查询分解  → 直答调用 1
 *   阶段二 多角度并行检索             → 检索接口，可并发 3
 *   阶段三 前提抽取 + 卡片合成        → 直答调用 2
 *   阶段三 适用性判定 + 阶段四失效预警 → 纯本地计算，不耗配额
 */

export type ProgressEvent =
  | { type: 'deconstruct:start' }
  | { type: 'deconstruct:done'; profile: UserProfile; queries: string[] }
  | { type: 'search:start'; queryCount: number }
  | { type: 'search:done'; candidateCount: number; withCommentCount: number }
  | { type: 'rank:done'; topCount: number }
  | { type: 'extract:start' }
  | { type: 'extract:done'; solutionCount: number }
  | { type: 'card'; card: SolutionCard }
  | { type: 'error'; message: string };

export interface DiagnoseOptions {
  /**
   * 参与抽取的候选证据数上限。
   *
   * 实测（§10.9）：10 个 case 中目标证据的重排名次分布在 1-17 位，
   * topK=12 会把 case-005（第 17）与 case-010（第 12）的关键证据截断在边缘。
   * 取 18 覆盖全部实测名次，同时控制 prompt 体积。
   */
  topK?: number;
  /**
   * 来自 OAuth 画像的环境补全（§5.4）。
   *
   * ★ 只填补用户**没有明说**的字段，绝不覆盖用户自己声明的信息。
   *   这与 premise.stated 是同一套诚实原则：推断不能冒充声明。
   */
  inferred?: {
    platform?: string | null;
    domain?: Domain | null;
  };
  /**
   * 用户在背景面板里**显式选择**的环境条件（2026-11-17）。
   *
   * 优先级高于文本抽取与画像推断：
   *   chips（声明） > 描述文本（声明） > OAuth 画像（推断）
   * 点选比随口的描述更接近真实意图，而推断永远只能兜底。
   */
  background?: Background;
  onProgress?: (e: ProgressEvent) => void;
}

export interface DiagnoseResult {
  profile: UserProfile;
  queries: string[];
  candidateCount: number;
  cards: SolutionCard[];
}

// ============================================================
// 阶段一 + 二（前半）：解构与查询分解
// ============================================================
export async function deconstruct(userInput: string): Promise<DeconstructResult> {
  const raw = await zhidaJson<unknown>(buildDeconstructPrompt(userInput));
  const parsed = DeconstructResultSchema.safeParse(raw);
  if (parsed.success) return parsed.data;

  // 降级：模型输出结构不符时，退化为单 query，保证管线不中断
  const fallback: DeconstructResult = {
    profile: {
      symptom: userInput.slice(0, 120),
      rawError: null,
      environment: {
        versions: [],
        platform: null,
        runtime: null,
        buildTool: null,
        hardware: null,
      },
      tried: [],
      domain: 'other',
      missingCritical: [],
    },
    queries: [userInput.slice(0, 40)],
  };
  return fallback;
}

// ============================================================
// 阶段三：适用性判定（本地计算，不耗 LLM 配额）
// ============================================================

/**
 * 平台族归一化（2026-11-17 实测踩坑）
 *
 * 起因：用户说「Ubuntu 22.04」，解法标「Linux（Ubuntu 20.04/22.04 验证过）」，
 * 旧实现只做字面量包含判断（"linux".includes("ubuntu 22.04") 为 false），
 * 于是判成 conflicts，输出「你的环境是 Ubuntu 22.04，此方案适用于 Linux」——
 * 一句自相矛盾的结论。
 *
 * 这是产品最不能犯的错：把常识性错误包装成专业判断。
 * 用户一旦看到这种句子，就不会再相信另外三张卡的判定。
 */
const PLATFORM_FAMILIES: Array<{ test: RegExp; families: string[] }> = [
  // WSL2 提供的是 Linux 用户态，Windows 专有操作（注册表、PowerShell 服务）
  // 在 WSL 里并不适用于宿主。因此只折叠到 linux，不做双向折叠。
  { test: /\bwsl2?\b/, families: ['linux'] },
  {
    test: /linux|ubuntu|debian|centos|fedora|rocky|alma|alpine|kali|raspbian|manjaro|opensuse|suse|mint/,
    families: ['linux'],
  },
  { test: /windows|win\s*(?:7|8|10|11|server)|\bwin\b/, families: ['windows'] },
  { test: /mac\s*os|macos|os\s*x|darwin|macbook|\bmac\b/, families: ['macos'] },
];

/** 把一个平台字符串折叠成族集合；认不出的平台退回字面量，保持保守 */
export function platformFamilies(raw: string): Set<string> {
  const s = raw.toLowerCase();
  const out = new Set<string>();
  for (const { test, families } of PLATFORM_FAMILIES) {
    if (test.test(s)) families.forEach((f) => out.add(f));
  }
  if (out.size === 0) out.add(s.trim());
  return out;
}

/** 用户平台与解法限定平台是否有交集 */
export function platformsOverlap(userPlatform: string, premisePlatform: string): boolean {
  const up = userPlatform.toLowerCase();
  const pl = premisePlatform.toLowerCase();
  if (up.includes(pl) || pl.includes(up)) return true;
  const a = platformFamilies(userPlatform);
  const b = platformFamilies(premisePlatform);
  for (const f of a) if (b.has(f)) return true;
  return false;
}

export function judgeApplicability(
  premise: SolutionCard['premise'],
  profile: UserProfile,
): { applicability: SolutionCard['applicability']; conflictReason?: string } {
  const env = profile.environment;

  // 平台冲突：解法限定了平台，而用户平台不在其中
  if (env.platform && premise.platform.length) {
    const matched = premise.platform.some((p) => platformsOverlap(env.platform!, p));
    if (!matched) {
      return {
        applicability: 'conflicts',
        conflictReason: `你的环境是 ${env.platform}，此方案适用于 ${premise.platform.join(' / ')}`,
      };
    }
  }

  // 构建工具冲突
  if (env.buildTool && premise.buildTool) {
    if (env.buildTool.toLowerCase() !== premise.buildTool.toLowerCase()) {
      return {
        applicability: 'conflicts',
        conflictReason: `你使用 ${env.buildTool}，此方案基于 ${premise.buildTool}`,
      };
    }
  }

  // 前提未声明 → unknown，不是 fits
  // 这一条很重要：原文没说清楚就不能假装适用
  if (!premise.stated) {
    const hasAny =
      premise.versions.length || premise.platform.length || premise.buildTool || premise.prerequisites.length;
    if (!hasAny) return { applicability: 'unknown' };
  }

  /**
   * ★ 维度级未知判定
   *
   * 解法限定了某个维度，但用户在该维度上信息缺失 → unknown，不能判 fits。
   *
   * 实测踩坑一：此前只做「用户环境信息总量为 0 才 unknown」的全局判断，
   * 导致「用户说了 runtime=Docker 但没说平台」时，
   * 一个 Linux 专属方案被误判为 fits。
   *
   * 实测踩坑二（2026-11-16）：加上维度判定后又矫枉过正 ——
   * case-001 示例中 4 张卡全判 unknown，因为解法都标了 buildTool=Maven
   * 而用户没明说。但报错栈里有 `dev.langchain4j.spring.boot.starter`，
   * Maven 实际上是可从证据推定的。
   *
   * 结论：维度缺失时，先尝试从报错原文与症状中**推定**，
   * 推定成功则正常判定并在卡片上标注依据；推定不了才判 unknown。
   */
  const inferredBuildTool = env.buildTool ?? inferBuildToolFromContext(profile);

  if (premise.platform.length && !env.platform) {
    return {
      applicability: 'unknown',
      conflictReason: `此方案限定 ${premise.platform.join(' / ')}，但你未说明所用平台`,
    };
  }
  if (premise.buildTool && !inferredBuildTool) {
    return {
      applicability: 'unknown',
      conflictReason: `此方案基于 ${premise.buildTool}，但你未说明构建工具`,
    };
  }
  if (premise.buildTool && inferredBuildTool) {
    if (premise.buildTool.toLowerCase() !== inferredBuildTool.toLowerCase()) {
      return {
        applicability: 'conflicts',
        conflictReason: `你的项目看起来使用 ${inferredBuildTool}，此方案基于 ${premise.buildTool}`,
      };
    }
  }

  // 用户环境信息太少，无法判定
  const known = [env.platform, env.runtime, inferredBuildTool, env.hardware].filter(Boolean).length;
  if (known === 0 && !env.versions.length) return { applicability: 'unknown' };

  return { applicability: 'fits' };
}

/**
 * 从报错原文与症状中推定构建工具。
 *
 * ★ 这不违反「推断不能冒充声明」原则：
 *   推定依据来自用户自己贴的报错栈，是强证据而非凭空猜测。
 *   例如栈里出现 `spring.boot.starter` 或 `pom.xml` 基本可确定是 Maven。
 *
 *   注意它只用于 applicability 判定，不会写回 profile.environment，
 *   也不会让解法卡的 premise.stated 变成 true。
 */
function inferBuildToolFromContext(profile: UserProfile): string | null {
  const hay = `${profile.symptom} ${profile.rawError ?? ''}`.toLowerCase();
  if (!hay.trim()) return null;
  // Gradle 特征优先判断，避免被 Java 生态通用词误导
  if (/gradle|build\.gradle|\.kts\b/.test(hay)) return 'Gradle';
  if (/maven|pom\.xml|mvn\b|spring\.boot\.starter|spring-boot-starter/.test(hay)) return 'Maven';
  if (/package\.json|npm\b|pnpm|yarn\b/.test(hay)) return 'npm';
  if (/pip\b|requirements\.txt|pyproject\.toml|poetry/.test(hay)) return 'pip';
  return null;
}

// ============================================================
// 阶段四：失效预警（基于 EditTime，本地计算）
// ============================================================
export function assessStaleness(editTime: number, domain: string): SolutionCard['staleness'] {
  if (!editTime) return undefined;
  const ageDays = (Date.now() / 1000 - editTime) / 86400;

  // 前沿领域（llm / agent-arch）时效更敏感，阈值收紧
  const frontier = domain === 'llm' || domain === 'agent-arch';
  const midDays = frontier ? 90 : 180;
  const highDays = frontier ? 365 : 540;

  let riskLevel: 'low' | 'mid' | 'high' = 'low';
  if (ageDays > highDays) riskLevel = 'high';
  else if (ageDays > midDays) riskLevel = 'mid';

  const months = Math.round(ageDays / 30);
  const warning =
    riskLevel === 'high'
      ? `该内容约 ${months} 个月前发布，${frontier ? '此领域版本迭代极快，' : ''}方案可能已失效，请核对当前版本`
      : riskLevel === 'mid'
        ? `该内容约 ${months} 个月前发布，建议核对版本是否仍适用`
        : undefined;

  return { sourceTime: editTime, riskLevel, ...(warning ? { warning } : {}) };
}

// ============================================================
// 环境补全：推断 vs 声明
// ============================================================

/**
 * 第一层：OAuth 画像推断（§5.4）
 *
 * ★ 只填用户没说的字段。用户明确声明的信息优先级永远更高——
 *   推断不能冒充声明，这与 premise.stated 是同一套原则。
 */
function applyInferredProfile(raw: UserProfile, inferred?: DiagnoseOptions['inferred']): UserProfile {
  if (!inferred) return raw;
  return {
    ...raw,
    environment: {
      ...raw.environment,
      platform: raw.environment.platform ?? inferred.platform ?? null,
    },
    domain: raw.domain === 'other' && inferred.domain ? inferred.domain : raw.domain,
    // 被画像补全的字段从 missingCritical 中移除，避免重复追问
    missingCritical: raw.missingCritical.filter((m) => {
      if (inferred.platform && /平台|操作系统|系统/.test(m)) return false;
      return true;
    }),
  };
}

/**
 * 第二层：背景面板的显式声明。
 *
 * 与画像的差别只有一点，但很关键：这是**用户自己选的**。
 * 所以它能覆盖文本抽取的结果，也能把对应的「还需要确认」提示抹掉。
 */
const BACKGROUND_FIELD_PATTERNS: Array<{ field: keyof Background; test: RegExp }> = [
  { field: 'platform', test: /平台|操作系统|系统|发行版/ },
  { field: 'runtime', test: /运行时|容器|Docker|部署方式|部署形态/ },
  { field: 'buildTool', test: /构建工具|包管理|Maven|Gradle|npm|pip/ },
  { field: 'versions', test: /版本/ },
];

function applyDeclaredBackground(profile: UserProfile, bg?: Background): UserProfile {
  if (!bg) return profile;

  const declared = new Set<keyof Background>();
  if (bg.platform) declared.add('platform');
  if (bg.runtime) declared.add('runtime');
  if (bg.buildTool) declared.add('buildTool');
  if (bg.versions.length) declared.add('versions');
  if (declared.size === 0) return profile;

  return {
    ...profile,
    environment: {
      ...profile.environment,
      platform: bg.platform ?? profile.environment.platform,
      runtime: bg.runtime ?? profile.environment.runtime,
      buildTool: bg.buildTool ?? profile.environment.buildTool,
      versions: bg.versions.length ? bg.versions : profile.environment.versions,
    },
    missingCritical: profile.missingCritical.filter(
      (m) => !BACKGROUND_FIELD_PATTERNS.some(({ field, test }) => declared.has(field) && test.test(m)),
    ),
  };
}

// ============================================================
// 主流程
// ============================================================
export async function diagnose(
  userInput: string,
  opts: DiagnoseOptions = {},
): Promise<DiagnoseResult> {
  const { topK = 18, onProgress = () => {}, inferred, background } = opts;

  // ---- 阶段一：解构 ----
  onProgress({ type: 'deconstruct:start' });
  const { profile: rawProfile, queries } = await deconstruct(userInput);

  /**
   * 环境补全分两层，顺序不能反。
   *
   * 1. OAuth 画像推断（§5.4）—— 只填用户没说的字段，属于「猜」
   * 2. 背景面板声明 —— 用户亲手选的，属于「说」，优先级更高
   *
   * 先推断后声明，声明才能覆盖推断；反过来会让画像压过用户的选择。
   */
  const profile: UserProfile = applyDeclaredBackground(
    applyInferredProfile(rawProfile, inferred),
    background,
  );

  onProgress({ type: 'deconstruct:done', profile, queries });

  // ---- 阶段二：多角度并行检索 ----
  onProgress({ type: 'search:start', queryCount: queries.length });
  const candidates = await multiAngleSearch(queries);
  const withComment = candidates.filter((c) => c.CommentInfoList?.length).length;
  onProgress({
    type: 'search:done',
    candidateCount: candidates.length,
    withCommentCount: withComment,
  });

  if (!candidates.length) {
    return { profile, queries, candidateCount: 0, cards: [] };
  }

  // ---- 阶段三前：重排截断 ----
  const ranked = rankCandidates(candidates, profile);
  const top = ranked.slice(0, topK).map((r) => r.item as ZhihuItem);
  onProgress({ type: 'rank:done', topCount: top.length });

  // ---- 阶段三：抽取 + 合成 ----
  onProgress({ type: 'extract:start' });
  const evidenceInput = toEvidenceInput(top);
  const rawExtract = await zhidaJson<unknown>(buildExtractPrompt(profile, evidenceInput));
  const parsed = ExtractionResultSchema.safeParse(rawExtract);
  if (!parsed.success) {
    onProgress({ type: 'error', message: '解法抽取结构校验失败' });
    return { profile, queries, candidateCount: candidates.length, cards: [] };
  }
  onProgress({ type: 'extract:done', solutionCount: parsed.data.solutions.length });

  // ---- 组装解法卡 ----
  const cards: SolutionCard[] = [];
  for (const sol of parsed.data.solutions) {
    const evidences: Evidence[] = sol.evidenceIndexes
      .filter((i) => i >= 0 && i < top.length)
      .map((i) => {
        const it = top[i];
        const lvl = Math.min(4, Math.max(1, parseInt(it.AuthorityLevel, 10) || 2)) as 1 | 2 | 3 | 4;
        return {
          url: it.Url,
          title: it.Title,
          authorityLevel: lvl,
          voteUpCount: it.VoteUpCount,
          fromComment: sol.fromComment,
          quote: sol.fromComment
            ? (it.CommentInfoList?.[0]?.Content ?? it.ContentText).slice(0, 220)
            : it.ContentText.slice(0, 220),
          editTime: it.EditTime,
        };
      });

    const premise = { ...sol.premise, scale: null };
    const { applicability, conflictReason } = judgeApplicability(premise, profile);
    const newestEditTime = evidences.length
      ? Math.max(...evidences.map((e) => e.editTime ?? 0))
      : 0;

    const card = SolutionCardSchema.parse({
      id: randomUUID(),
      title: sol.title,
      steps: sol.steps,
      premise,
      applicability,
      ...(conflictReason ? { conflictReason } : {}),
      staleness: assessStaleness(newestEditTime, profile.domain),
      evidence: evidences,
      confidence: sol.confidence,
    });
    cards.push(card);
    onProgress({ type: 'card', card });
  }

  // 排序：fits 在前，unknown 次之，conflicts 最后（但保留展示）
  const order = { fits: 0, unknown: 1, conflicts: 2 } as const;
  cards.sort((a, b) => order[a.applicability] - order[b.applicability] || b.confidence - a.confidence);

  return { profile, queries, candidateCount: candidates.length, cards };
}
