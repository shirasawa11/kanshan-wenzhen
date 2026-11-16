import type { CollectionItem, UserContentItem } from './zhihu/oauth';
import type { Domain } from './schema/user-profile';

/**
 * 从知乎收藏与创作推断技术画像（计划书 §5.4）
 *
 * ★ 为什么这样用 OAuth 数据：
 *   «展示我的收藏» 是把用户数据当展品；
 *   «自动预填环境画像» 是真的在解决问题 —— 用户不用手填版本和平台。
 *
 * ★ 必须抗噪：真实收藏夹里技术内容只占一部分。
 *   实测本人账号 30 条近期收藏中，数学建模占 7 条、生活类占 9 条，
 *   技术类仅 8 条。因此：
 *     - 只统计命中技术关键词的条目，其余直接忽略
 *     - 技术条目太少时返回低置信度，让 UI 明确告知「样本不足」
 *     - 绝不把推断结果当作用户已声明的事实（对应 premise.stated 的同一套诚实原则）
 */

export interface TechProfile {
  /** 识别到的技术栈关键词，按出现次数降序 */
  stacks: Array<{ name: string; hits: number }>;
  /** 推断的主要领域 */
  domain: Domain | null;
  /** 推断的平台，置信度低时为 null */
  platform: string | null;
  /** 熟练度线索 */
  level: 'beginner' | 'intermediate' | 'unknown';
  /** 参与推断的技术类条目数 */
  techItemCount: number;
  /** 总样本数 */
  totalItemCount: number;
  /** 0-1。样本不足时显著偏低 */
  confidence: number;
  /** 面向用户的一句话说明，UI 直接展示 */
  note: string;
}

/** 技术栈关键词表。key 为规范名，value 为匹配别名 */
const STACK_PATTERNS: Record<string, string[]> = {
  Python: ['python', 'pip', 'conda', 'numpy', 'pandas', 'pytorch'],
  'Node/前端': ['node', 'npm', 'react', 'vue', 'typescript', 'javascript', 'next.js'],
  Java: ['java', 'spring', 'maven', 'gradle', 'jvm'],
  Docker: ['docker', 'compose', '容器', 'k8s', 'kubernetes'],
  LangChain: ['langchain', 'langgraph', 'langchain4j'],
  'Agent/MCP': ['agent', 'mcp', 'function calling', '工具调用', 'claude code', 'codex'],
  大模型部署: ['vllm', 'ollama', '部署大模型', '本地部署', '推理框架', 'llama'],
  CUDA_GPU: ['cuda', 'gpu', '显存', 'nvidia', '显卡'],
  微调训练: ['微调', 'lora', 'qlora', 'finetune', '训练'],
  VSCode: ['vscode', 'cursor', 'copilot'],
  Git: ['git', 'github', '版本控制'],
};

/** 领域判定依据 */
const DOMAIN_HINTS: Record<Exclude<Domain, 'other'>, string[]> = {
  'agent-arch': ['Agent/MCP', 'LangChain'],
  llm: ['大模型部署', '微调训练', 'CUDA_GPU'],
  'software-ops': ['Docker', 'VSCode', 'Git'],
};

const PLATFORM_PATTERNS: Record<string, string[]> = {
  Windows: ['windows', 'win10', 'win11', 'wsl'],
  macOS: ['macos', 'mac mini', 'macbook', 'm1', 'm2', 'm4'],
  Linux: ['ubuntu', 'centos', 'linux', 'debian'],
};

/** 新手线索：收藏大量入门/教程类内容 */
const BEGINNER_HINTS = ['入门', '新手', '保姆级', '手把手', '零基础', '教程', '如何学习', '怎么准备'];

function textOf(item: CollectionItem | UserContentItem): string {
  return `${item.Title} ${item.Summary ?? ''}`.toLowerCase();
}

