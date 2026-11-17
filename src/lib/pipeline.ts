import { randomUUID } from 'node:crypto';
import { multiAngleSearch, zhidaJson, type ZhihuItem } from './zhihu/client';
import { rankCandidates } from './scoring';
import { buildDeconstructPrompt } from './prompts/deconstruct';
import { buildExtractPrompt, toEvidenceInput } from './prompts/extract';
import {
  DeconstructResultSchema,
  type DeconstructResult,
  type UserProfile,
  type Domain,
} from './schema/user-profile';
import { toClarifyItems, UNCERTAIN_WORDS, type ClarifyAnswer, type ClarifyItem } from './clarify';
import type { ClarifyDimension } from './schema/user-profile';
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
  | { type: 'profile:updated'; profile: UserProfile }
  | { type: 'search:start'; queryCount: number }
  | { type: 'search:done'; candidateCount: number; withCommentCount: number; failedCount: number }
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
   * 用户在澄清环节给出的回答（2026-11-17 改为动态澄清）。
   *
   * 优先级高于文本抽取与画像推断：
   *   澄清回答（声明） > 描述文本（声明） > OAuth 画像（推断）
   * 回答了但内容为「不确定」的条目，只算"问过了"，不会写进 environment。
   */
  answers?: ClarifyAnswer[];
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
    if (!buildToolsOverlap(env.buildTool, premise.buildTool)) {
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
    if (!buildToolsOverlap(premise.buildTool, inferredBuildTool)) {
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
    // 被画像补全的字段从缺失条件中移除，避免重复追问
    missingCritical: raw.missingCritical.filter(
      (m) => !(inferred.platform && m.dimension === 'platform'),
    ),
  };
}

/**
 * 第二层：澄清环节的回答。
 *
 * 与画像的差别只有一点，但很关键：这是**用户自己答的**。
 * 所以它能覆盖文本抽取的结果，也能把对应的问题从「还需要确认」里抹掉。
 *
 * 只有能对上维度的回答才写进 environment；
 * 对不上的（例如「容器内日志没有 CUDA 输出」）仍然保留，
 * 通过 `answers` 原样传给抽取 prompt —— 模型比正则更懂它是什么意思。
 */
const ANSWER_FIELD_PATTERNS: Array<{
  field: 'platform' | 'runtime' | 'buildTool' | 'hardware' | 'versions';
  test: RegExp;
}> = [
  { field: 'platform', test: /操作系统|发行版|系统版本|平台/ },
  { field: 'runtime', test: /运行时|部署方式|部署形态|跑在哪里/ },
  { field: 'buildTool', test: /构建工具|包管理|依赖声明|依赖管理/ },
  { field: 'hardware', test: /显卡|GPU|显存|硬件/ },
  { field: 'versions', test: /版本/ },
];

/**
 * 写入环境前必须过这一关：值本身得像这个维度的东西。
 *
 * ★ 起因（2026-11-17 实测）：修复选项顺序之前，用户对
 *   「构建工具及依赖声明方式（…是否用 BOM…）」选了「是」，
 *   结果 `buildTool` 被写成字符串「是」，判出
 *   「你使用 是，此方案基于 Maven」这种自相矛盾的结论。
 *
 *   选项顺序已经修正，但这一层不能省：用户完全可能自己在输入框里打「是」。
 */
const ANSWER_VALUE_PATTERNS: Record<
  'platform' | 'runtime' | 'buildTool' | 'hardware' | 'versions',
  RegExp
> = {
  platform:
    /windows|mac|darwin|linux|ubuntu|debian|centos|fedora|rocky|alma|alpine|kali|wsl|win\s*(?:7|8|10|11|server)/i,
  runtime: /本地|本机|docker|容器|云|服务器|k8s|kubernetes|vercel|railway|内网/i,
  buildTool: /maven|gradle|npm|yarn|pnpm|pip|poetry|conda|cargo|go\s*mod|\bant\b|bazel/i,
  hardware: /nvidia|amd|intel|rtx|gtx|radeon|geforce|\barc\b|apple|m[1-4]\b/i,
  versions: /\d|版|beta|alpha|rc|latest/i,
};

/**
 * 构建工具也用"包含"比较，而不是严格相等。
 * 「Maven Wrapper」「Apache Maven」与「Maven」是同一件事，
 * 严格相等会造出"你使用 Maven Wrapper，此方案基于 Maven"这种假冲突。
 */
function buildToolsOverlap(a: string, b: string): boolean {
  const x = a.toLowerCase().trim();
  const y = b.toLowerCase().trim();
  return x === y || x.includes(y) || y.includes(x);
}

export function applyAnswers(profile: UserProfile, answers: ClarifyAnswer[] = []): UserProfile {
  if (!answers.length) return profile;

  const env = { ...profile.environment };
  const answered = new Set<string>();

  for (const { question, answer } of answers) {
    const a = answer.trim();
    if (!a) continue;
    answered.add(question);
    // 「不确定」= 已经问过了，但不是有效声明。绝不拿它去填 environment
    if (UNCERTAIN_WORDS.test(a)) continue;

    /**
     * 维度优先取模型标注的那个（`missingCritical[].dimension`）。
     * 只有在找不到时才退回关键词匹配——那是给旧缓存与字符串条目留的兜底路径。
     */
    const dimension: ClarifyDimension | null =
      profile.missingCritical.find((m) => m.question === question)?.dimension ??
      ANSWER_FIELD_PATTERNS.find(({ test }) => test.test(question))?.field ??
      null;

    if (!dimension || dimension === 'other') continue;
    // 值不像这个维度 → 不写进环境（但这条问题仍算"问过了"，不再追问）
    if (!ANSWER_VALUE_PATTERNS[dimension].test(a)) continue;

    if (dimension === 'versions') {
      if (!env.versions.includes(a)) env.versions = [...env.versions, a];
    } else {
      env[dimension] = a;
    }
  }

  return {
    ...profile,
    environment: env,
    missingCritical: profile.missingCritical.filter((m) => !answered.has(m.question)),
  };
}

