import { z } from 'zod';

/**
 * 看山问诊 · 核心数据契约
 *
 * ★ 这是整个项目最重要的结构。任何改动必须同步更新计划书 §4.1。
 *
 * 设计意图（勿在实现时简化掉，否则项目失去全部价值）：
 *   - premise.stated   区分「原文明说」与「我们推断」。原文没说就老实标 false，严禁编造。
 *   - applicability    三态而非过滤。conflicts 的卡片也要展示，并说明冲突原因。
 *   - fromComment      评论是一等证据。实测知乎评论返回率 88%。
 */

// ============================================================
// 前提条件
// ============================================================
export const PremiseSchema = z.object({
  /** 版本约束，如 ["langchain>=0.3", "Python 3.10+"] */
  versions: z.array(z.string()).default([]),
  /** 平台约束，如 ["Windows", "Linux"] */
  platform: z.array(z.string()).default([]),
  /** 构建工具，如 "Maven" / "Gradle"；原文未提为 null */
  buildTool: z.string().nullable().default(null),
  /** 规模场景，如 "本地 demo" / "生产并发"；未提为 null */
  scale: z.string().nullable().default(null),
  /** 前置依赖，如 ["需 API Key", "需 GPU", "需管理员权限"] */
  prerequisites: z.array(z.string()).default([]),
  /**
   * ★ 诚实性标记
   * true  = 原文明确声明了该前提
   * false = 我们从上下文推断的
   *
   * UI 必须对这两种情况做视觉区分。这种诚实感是评审加分项。
   */
  stated: z.boolean(),
});
export type Premise = z.infer<typeof PremiseSchema>;

// ============================================================
// 证据
// ============================================================
export const EvidenceSchema = z.object({
  /**
   * 只接受 http(s)。
   *
   * 证据链接会直接渲染成 <a href>，若混入 `javascript:` 就是点击即执行。
   * 虽然当前 URL 来自知乎接口而非模型生成，但纵深防御的成本只有一行。
   */
  url: z
    .string()
    .refine((u) => /^https?:\/\//i.test(u), { message: '证据链接必须是 http(s)' }),
  title: z.string(),
  /** 知乎官方权威分级 1-4。与赞数是独立信号，是重排核心依据 */
  authorityLevel: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  voteUpCount: z.number().int().default(0),
  /**
   * ★ 该证据是否来自评论区
   *
   * 评论承担三种不可替代的角色（见计划书 §10.6）：
   *   1. 更快的解法   —— 正文踩两天，评论一行命令
   *   2. 时代修正     —— 正文组件已废弃，评论指出替代方案
   *   3. 失败经历即前提证据 —— 正文作者只写成功路径，失败者的留言标出边界
   */
  fromComment: z.boolean().default(false),
  /** 支撑本解法的原始片段 */
  quote: z.string(),
  /** 来源内容的最后编辑时间戳（秒） */
  editTime: z.number().int().optional(),
});
export type Evidence = z.infer<typeof EvidenceSchema>;

// ============================================================
// 时效性
// ============================================================
export const StalenessSchema = z.object({
  /** 来自 EditTime */
  sourceTime: z.number().int(),
  riskLevel: z.enum(['low', 'mid', 'high']),
  /** 如「该方法基于 2024-03 版本，此后该库有 breaking change」 */
  warning: z.string().optional(),
});
export type Staleness = z.infer<typeof StalenessSchema>;

// ============================================================
// 解法卡（核心输出单元）
// ============================================================
export const SolutionCardSchema = z.object({
  id: z.string(),
  /** 解法的一句话概括 */
  title: z.string(),
  /** 可执行步骤 */
  steps: z.array(z.string()).default([]),

  premise: PremiseSchema,

  /**
   * ★ 与用户环境画像的对齐结果（三态，不做过滤）
   *
   * conflicts 的卡片也要展示并说明原因——
   * 用户需要知道「为什么网上最流行的方案对我不适用」。
   */
  applicability: z.enum(['fits', 'conflicts', 'unknown']),
  /** 如「你的环境是 Windows，此方案依赖 Linux 的 fork 语义」 */
  conflictReason: z.string().optional(),

  staleness: StalenessSchema.optional(),
  evidence: z.array(EvidenceSchema).default([]),
  confidence: z.number().min(0).max(1).default(0.5),
});
export type SolutionCard = z.infer<typeof SolutionCardSchema>;

// ============================================================
// LLM 抽取用的宽松 Schema
// ============================================================
/**
 * 直答返回的原始结构。字段比 SolutionCard 少且更宽松，
 * 因为 id / staleness / applicability 由后端计算填充，不交给模型。
 *
 * 实测（计划书 §3.6）：zhida-fast-1p5 可稳定输出本结构，
 * 且对原文未声明的字段返回 null 而非编造。
 */
export const ExtractedSolutionSchema = z.object({
  title: z.string(),
  steps: z.array(z.string()).default([]),
  premise: z.object({
    versions: z.array(z.string()).default([]),
    platform: z.array(z.string()).default([]),
    buildTool: z.string().nullable().default(null),
    prerequisites: z.array(z.string()).default([]),
    stated: z.boolean(),
  }),
  fromComment: z.boolean().default(false),
  /** 指向输入证据列表的下标，用于回连证据链 */
  evidenceIndexes: z.array(z.number().int()).default([]),
  confidence: z.number().min(0).max(1).default(0.5),
});
export type ExtractedSolution = z.infer<typeof ExtractedSolutionSchema>;

export const ExtractionResultSchema = z.object({
  solutions: z.array(ExtractedSolutionSchema).default([]),
});
export type ExtractionResult = z.infer<typeof ExtractionResultSchema>;
