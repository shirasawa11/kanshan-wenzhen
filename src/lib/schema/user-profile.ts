import { z } from 'zod';

/**
 * 用户环境画像
 *
 * 来源有二：
 *   1. 从用户输入中抽取（管线阶段一）
 *   2. OAuth 授权后从收藏/创作推断（P3 加分项）
 *
 * 它是 applicability 判定的基准：解法的 premise 与此对齐，
 * 产出 fits / conflicts / unknown。
 */

export const DomainSchema = z.enum([
  'software-ops',  // 软件操作
  'llm',           // 大语言模型
  'agent-arch',    // Agent 架构
  'other',
]);
export type Domain = z.infer<typeof DomainSchema>;

/**
 * 澄清条目的维度。
 *
 * ★ 为什么让模型标维度，而不是本地用正则从问题文本里猜：
 *   实测猜错过——「构建工具及依赖声明方式（Maven/Gradle、是否用 BOM…）」
 *   被「是否」规则抢走，给了「是/否」，用户选「是」后系统把「是」
 *   当成构建工具名，判出「你使用 是，此方案基于 Maven」。
 *   维度是"这句问题在问什么"，只有生成这句话的模型知道。
 */
export const ClarifyDimensionSchema = z.enum([
  'platform', // 操作系统 / 发行版
  'runtime', // 本地 / Docker / 云
  'buildTool', // Maven / Gradle / npm / pip
  'hardware', // 显卡 / 显存
  'versions', // 版本号
  'other', // 对不上五维度的（如"容器内具体表现"）
]);
export type ClarifyDimension = z.infer<typeof ClarifyDimensionSchema>;

export const MissingConditionSchema = z.object({
  dimension: ClarifyDimensionSchema.default('other'),
  question: z.string().min(1),
});
export type MissingCondition = z.infer<typeof MissingConditionSchema>;

/**
 * 容错：模型偶尔会把条目写成纯字符串（旧格式）。
 *
 * 直接让 safeParse 失败会连累整次解构降级成"单 query + 空画像"，
 * 代价远大于把一条降级成 other。所以这里做字符串 → other 的转换。
 */
const MissingConditionInput = z.union([
  MissingConditionSchema,
  z
    .string()
    .min(1)
    .transform((question) => ({ dimension: 'other' as const, question })),
]);

export const UserProfileSchema = z.object({
  /** 症状的规范化描述 */
  symptom: z.string(),
  /** 原始报错文本（若有） */
  rawError: z.string().nullable().default(null),

  environment: z.object({
    /** 用户声明的版本信息 */
    versions: z.array(z.string()).default([]),
    /** Windows / macOS / Linux / WSL2 等；未声明为 null */
    platform: z.string().nullable().default(null),
    /** 本地 / Docker / 云端；未声明为 null */
    runtime: z.string().nullable().default(null),
    /** 构建工具，如 Maven / Gradle / npm / pip */
    buildTool: z.string().nullable().default(null),
    /** 硬件信息，如 NVIDIA / Intel / AMD 显卡 —— case-010 证明这是硬条件 */
    hardware: z.string().nullable().default(null),
  }),

  /**
   * 已尝试过的方案。
   * 很重要：用户试过的不应再被推荐为首选，这是与通用搜索的直观差异。
   */
  tried: z.array(z.string()).default([]),

  domain: DomainSchema.default('other'),

  /**
   * ★ 缺失的关键条件
   *
   * 非空时，管线阶段一应主动追问一句，形成「问诊感」。
   * case-004 / 009 / 010 专门测试这个能力。
   *
   * ★ 2026-11-17 起改为结构化条目（{ dimension, question }）：
   *   旧版是纯字符串，字段归属只能靠正则从问题文本里猜，
   *   猜错过一次——「构建工具及依赖声明方式（…是否用 BOM…）」被当成是非题，
   *   用户选「是」，系统把「是」当成构建工具名，判出
   *   「你使用 是，此方案基于 Maven」。现在由模型直接标注 dimension。
   */
  missingCritical: z.array(MissingConditionInput).max(6).default([]),
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

/**
 * 知乎画像推断出来的环境补全（前端 → API 的入参校验）
 *
 * 此前 route 里写的是 `inferred as any`，等于把类型检查关掉了。
 * 定义这个 schema 后两端共用同一份契约，O19 的类型谎言随之消失。
 */
export const InferredProfileSchema = z.object({
  platform: z.string().nullable().optional(),
  domain: DomainSchema.nullable().optional(),
});
export type InferredProfile = z.infer<typeof InferredProfileSchema>;

/** 阶段一的完整输出：画像 + 多角度检索词 */
export const DeconstructResultSchema = z.object({
  profile: UserProfileSchema,
  /**
   * 多角度检索词，6-8 条。
   *
   * ★ 这是绕开 zhihu_search「Count≤10 且不可翻页」限制的唯一途径，
   *   也是产品价值主张本身——用户不会搜，所以搜不到那条小众帖。
   *
   * 建议切面：报错原文 / 症状白话 / 组件+版本 / 同类问题 / 替代方案名 / 原理层
   */
  queries: z.array(z.string()).min(1).max(10),
});
export type DeconstructResult = z.infer<typeof DeconstructResultSchema>;
