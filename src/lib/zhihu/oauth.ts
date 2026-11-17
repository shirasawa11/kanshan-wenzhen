/**
 * 知乎 OAuth 与用户数据
 *
 * ★ 凭据来源（官方技术指南 §2.2）：
 *   App ID 与 OAuth App Key 在**黑客松项目后台直接领取**并配置回调地址，
 *   不需要发邮件申请。
 *
 * ★ 官方列出的两个 OAuth 失败原因（赛事 FAQ）：
 *   1. 知乎账号必须有手机号且完成实名认证，否则无法通过 OAuth 校验
 *   2. /authorize 的 redirect_uri 必须与后台登记地址**完全一致**，
 *      包括协议（http/https）、域名、路径与参数
 *
 * ★ 身份模型（user-api.md §身份模型）：
 *   不传 X-OAuth-Token  → 返回 Access Secret 所属账号自己的数据
 *   传 X-OAuth-Token    → 返回该 OAuth 用户授权范围内的数据
 *
 *   两者共用同一组接口。这个设计让我们在拿到 App ID 之前，
 *   就能用本人账号跑通整条画像推断链路。
 *
 * ★ 安全要求（oauth.md §安全要求）：
 *   - app_key 与 OAuth token 只在服务端出现，绝不进浏览器、URL 或日志
 *   - 鉴权失败时停止访问，**不静默回退到 Access Secret 所属账号**
 */

const API_BASE = 'https://developer.zhihu.com';
const OAUTH_BASE = 'https://openapi.zhihu.com';

function secret(): string {
  const s = process.env.ZHIHU_ACCESS_SECRET;
  if (!s) throw new Error('ZHIHU_ACCESS_SECRET 未设置');
  return s;
}

/** OAuth 配置是否完整。缺失时产品降级为「仅本人账号」模式 */
export function oauthConfigured(): boolean {
  return !!(process.env.ZHIHU_OAUTH_APP_ID && process.env.ZHIHU_OAUTH_APP_KEY);
}

/**
 * 构造授权地址。
 *
 * ★ redirect_uri 必须与黑客松后台登记的地址**完全一致**（官方 FAQ）。
 *   为避免「本地开发用 localhost、线上用正式域名」导致的不一致，
 *   支持用 ZHIHU_OAUTH_REDIRECT_URI 显式固定，优先级高于运行时推导。
 *
 * ★ state 必须真的发给授权端点（2026-11-17 测试 agent 指出）：
 *   上一版把 state 写进了 cookie 却没放进 URL，平台自然无 state 可回传，
 *   于是回调永远走「平台未回传 state」的放行分支——等于没有任何 CSRF 防护，
 *   却让人以为做了校验。现在 state 同时下发到 URL 与 cookie。
 */
export function authorizeUrl(fallbackRedirectUri: string, state?: string): string {
  const appId = process.env.ZHIHU_OAUTH_APP_ID;
  if (!appId) throw new Error('ZHIHU_OAUTH_APP_ID 未配置');
  const u = new URL(`${OAUTH_BASE}/authorize`);
  u.searchParams.set('app_id', appId);
  u.searchParams.set('redirect_uri', resolveRedirectUri(fallbackRedirectUri));
  u.searchParams.set('response_type', 'code');
  if (state) u.searchParams.set('state', state);
  return u.toString();
}

/**
 * state 判定（纯函数，便于测试）。
 *
 *   cookie 不存在      → 拒绝（没发起过授权，不能接这个 code）
 *   回传了且不一致     → 拒绝
 *   回传了且一致       → 通过
 *   未回传（平台偏差） → 放行并警告（官方文档记录过该偏差）
 */
export function decideOAuthState(
  cookieState: string | undefined,
  returnedState: string | null,
): { ok: true; warned: boolean } | { ok: false; reason: string } {
  if (!cookieState) {
    return { ok: false, reason: '登录会话已过期或不存在，请从「用知乎账号登录」重新发起' };
  }
  if (returnedState && returnedState !== cookieState) {
    return { ok: false, reason: 'state 校验失败：回调与发起授权的会话不一致，请重新登录' };
  }
  return { ok: true, warned: !returnedState };
}

/**
 * 解析最终使用的 redirect_uri，并在不一致时给出明确告警。
 *
 * 官方 FAQ 明确指出：redirect_uri 与登记地址不一致是 OAuth 失败的主因之一。
 * 这里把问题显性化，避免在回调阶段才拿到难以定位的报错。
 */
