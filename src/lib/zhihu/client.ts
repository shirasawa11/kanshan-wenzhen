import pLimit from 'p-limit';
import { cached } from '../cache';

/**
 * 知乎开放平台客户端
 *
 * ★ 两套独立的限流策略（计划书 §3.6 实测结论）：
 *
 *   检索接口 zhihu_search / global_search
 *     实测连续 9 次未触发 30001 → 可并发 3
 *
 *   直答接口 /v1/chat/completions
 *     实测约每窗口 3 次，第 4 次即 429，10s 间隔仍触发
 *     → 必须串行（并发 1）+ 强制间隔 + 指数退避
 *
 * 这个差异很重要：多角度并行检索是产品核心，不能因为直答的限流而被拖慢。
 */

const API_BASE = 'https://developer.zhihu.com';
const ZHIDA_URL = `${API_BASE}/v1/chat/completions`;

function secret(): string {
  const s = process.env.ZHIHU_ACCESS_SECRET;
  if (!s) throw new Error('ZHIHU_ACCESS_SECRET 未设置。运行 npm run check-env 检查环境。');
  return s;
}

function headers(): Record<string, string> {
  return {
    Authorization: `Bearer ${secret()}`,
    'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
    'Content-Type': 'application/json',
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ============================================================
// 类型
// ============================================================
export interface ZhihuItem {
  Title: string;
  ContentType: string;
  ContentID: string;
  ContentText: string;
  Url: string;
  CommentCount: number;
  VoteUpCount: number;
  AuthorName: string;
  AuthorAvatar: string;
  AuthorBadge: string;
  AuthorBadgeText: string;
  EditTime: number;
  /** 非必返。实测返回率 88%（15/17），必须做降级 */
  CommentInfoList?: Array<{ Content: string }>;
  /** 官方权威分级 "1"-"4"，与赞数独立 */
  AuthorityLevel: string;
  RankingScore?: number;
}

export interface SearchResponse {
  Code: number;
  Message: string;
  Data?: { HasMore: boolean; SearchHashId?: string; Items: ZhihuItem[]; EmptyReason?: string };
}

export type ZhidaModel = 'zhida-fast-1p5' | 'zhida-thinking-1p5' | 'zhida-agent';

// ============================================================
// 检索：可并发 3
// ============================================================
const searchLimit = pLimit(3);

async function rawSearch(endpoint: string, params: Record<string, string>): Promise<ZhihuItem[]> {
  const url = new URL(`${API_BASE}/api/v1/content/${endpoint}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const res = await fetch(url, { headers: headers() });
  const data = (await res.json()) as SearchResponse;

  if (data.Code !== 0) {
    const hints: Record<number, string> = {
      20001: 'Access Secret 无效或已过期',
      30001: '触发频率限制，请降低并发或检查缓存',
      10001: '参数错误',
    };
    throw new Error(`${endpoint} 失败 Code=${data.Code} ${data.Message} ${hints[data.Code] ?? ''}`);
  }
  return data.Data?.Items ?? [];
}

/** 知乎站内检索。Count 最大 10 且不支持翻页 */
export async function searchZhihu(query: string, count = 10): Promise<ZhihuItem[]> {
  return cached('zhihu_search', { query, count }, () =>
    searchLimit(() => rawSearch('zhihu_search', { Query: query, Count: String(Math.min(count, 10)) })),
  );
}

/**
 * 全网检索。
 * @param filter 高级语法，如 `publish_time>=1778494631`
 *               注意 host=="zhihu.com" 不支持，站内请用 searchZhihu
 */
export async function searchGlobal(query: string, count = 10, filter?: string): Promise<ZhihuItem[]> {
  const params: Record<string, string> = { Query: query, Count: String(Math.min(count, 20)) };
  if (filter) params.Filter = filter;
  return cached('global_search', { query, count, filter }, () =>
    searchLimit(() => rawSearch('global_search', params)),
  );
}

/**
 * 多角度并行检索（管线阶段二核心）
 *
 * ★ 这是绕开「Count≤10 且不可翻页」的唯一途径，
 *   也是对「考验用户搜索能力」这一痛点的正面解决。
 *
 * 按 ContentID 去重；同一内容在多个 query 下命中时保留命中次数，
 * 可作为后续重排的辅助信号。
 */
export interface MultiAngleSearchOptions {
  includeGlobal?: boolean;
  countEach?: number;
  /**
   * 某条 query 在重试后仍然失败时的回调。
   *
   * ★ 为什么需要它（2026-11-17 实测）：旧实现用 `Promise.allSettled` 之后
   *   `if (r.status !== 'fulfilled') continue`，失败被彻底吞掉。
   *   预计算重建时 16 条查询里有 2 条被限流，候选数从 120 掉到 111，
   *   界面上看起来只是"网上内容少"，实际是检索挂了。**这比报错危险**。
   */
  onQueryFailure?: (info: { query: string; endpoint: 'zhihu' | 'global'; error: Error }) => void;
}

export async function multiAngleSearch(
  queries: string[],
  opts: MultiAngleSearchOptions = {},
): Promise<Array<ZhihuItem & { hitCount: number; hitQueries: string[] }>> {
  const { includeGlobal = true, countEach = 10, onQueryFailure } = opts;

  const tasks = queries.flatMap((q) => {
    const endpoints: Array<{ endpoint: 'zhihu' | 'global'; run: () => Promise<ZhihuItem[]> }> = [
      { endpoint: 'zhihu', run: () => searchZhihu(q, countEach) },
    ];
    if (includeGlobal) endpoints.push({ endpoint: 'global', run: () => searchGlobal(q, countEach) });
    return endpoints.map((e) => ({ ...e, q }));
  });

  type Ok = { q: string; endpoint: 'zhihu' | 'global'; items: ZhihuItem[] };
  const settled = await Promise.allSettled(tasks.map((t) => t.run().then((items) => ({ ...t, items }))));

  const ok: Ok[] = [];
  const failed: typeof tasks = [];
  // 用数组而不是 `let firstError = null`：赋值发生在 forEach 回调里，
  // TS 的控制流分析看不到，会把变量窄化成 null，`firstError?.message` 直接报 never
  const errors: Error[] = [];

  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') ok.push(r.value as Ok);
    else {
      failed.push(tasks[i]);
      errors.push(r.reason instanceof Error ? r.reason : new Error(String(r.reason)));
    }
  });

  /**
   * 失败重试一次。
   *
   * 单次 503 / 30001 在实测里并不罕见（并发 3 打满时会偶发）。
   * 重试的代价是几百毫秒，收益是候选集完整——而候选完整性直接决定解法的覆盖面。
   */
  if (failed.length) {
    await new Promise((r) => setTimeout(r, 800));
    const retried = await Promise.allSettled(
      failed.map((t) => t.run().then((items) => ({ ...t, items }))),
    );
    retried.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        ok.push(r.value as Ok);
      } else {
        const t = failed[i];
        const err = r.reason instanceof Error ? r.reason : new Error(String(r.reason));
        // 上报失败不能反过来炸掉检索：回调里出问题只记日志，保留已拿到的部分结果
        try {
          onQueryFailure?.({ query: t.q, endpoint: t.endpoint, error: err });
        } catch (cbErr) {
          console.error('[search] onQueryFailure 回调抛错，已忽略:', cbErr);
        }
      }
    });
  }

  /**
   * 全部失败 = 检索本身挂了，不是"网上没有内容"。
   * 必须抛错，让上层显示真实原因；否则会走到"没有解法"的空结果文案，
   * 把一次故障说成"这个问题确实没人写过"。
   *
   * ★ 错误串里必须带**第一条底层错误**（2026-11-17 测试 agent 指出）：
   *   原本文案是「…多为网络或频率限制」，把真实原因吞了，
   *   于是缺 Secret（auth）、20001（鉴权）、30001（限流）都会被
   *   classifyError 统一判成"请求太频繁"，让用户白等。
   *   现在底层信息透传，分类器能各自命中。
   */
  if (!ok.length) {
    throw new Error(
      `检索全部失败（${tasks.length} 条请求，重试后仍失败）：${errors[0]?.message ?? '未知原因'}`,
    );
  }

  const merged = new Map<string, ZhihuItem & { hitCount: number; hitQueries: string[] }>();

  for (const r of ok) {
    for (const item of r.items) {
      const key = item.ContentID || item.Url;
      const exist = merged.get(key);
      if (exist) {
        exist.hitCount += 1;
        if (!exist.hitQueries.includes(r.q)) exist.hitQueries.push(r.q);
      } else {
        merged.set(key, { ...item, hitCount: 1, hitQueries: [r.q] });
      }
    }
  }

  /**
   * ★ 确定性排序：必须保证相同输入产出相同顺序。
   *
   * 原因：候选顺序会进入后续的抽取 prompt，而 prompt 是直答的缓存 key。
   * Promise.allSettled 的 settle 顺序受网络时序影响，若不排序，
   * 同一个 case 两次运行会生成不同的 prompt → 缓存 miss → 穿透到网络。
   *
   * 实测踩坑（§5.6）：case-007 离线校验曾因此产生 1 次网络调用，
   * 在 Demo 现场就意味着 429 风险。
   */
  for (const v of merged.values()) v.hitQueries.sort();
  return [...merged.values()].sort((a, b) => {
    const ka = a.ContentID || a.Url;
    const kb = b.ContentID || b.Url;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

// ============================================================
// 直答：必须串行 + 节流 + 退避
// ============================================================
const zhidaLimit = pLimit(1);

/** 实测 10s 间隔第 4 次仍 429，取 7s 并配合退避。测试可用 ZHIDA_MIN_GAP_MS 覆盖 */
const DEFAULT_MIN_GAP_MS = 7000;
const minGap = () => Number(process.env.ZHIDA_MIN_GAP_MS ?? DEFAULT_MIN_GAP_MS);
let lastCallAt = 0;

export interface ZhidaOptions {
  model?: ZhidaModel;
  retries?: number;
  /** 跳过缓存，强制实际调用 */
  noCache?: boolean;
}

/** 网关页 / 网络抖动的短退避：1.5s → 2.7s → 4.9s（测试可用 ZHIDA_SHORT_BACKOFF_MS 覆盖） */
const shortBackoff = (attempt: number) =>
  Number(process.env.ZHIDA_SHORT_BACKOFF_MS ?? 1500) * Math.pow(1.8, attempt);

async function rawZhida(prompt: string, model: ZhidaModel, retries: number): Promise<string> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    // 强制最小间隔
    const gap = minGap();
    const since = Date.now() - lastCallAt;
    if (since < gap) await sleep(gap - since);
    lastCallAt = Date.now();

    let res: Response;
    let text: string;
    try {
      res = await fetch(ZHIDA_URL, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], stream: false }),
        // 超时兜底：直答是串行（pLimit(1)），一个挂死的请求会把后面所有调用堵住
        signal: AbortSignal.timeout(90_000),
      });
      text = await res.text();
    } catch (e: any) {
      /**
       * 网络层失败（超时、连接重置、DNS）也要重试。
       *
       * ★ 2026-11-17 测试 agent 指出：网关故障常伴随连接重置，
       *   而旧代码对 `fetch` 抛错完全不重试，直接冒泡；
       *   由于直答并发是 1，一次挂死会阻塞后续所有调用。
       */
      if (attempt < retries) {
        await sleep(shortBackoff(attempt));
        continue;
      }
      throw new Error(`直答请求失败（网络层，已重试 ${retries} 次）：${e?.message ?? String(e)}`);
    }

    const contentType = res.headers.get('content-type') ?? '';

    /**
     * 429 优先判断，且**不看响应体形态**。
     *
     * 限流可能以 JSON 或网关页两种形态返回，退避档位应当由状态码决定，
     * 否则同一个 429 会因 body 不同而走 7s 或 1.5s 两套节奏。
     */
    if (res.status === 429) {
      if (attempt >= retries) throw new Error('直答限流，重试耗尽（实测约每窗口 3 次）');
      await sleep(minGap() * Math.pow(1.6, attempt));
      continue;
    }

    /**
     * 5xx 也优先重试，同样不看 body。
     * 服务端 502/503 时而返回 JSON 错误体、时而返回网关 HTML，两者都是瞬时可恢复。
     */
    if (res.status >= 500) {
      if (attempt < retries) {
        await sleep(shortBackoff(attempt));
        continue;
      }
      const head = text.replace(/\s+/g, ' ').slice(0, 120);
      throw new Error(
        `直答服务端错误（HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''}` +
          `${contentType ? `，content-type: ${contentType.split(';')[0]}` : ''}，已重试 ${retries} 次）：${head}`,
      );
    }

    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      /* 非 JSON：下面统一处理，区分网关页与真正的接口错误 */
    }

    /**
     * 非 JSON 响应 —— 实测多为平台网关（`server: BLB`）临时返回的 HTML 拦截页。
     *
     * ★ 2026-11-17 真实事故：用户带着澄清回答跑问诊，直答返回一张 HTML，
     *   界面只显示「直答返回非 JSON: <!doctype html>…」——既没有状态码，
     *   也没有重试（旧代码只对 429 重试），用户完全无法判断发生了什么。
     *   随后用同样的 30.8 KB prompt 直连复现，拿到的是 200 + 正常 JSON，
     *   说明**接口本身没问题，是偶发的网关页**。
     *
     * 处理：把状态码与 content-type 带进错误；`200 + 网页` 与 `403 + 网页`
     * 都当成偶发拦截图重试，401/400/404 这类不重试。
     */
    if (!data) {
      const transient = res.ok || res.status === 403;
      if (transient && attempt < retries) {
        await sleep(shortBackoff(attempt));
        continue;
      }
      const head = text.replace(/\s+/g, ' ').slice(0, 120);
      throw new Error(
        `直答返回了网页而不是 JSON（HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''}` +
          `${contentType ? `，content-type: ${contentType.split(';')[0]}` : ''}）：${head}`,
      );
    }


    if (!res.ok || data.error) {
      throw new Error(`直答失败 HTTP ${res.status}: ${data.error?.message ?? text.slice(0, 200)}`);
    }
    return data.choices?.[0]?.message?.content ?? '';
  }
  throw new Error('直答调用未能完成');
}

/**
 * 调用直答。
 *
 * 默认 zhida-fast-1p5：实测耗时仅为 thinking 的 1/3 而抽取质量相当。
 * ⚠️ zhida-agent 对指令类 prompt 会安全拒答，不可用于结构化抽取。
 */
export async function zhida(prompt: string, opts: ZhidaOptions = {}): Promise<string> {
  const { model = 'zhida-fast-1p5', retries = 3, noCache = false } = opts;
  const run = () => zhidaLimit(() => rawZhida(prompt, model, retries));
  if (noCache) return run();
  return cached('zhida', { prompt, model }, run);
}

/**
 * 调用直答并解析 JSON。
 *
 * 实测直答有时会用 markdown 围栏包裹 JSON，需剥离。
 * 解析失败时重试一次并在 prompt 中强调格式要求。
 */
export async function zhidaJson<T = unknown>(prompt: string, opts: ZhidaOptions = {}): Promise<T> {
  const parse = (s: string): T => {
    let t = s.trim();
    const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fence) t = fence[1].trim();
    else {
      const a = t.indexOf('{');
      const b = t.lastIndexOf('}');
      if (a >= 0 && b > a) t = t.slice(a, b + 1);
    }
    return JSON.parse(t) as T;
  };

  const first = await zhida(prompt, opts);
  try {
    return parse(first);
  } catch {
    const retryPrompt = `${prompt}\n\n⚠️ 上次输出不是合法 JSON。请严格只输出 JSON 对象，不要任何解释、前缀或 markdown 围栏。`;
    const second = await zhida(retryPrompt, { ...opts, noCache: true });
    return parse(second);
  }
}
