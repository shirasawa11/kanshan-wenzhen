import { z } from 'zod';

/**
 * 澄清问题（技术背景的动态版）
 *
 * ★ 为什么是动态的：
 *   固定的「平台 / 运行时 / 工具链」只覆盖 Java 后端排障这一类问题。
 *   问「为什么模型不触发工具调用」时，Maven/Gradle 毫无意义。
 *
 * ★ 为什么不需要额外的 LLM 调用：
 *   deconstruct 本来就会返回 missingCritical ——「缺失且会影响判断的关键条件」，
 *   它是模型针对**这一道题**生成的。我们只是把它从「结果页的提示文字」
 *   变成「读题后的可回答问题」。零新增额度。
 *
 * ★ 为什么选项仍由本地规则给：
 *   选项是有限的、可枚举的（系统就那么几个、显卡品牌就那么几个），
 *   再调一次模型去生成选项既贵又不稳定。问题动态、选项固定，是这里的最优切分。
 */

export const ClarifyItemSchema = z.object({
  /** 要问用户的问题，直接来自 missingCritical */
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
 * 选项规则表。
 *
 * ★ 顺序有意义，而且是踩过坑的（2026-11-17）：
 *   曾把「是否」放在第一位，结果演示案例里的
 *   「构建工具及依赖声明方式（Maven/Gradle、是否用 BOM 或统一版本变量）」
 *   被是非题规则命中，只给了「是 / 否 / 不确定」。
 *   用户按字面理解选了「是」（本意是"我用 Maven"），
 *   而系统把「是」当成了构建工具的名字写进环境，
 *   于是判出「你使用 是，此方案基于 Maven」这种自相矛盾的冲突。
 *
 *   结论：具体维度词（构建工具/系统/运行时/显卡）必须优先，
 *   泛化的「是否」只能兜底。
 */
const RULES: Array<{ test: RegExp; options: string[] }> = [
  { test: /构建工具|包管理|依赖声明|依赖管理/, options: ['Maven', 'Gradle', 'npm', 'pip'] },
  { test: /操作系统|发行版|系统版本|平台/, options: ['Windows', 'macOS', 'Linux'] },
  { test: /运行时|部署方式|部署形态|跑在哪里/, options: ['本地', 'Docker', '云服务器'] },
  { test: /显卡|GPU|显存|硬件/, options: ['NVIDIA', 'AMD', 'Intel'] },
  { test: /模型/, options: ['GPT-4o', 'Claude', 'DeepSeek', 'Qwen'] },
  // 只有前面都不匹配时才退到是非题
  { test: /是否|有没有|是不是/, options: ['是', '否'] },
];

/**
 * 为一个问题推导可点选项；推导不出就返回 null（前端渲染成自由输入）。
 *
 * 所有选项都补一个「不确定」——
 * 蒙一个假答案比留空更糟：它会让 applicability 从诚实的 unknown 变成错误的 fits。
 */
export function deriveClarifyOptions(question: string): string[] | null {
  for (const rule of RULES) {
    if (rule.test.test(question)) return [...rule.options, '不确定'];
  }
  return null;
}

/** missingCritical → 可回答的条目。最多 5 条，再多就变成审问而不是问诊了 */
export function toClarifyItems(missingCritical: string[]): ClarifyItem[] {
  return missingCritical
    .slice(0, 5)
    .map((question) => ({ question, options: deriveClarifyOptions(question) }));
}

/** 用户表示"不知道"的几种说法。它们不算有效声明，但要算"已经问过了" */
export const UNCERTAIN_WORDS = /^(不确定|不清楚|不知道|说不好|跳过|随便)$/;
