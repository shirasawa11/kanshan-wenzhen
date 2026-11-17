import type { ZhihuItem } from '../zhihu/client';
import type { UserProfile } from '../schema/user-profile';

/**
 * 管线调用 2：前提抽取 + 卡片合成（合并）
 *
 * ★ 关键设计：不逐条证据调用，而是把全部候选拼成一个 prompt 一次处理。
 *   实测（计划书 §3.6）直答能在单次调用中输出含多个解法的嵌套 JSON，
 *   且对原文未声明的字段返回 null 而非编造。
 */

export interface EvidenceInput {
  index: number;
  title: string;
  url: string;
  authorityLevel: string;
  voteUpCount: number;
  editTime: number;
  body: string;
  comments: string[];
}

export function toEvidenceInput(items: ZhihuItem[], maxBodyChars = 700): EvidenceInput[] {
  return items.map((it, i) => ({
    index: i,
    title: it.Title,
    url: it.Url,
    authorityLevel: it.AuthorityLevel,
    voteUpCount: it.VoteUpCount,
    editTime: it.EditTime,
    body: (it.ContentText ?? '').slice(0, maxBodyChars),
    comments: (it.CommentInfoList ?? []).map((c) => c.Content),
  }));
}

export function buildExtractPrompt(
  profile: UserProfile,
  evidence: EvidenceInput[],
  answers: Array<{ question: string; answer: string }> = [],
): string {
  const evidenceText = evidence
    .map(
      (e) =>
        `[${e.index}] ${e.title}
  赞${e.voteUpCount} | 权威等级${e.authorityLevel} | 链接 ${e.url}
  正文：${e.body}
  ${e.comments.length ? `评论：\n${e.comments.map((c) => `    · ${c}`).join('\n')}` : '评论：（无）'}`,
    )
    .join('\n\n');

  const env = profile.environment;
  const envText = [
    env.platform && `平台：${env.platform}`,
    env.runtime && `运行方式：${env.runtime}`,
    env.buildTool && `构建工具：${env.buildTool}`,
    env.hardware && `硬件：${env.hardware}`,
    env.versions.length && `版本：${env.versions.join(', ')}`,
    profile.tried.length && `已尝试：${profile.tried.join('; ')}`,
  ]
    .filter(Boolean)
    .join('\n  ');

  /**
   * 澄清环节的回答。
   *
   * 有些回答对不上 environment 的五个维度（例如「容器内日志没有 CUDA 输出」），
   * 但它们对判断解法是否适用极其有用。所以原样交给模型，让它自己用。
   */
  const answersText = answers.length
    ? `\n  【用户补充的条件】（用户在追问环节亲手答的，可靠性高于症状描述）\n${answers
        .map((a) => `    · ${a.question}：${a.answer}`)
        .join('\n')}`
    : '';

  return `你是技术排障解法抽取器。只输出 JSON，不要任何解释、前缀或 markdown 围栏。

输出结构：
{
  "solutions": [
    {
      "title": "解法的一句话概括",
      "steps": ["可执行步骤1", "步骤2"],
      "premise": {
        "versions": ["该解法成立所需的版本条件"],
        "platform": ["Windows/macOS/Linux，原文未限定则空数组"],
        "buildTool": "Maven/Gradle 等，未限定则 null",
        "prerequisites": ["其他前置条件，如需 GPU、需管理员权限"],
        "stated": true
      },
      "fromComment": false,
      "evidenceIndexes": [0, 2],
      "confidence": 0.8
    }
  ]
}

════════ 核心规则 ════════

【1. premise.stated —— 诚实性标记，最重要】
  true  = 原文**明确写出**了这个前提条件
  false = 你根据上下文**推断**出来的

  原文没说的前提，不要编造成 stated: true。
  如果某个解法原文完全没交代适用条件，就把 premise 各字段留空并设 stated: false。
  **宁可标"条件未知"，也不要编一个看似合理的前提。**

【2. fromComment —— 评论是一等证据】
  当某个解法的**关键依据**来自评论区时，设为 true。
  评论常常比正文更有价值，典型三种情况：
    · 更快的解法：正文绕了远路，评论给出直接命令
    · 时代修正：正文方案已过时，评论指出替代方案
    · 边界揭示：正文作者只写自己成功的路径，失败者的留言标出了适用边界
  不要因为评论字数少就忽略它。

【3. 保留矛盾，不要强行合并】
  如果不同证据给出互相冲突的方案，**分别输出为独立解法**，不要调和成一个折中答案。
  技术问题的本质是"在我的环境下哪个有效"，矛盾本身就是信息。

【4. 解法数量】
  输出 2-4 个解法。如果证据确实只支持 1 个，就只输出 1 个。
  不要为凑数把同一个方案拆成多条。

【5. evidenceIndexes】
  填写支撑该解法的证据编号（上面方括号里的数字）。必须真实对应，不要乱填。

════════ 用户环境 ════════
  症状：${profile.symptom}
  ${envText || '（用户未提供环境信息）'}${answersText}

════════ 候选证据 ════════
${evidenceText}`;
}
