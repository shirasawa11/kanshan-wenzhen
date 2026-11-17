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
   */
  missingCritical: z.array(z.string()).default([]),
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

/**
 * 用户显式声明的技术背景（前端 chips 面板，2026-11-17）
 *
 * ★ 与 `inferred`（OAuth 画像推断）严格区分：
 *   本对象是**用户自己选的**，属于声明；inferred 是系统猜的，属于推断。
 *   两者混传会让 premise.stated 那套「推断不能冒充声明」的原则失效。
 *
 * 未选中的键由前端直接不传，这里用 null 兜底，
 * 并在 pipeline 合并时以「null 表示未声明」参与优先级判断。
 */
const blankToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v);
const declaredText = z.preprocess(blankToNull, z.string().trim().min(1).nullable()).default(null);

export const BackgroundSchema = z.object({
  /** Windows / macOS / Linux / 其他（自由输入） */
  platform: declaredText,
  /** 本地 / Docker / 云服务器 / 其他 */
  runtime: declaredText,
  /** Maven / Gradle / npm / pip / 其他 */
  buildTool: declaredText,
  /** 版本与具体技术栈，如 ["langchain4j 1.0.0-beta5"] */
  versions: z.array(z.string().trim().min(1)).max(8).default([]),
});
export type Background = z.infer<typeof BackgroundSchema>;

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
