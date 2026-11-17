/**
 * 错误分类与用户可读提示
 *
 * ★ 为什么单独抽一层（不是随手写几个 if）：
 *
 *   官方《提交前检查》第 7 条要求
 *   「接口失败、额度耗尽和空数据有真实的错误或降级提示」。
 *   这是合规项，并且计入「完成度」25% 的权重（PLAN §2.4.1 / §2.4.2）。
 *
 *   把「技术错误串」翻译成「用户能据此行动的说法」，是这个文件唯一的职责。
 *   不要在 UI 里直接展示 `HTTP 429` 或 `Code=30002` —— 用户不知道该做什么。
 *
 * ★ 设计约束：纯函数、无副作用、不依赖 React。
 *   这样它可以被单测（OPTIMIZATION O16），也可以在服务端复用。
 */

/** 问题类型。与 UI 的提示文案解耦，UI 不该自己判断错误串 */
export type ErrorKind =
  | 'quota' // 额度耗尽 —— 官方点名要求单独提示
  | 'rate' // 频率限制
  | 'auth' // 凭证缺失或失效
  | 'network' // 网络不可达
  | 'structure' // 结构校验失败（直答输出不符合约定）
  | 'server' // 服务端其它错误
  | 'unknown';

export interface ClassifiedError {
  kind: ErrorKind;
  /** 一句话说清"发生了什么" */
  title: string;
  /** 补充一句机制说明，让用户理解为什么会这样 */
  detail: string;
  /** 下一步能做什么。空表示没有可行动项 */
  action?: string;
  /** 是否值得让用户点「重试」——额度类问题重试没有意义 */
  retryable: boolean;
}

interface Rule {
  test: RegExp;
  build: () => ClassifiedError;
}

/**
 * 规则顺序有讲究：
 *   额度（30002）必须排在限流（30001）之前判断，
 *   因为"配额用完"和"太快了"对用户是完全不同的两件事——
 *   前者要等明天，后者等十秒就行。
 */
const RULES: Rule[] = [
  {
    test: /30002|配额限制|额度(已)?(用)?(完|尽)|quota/i,
    build: () => ({
      kind: 'quota',
      title: '今天的知乎接口额度用完了',
      detail: '知乎开放平台按自然日计算额度，次日会重置，不是永久失效。',
      action: '可以明天再来；现在也可以先点「填入示例」，用已预置的问题查看完整效果。',
      retryable: false,
    }),
  },
  {
    test: /429|30001|限流|频繁|频率限制|rate.?limit|too many/i,
    build: () => ({
      kind: 'rate',
      title: '请求太频繁，被平台暂时限制了',
      detail: '知乎直答大约每窗口只允许 3 次调用，这不是故障，等一会儿就会恢复。',
      action: '等 10 秒左右点「重试」。如果反复出现，说明同时有别的程序在调这个账号。',
      retryable: true,
    }),
  },
  {
    test: /20001|Access.?Secret|鉴权失败|未设置|未配置|invalid.?token/i,
    build: () => ({
      kind: 'auth',
      title: '知乎接口凭证不可用',
      detail: 'Access Secret 缺失、已失效，或不是本项目配置的那个。',
      action: '在项目根目录建 .env.local 填入 ZHIHU_ACCESS_SECRET，然后重启开发服务器。',
      retryable: false,
    }),
  },
  {
    test: /fetch failed|network|ECONN|ENOTFOUND|ETIMEDOUT|连接失败|Failed to fetch|socket/i,
    build: () => ({
      kind: 'network',
      title: '连不上服务',
      detail: '浏览器到本服务的请求没有成功，或本服务到知乎的请求超时。',
      action: '检查开发服务器是否还在运行，以及网络代理是否正常。',
      retryable: true,
    }),
  },
  /**
   * 平台网关返回网页而不是数据（2026-11-17 真实事故）
   *
   * ★ 必须排在 structure 之前：错误串里含「JSON」二字，
   *   否则会被判成「模型没按约定格式返回」，把网关故障说成模型的问题。
   */
  {
    test: /返回了网页而不是 JSON|text\/html|<!doctype|<html/i,
    build: () => ({
      kind: 'server',
      title: '知乎接口返回了一张网页，不是数据',
      detail: '这是平台网关（多为临时拦截或过载），不是你的环境问题，也不是配置错误。',
      action: '点「重试」，或等一两分钟再试；系统已自动重试过，仍失败说明网关此时不稳定。',
      retryable: true,
    }),
  },
  {
    test: /结构校验|JSON|Unexpected token|非 JSON|parse/i,
    build: () => ({
      kind: 'structure',
      title: '模型这次没有按约定格式返回',
      detail: '直答返回的内容没能解析成结构化解法。这通常是偶发的。',
      action: '直接重试一次，多数情况下会恢复。',
      retryable: true,
    }),
  },
];

const FALLBACK: ClassifiedError = {
  kind: 'server',
  title: '服务出了点问题',
  detail: '系统在生成解法卡的过程中遇到未预期的错误。',
  action: '可以先重试一次；如果持续失败，请把下面的原始信息记下来。',
  retryable: true,
};

/**
 * 把任意错误输入归类成面向用户的提示。
 *
 * @param input Error / string / 未知对象。传什么都不该抛。
 */
export function classifyError(input: unknown): ClassifiedError {
  const raw =
    input instanceof Error
      ? input.message
      : typeof input === 'string'
        ? input
        : (() => {
            try {
              return JSON.stringify(input);
            } catch {
              return String(input);
            }
          })();

  if (!raw) return { ...FALLBACK };

  for (const rule of RULES) {
    if (rule.test.test(raw)) return rule.build();
  }
  return { ...FALLBACK };
}

/**
 * 检索到候选、但一张卡都没产出时的提示。
 *
 * ★ 必须和"网络错误"区分开：用户看到"0 张卡"时最容易的判断是"产品坏了"，
 *   而真实原因往往是「检索到了，但没有足够相关的证据」。
 *   官方第 7 条里的「空数据」正是指这种情况。
 */
export function emptyResultNotice(candidateCount: number): ClassifiedError {
  if (candidateCount === 0) {
    return {
      kind: 'unknown',
      title: '一条相关内容都没检索到',
      detail:
        '系统按 6–8 个角度检索了知乎站内与全网，但这个描述没有命中任何结果。',
      action:
        '把报错原文贴全（异常类名、包路径、版本号），或换成更具体的现象描述再试。',
      retryable: true,
    };
  }
  return {
    kind: 'unknown',
    title: '检索到了内容，但没有能立得住的解法',
    detail: `共检索到 ${candidateCount} 条候选，重排后没有足够相关的证据能支撑一张带前提条件的解法卡。`,
    action:
      '这不是故障。补充版本号、平台、构建工具等信息后，适用性判定会更准，也更容易捞出那条小众但精准的帖子。',
    retryable: true,
  };
}

/** 用户主动中断 */
export const CANCELLED_NOTICE: ClassifiedError = {
  kind: 'unknown',
  title: '已取消本次问诊',
  detail: '请求已中断，不会继续消耗接口额度。',
  action: '需要时重新点「开始问诊」即可。',
  retryable: true,
};
