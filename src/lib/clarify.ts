import { z } from 'zod';
import type { ClarifyDimension, MissingCondition } from './schema/user-profile';

/**
 * 澄清问题（技术背景的动态版）
 *
 * ★ 为什么是动态的：
 *   固定的「平台 / 运行时 / 工具链」只覆盖 Java 后端排障这一类问题。
 *   问「为什么模型不触发工具调用」时，Maven/Gradle 毫无意义。
 *
 * ★ 为什么不需要额外的 LLM 调用：
 *   deconstruct 本来就会返回缺失条件，它是模型针对**这一道题**生成的。
 *   我们只是把它从「结果页的提示文字」变成「读题后的可回答问题」。零新增额度。
 *
 * ★ 为什么选项仍由本地给：
 *   选项是有限、可枚举的（系统就那么几个、显卡品牌就那么几个）。
 *   维度由模型标注（它能读懂自己在问什么），选项由维度查表得到。
 *   让模型连选项一起生成，只会多一次调用、多一分不稳定。
 */

export const ClarifyItemSchema = z.object({
  /** 这条问题在问哪个环境维度，决定给什么选项 */
  dimension: z.enum(['platform', 'runtime', 'buildTool', 'hardware', 'versions', 'other']),
  /** 要问用户的问题，来自模型的缺失条件 */
  question: z.string(),
  /** 可点选的选项；null 表示只能自由输入 */
  options: z.array(z.string()).nullable().default(null),
});
export type ClarifyItem = z.infer<typeof ClarifyItemSchema>;

export const ClarifyAnswerSchema = z.object({
  question: z.string().max(300),
  answer: z.string().max(300),
});
export type ClarifyAnswer = z.infer<typeof ClarifyAnswerSchema>;

/**
 * 维度 → 选项表。
 *
 * ★ 这张表取代了上一版的「按问题关键词猜维度」正则表。
 *   猜法的致命伤是中文分隔符语义过载：「及」既连接同义成分（操作系统及发行版），
 *   也连接两个独立问题（构建工具及依赖声明方式），正则分不清。
 *   现在维度由模型给，这里只做"维度 → 选项"的确定性映射。
 */
const DIMENSION_OPTIONS: Record<ClarifyDimension, string[] | null> = {
  platform: ['Windows', 'macOS', 'Linux'],
  runtime: ['本地', 'Docker', '云服务器'],
  buildTool: ['Maven', 'Gradle', 'npm', 'pip'],
  hardware: ['NVIDIA', 'AMD', 'Intel'],
  versions: null,
  other: null,
};

/**
 * 是非题的兜底。
 *
 * 只在维度为 other 时生效——此时模型认为它不属于五个环境维度，
 * 但「是否已安装 X」这类问题仍然适合给是/否。
 * 这与上一版的 bug 不冲突：那次是「是否」规则抢在了具体维度前面。
 */
const BINARY_QUESTION = /^(是否|有没有|是不是)|(是否|有没有)\s/;

function optionsFor(dimension: ClarifyDimension, question: string): string[] | null {
  const fixed = DIMENSION_OPTIONS[dimension];
  if (fixed) return [...fixed, '不确定'];
  if (dimension === 'other' && BINARY_QUESTION.test(question)) return ['是', '否', '不确定'];
  return null;
}

/** 缺失条件 → 可回答的条目。最多 5 条，再多就变成审问而不是问诊了 */
export function toClarifyItems(conditions: MissingCondition[]): ClarifyItem[] {
  return conditions.slice(0, 5).map((c) => ({
    dimension: c.dimension,
    question: c.question,
    options: optionsFor(c.dimension, c.question),
  }));
}

/** 用户表示"不知道"的几种说法。它们不算有效声明，但要算"已经问过了" */
export const UNCERTAIN_WORDS = /^(不确定|不清楚|不知道|说不好|跳过|随便)$/;