export function resolveRedirectUri(runtimeUri: string): string {
  const configured = process.env.ZHIHU_OAUTH_REDIRECT_URI?.trim();
  if (!configured) return runtimeUri;
  if (configured !== runtimeUri) {
    // 不抛错——以配置值为准才能匹配后台登记地址，但必须让开发者看见差异
    console.warn(
      `[oauth] redirect_uri 不一致，已采用配置值。\n` +
        `  配置值（须与黑客松后台登记一致）: ${configured}\n` +
        `  运行时推导值: ${runtimeUri}`,
    );
  }
  return configured;
}

/**
 * 用授权码换 access token。
 *
 * ⚠️ 实测协议偏差（oauth.md §已验证的协议偏差）：
 *   回调参数名是 authorization_code，而 token 接口的表单字段仍叫 code。
 *   响应中 code: 20000 表示成功，不要当错误处理——优先检查 access_token 是否存在。
 */
export async function exchangeToken(
  code: string,
  fallbackRedirectUri: string,
): Promise<{ accessToken: string; expiresIn: number }> {
  const appId = process.env.ZHIHU_OAUTH_APP_ID;
  const appKey = process.env.ZHIHU_OAUTH_APP_KEY;
  if (!appId || !appKey) throw new Error('OAuth 应用凭据未配置');

  // 必须与 /authorize 阶段使用的完全相同，否则换取必然失败
  const redirectUri = resolveRedirectUri(fallbackRedirectUri);

  const body = new URLSearchParams({
    app_id: appId,
    app_key: appKey,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
    code,
  });

  const res = await fetch(`${OAUTH_BASE}/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    message?: string;
  };
  if (!data.access_token) {
    // 官方 FAQ 的两个主因，直接写进错误提示，省去排查时间
    throw new Error(
      `换取 token 失败：${data.message ?? JSON.stringify(data).slice(0, 120)}\n` +
        `常见原因：① 知乎账号未绑定手机号或未实名认证；` +
        `② redirect_uri 与后台登记地址不完全一致（当前使用 ${redirectUri}）`,
    );
  }
  return { accessToken: data.access_token, expiresIn: data.expires_in ?? 3600 };
}

// ============================================================
// 用户数据
// ============================================================
export interface UserContentItem {
  ContentType: string;
  Url: string;
  CreatedAt: number;
  LikeCount: number;
  Title: string;
  Summary: string;
}

export interface CollectionItem {
  ContentType: string;
  Url: string;
  CreatedAt: number;
  FavTime: number;
  LikeCount: number;
  Title: string;
  Summary: string;
  Favlists?: Array<{ UrlToken: number; Title: string; Url: string }>;
  Author?: { Name: string; UrlToken: string; Headline: string };
}

async function userApi<T>(
  path: string,
  params: Record<string, string>,
  oauthToken?: string,
): Promise<T> {
  const url = new URL(`${API_BASE}/api/v1/user/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${secret()}`,
    'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
    'Content-Type': 'application/json',
  };
  // 仅在代表其他授权用户时传入
  if (oauthToken) headers['X-OAuth-Token'] = oauthToken;

  const res = await fetch(url, { headers });
  const data = (await res.json()) as { Code: number; Message: string; Data?: T };

  if (data.Code !== 0) {
    const hints: Record<number, string> = {
      20001: '鉴权失败（Access Secret 无效或 OAuth token 已过期）',
      30001: '频率限制',
      30002: '配额限制',
    };
    // 鉴权失败必须抛出，不静默回退到本人账号
    throw new Error(`user/${path} 失败 Code=${data.Code} ${hints[data.Code] ?? data.Message}`);
  }
  return data.Data as T;
}

/** 近期收藏。无 Offset 无 Paging，只代表最近一批，不等于完整历史 */
export async function fetchRecentCollections(
  limit = 30,
  oauthToken?: string,
): Promise<CollectionItem[]> {
  const d = await userApi<{ Items: CollectionItem[] }>(
    'collections',
    { Limit: String(Math.min(limit, 50)) },
    oauthToken,
  );
  return d.Items ?? [];
}

/** 用户创作内容。可能为空（新用户或纯阅读型用户），调用方必须处理 */
export async function fetchUserContents(
  limit = 20,
  oauthToken?: string,
): Promise<UserContentItem[]> {
  const d = await userApi<{ Items: UserContentItem[] }>(
    'contents',
    { ContentType: 'all', Limit: String(Math.min(limit, 50)), SortField: 'ts', SortOrder: 'desc' },
    oauthToken,
  );
  return d.Items ?? [];
}