// ============================================================
// 主流程
// ============================================================

export interface PreparedDiagnosis {
  profile: UserProfile;
  queries: string[];
  candidates: ZhihuItem[];
  /** 用初始画像排出来的前 topK，仅供澄清环节展示用；合成前会用最终画像重排 */
  top: ZhihuItem[];
  withCommentCount: number;
}

/**
 * 阶段一 + 二：读题、拆查询、多角度检索、重排截断。
 *
 * ★ 为什么要独立出来：
 *   澄清流程需要在「读到题、还没出卡」的中间点停下来问用户，
 *   直接问诊流程则一路跑完。两者共享这一段，只是后者不停。
 *
 * ★ 为什么检索放在提问之前：
 *   检索不依赖用户的回答。先跑完并写进缓存，用户填完澄清面板后
 *   只需要等抽取那一次直答，而不是「检索 + 抽取」两段。
 */
export async function prepare(
  userInput: string,
  opts: DiagnoseOptions = {},
): Promise<PreparedDiagnosis> {
  const { topK = 18, onProgress = () => {}, inferred } = opts;

  // ---- 阶段一：解构 ----
  onProgress({ type: 'deconstruct:start' });
  const { profile: rawProfile, queries } = await deconstruct(userInput);
  // 画像推断属于「猜」，只填用户没说的字段；用户的回答在合成阶段才合进来
  const profile = applyInferredProfile(rawProfile, inferred);
  onProgress({ type: 'deconstruct:done', profile, queries });

  // ---- 阶段二：多角度并行检索 ----
  onProgress({ type: 'search:start', queryCount: queries.length });
  /**
   * 检索失败必须被计数并上报（O29）。
   * 静默丢弃会让"候选少了 40 条"看起来像"网上内容少"，
   * 实际是限流——用户会因此怀疑产品能力，而不是重试。
   */
  let failedCount = 0;
  const candidates = await multiAngleSearch(queries, {
    onQueryFailure: ({ query, endpoint, error }) => {
      failedCount += 1;
      console.warn(`[search] ${endpoint} 检索失败「${query}」: ${error.message}`);
    },
  });
  const withCommentCount = candidates.filter((c) => c.CommentInfoList?.length).length;
  onProgress({
    type: 'search:done',
    candidateCount: candidates.length,
    withCommentCount,
    failedCount,
  });

  const top = candidates.length
    ? rankCandidates(candidates, profile)
        .slice(0, topK)
        .map((r) => r.item as ZhihuItem)
    : [];
  onProgress({ type: 'rank:done', topCount: top.length });

  return { profile, queries, candidates, top, withCommentCount };
}

export interface ClarifyResult {
  items: ClarifyItem[];
  profile: UserProfile;
  queries: string[];
  candidateCount: number;
}

/**
 * 澄清：读到题、检索完，但先不出卡，只把「缺什么」交回给用户。
 *
 * 这一段的额度成本是 1 次直答（解构）。检索是免费额度的大头，但那是另一本账。
 */
export async function clarify(
  userInput: string,
  opts: DiagnoseOptions = {},
): Promise<ClarifyResult> {
  const prepared = await prepare(userInput, opts);
  return {
    items: toClarifyItems(prepared.profile.missingCritical),
    profile: prepared.profile,
    queries: prepared.queries,
    candidateCount: prepared.candidates.length,
  };
}

/** 阶段三：抽取 + 合成 + 判定。澄清回答在这里生效 */
export async function synthesize(
  prepared: PreparedDiagnosis,
  opts: DiagnoseOptions = {},
): Promise<DiagnoseResult> {
  const { topK = 18, onProgress = () => {}, answers = [] } = opts;
  const { queries, candidates } = prepared;

  const profile = applyAnswers(prepared.profile, answers);
  // 无条件广播：即使一个字都没答，前端也需要这份 missingCritical
  // 来渲染"还需要确认"（跳过澄清时全靠它）
  onProgress({ type: 'profile:updated', profile });

  if (!candidates.length) {
    return { profile, queries, candidateCount: 0, cards: [] };
  }

  // 用最终画像重排：回答了「平台=Linux」之后，平台相关的证据权重会变
  const top = rankCandidates(candidates, profile)
    .slice(0, topK)
    .map((r) => r.item as ZhihuItem);

  // ---- 阶段三：抽取 + 合成 ----
  onProgress({ type: 'extract:start' });
  const evidenceInput = toEvidenceInput(top);
  const rawExtract = await zhidaJson<unknown>(buildExtractPrompt(profile, evidenceInput, answers));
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

/**
 * 一站式问诊：读题 → 检索 → 抽取 → 出卡。
 *
 * 澄清流程走的是 `prepare` + `synthesize` 两段（中间停下来问用户），
 * 这里是给「不需要澄清」的场景（eval 脚本、直接调用的 API）保留的合成入口。
 */
export async function diagnose(
  userInput: string,
  opts: DiagnoseOptions = {},
): Promise<DiagnoseResult> {
  const prepared = await prepare(userInput, opts);
  return synthesize(prepared, opts);
}