export function inferTechProfile(
  collections: CollectionItem[],
  contents: UserContentItem[] = [],
): TechProfile {
  const all = [...collections, ...contents];
  const total = all.length;

  if (total === 0) {
    return {
      stacks: [],
      domain: null,
      platform: null,
      level: 'unknown',
      techItemCount: 0,
      totalItemCount: 0,
      confidence: 0,
      note: '未读取到收藏或创作数据，无法推断画像',
    };
  }

  // 统计技术栈命中
  const stackHits = new Map<string, number>();
  const techItems = new Set<number>();

  all.forEach((item, idx) => {
    const t = textOf(item);
    for (const [name, aliases] of Object.entries(STACK_PATTERNS)) {
      if (aliases.some((a) => t.includes(a))) {
        stackHits.set(name, (stackHits.get(name) ?? 0) + 1);
        techItems.add(idx);
      }
    }
  });

  const stacks = [...stackHits.entries()]
    .map(([name, hits]) => ({ name, hits }))
    .sort((a, b) => b.hits - a.hits || a.name.localeCompare(b.name));

  const techCount = techItems.size;

  /**
   * 领域判定：按命中数加权。
   *
   * ★ 权重不等：Agent/LangChain 这类强指向性关键词权重更高，
   *   而 Git / VSCode 几乎所有开发者都会收藏，指向性弱。
   *
   *   实测踩坑：本人账号收藏中 Agent/MCP 命中 6 次、Git 4 次、VSCode 4 次，
   *   等权计算会得出 software-ops（4+4=8 > 6），但用户真实关注点明显是 Agent。
   *   通用工具类关键词必须降权。
   */
  const DOMAIN_WEIGHT: Record<string, number> = {
    'Agent/MCP': 1.0,
    LangChain: 1.0,
    大模型部署: 1.0,
    微调训练: 1.0,
    CUDA_GPU: 0.8,
    Docker: 0.5,
    // 通用开发工具，几乎人人收藏，指向性最弱
    VSCode: 0.25,
    Git: 0.25,
  };

  let domain: Domain | null = null;
  let best = 0;
  for (const [d, keys] of Object.entries(DOMAIN_HINTS)) {
    const n = keys.reduce(
      (s, k) => s + (stackHits.get(k) ?? 0) * (DOMAIN_WEIGHT[k] ?? 0.5),
      0,
    );
    if (n > best) {
      best = n;
      domain = d as Domain;
    }
  }

  // 平台判定：需至少 2 条命中才采用，避免单条噪音
  let platform: string | null = null;
  let platMax = 0;
  for (const [p, aliases] of Object.entries(PLATFORM_PATTERNS)) {
    const n = all.filter((i) => aliases.some((a) => textOf(i).includes(a))).length;
    if (n >= 2 && n > platMax) {
      platMax = n;
      platform = p;
    }
  }

  // 熟练度：入门类内容占技术条目一半以上判为新手
  const beginnerCount = all.filter(
    (i) => BEGINNER_HINTS.some((h) => textOf(i).includes(h)),
  ).length;
  const level: TechProfile['level'] =
    techCount === 0
      ? 'unknown'
      : beginnerCount >= Math.max(2, techCount * 0.5)
        ? 'beginner'
        : 'intermediate';

  /**
   * 置信度：技术条目的绝对数量与占比共同决定。
   * 刻意保守 —— 这是推断而非用户声明，宁可低估。
   */
  const ratio = techCount / total;
  let confidence = Math.min(1, (techCount / 8) * 0.6 + ratio * 0.4);
  if (techCount < 3) confidence = Math.min(confidence, 0.25);

  const note =
    techCount === 0
      ? `样本 ${total} 条中未识别到技术类内容，不做画像推断`
      : techCount < 3
        ? `仅从 ${total} 条中识别到 ${techCount} 条技术内容，样本不足，仅供参考`
        : `基于 ${total} 条数据中的 ${techCount} 条技术内容推断，${
            stacks.length ? `主要涉及 ${stacks.slice(0, 3).map((s) => s.name).join('、')}` : ''
          }`;

  return {
    stacks,
    domain,
    platform,
    level,
    techItemCount: techCount,
    totalItemCount: total,
    confidence: Number(confidence.toFixed(2)),
    note,
  };
}

/**
 * 把画像转成可预填到输入框的提示文本。
 *
 * ★ 注意措辞：必须让用户看出这是「我们猜的」而非「已确认的」，
 *   并且可以修改。与 premise.stated 是同一套诚实原则。
 */
export function toPrefillHint(p: TechProfile): string | null {
  if (p.confidence < 0.3 || !p.stacks.length) return null;
  const bits: string[] = [];
  if (p.stacks.length) bits.push(`技术栈可能涉及 ${p.stacks.slice(0, 3).map((s) => s.name).join('、')}`);
  if (p.platform) bits.push(`平台可能是 ${p.platform}`);
  return bits.join('；');
}
