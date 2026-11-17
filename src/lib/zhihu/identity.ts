/**
 * 知乎授权用户身份
 *
 * 文档：`hackathon-user-profile-api.md`
 *   GET https://openapi.zhihu.com/user
 *   Authorization: Bearer <OAuth access_token>
 *   （不需要 Access Secret，也不需要 X-Request-Timestamp）
 *
 * ★ 最重要的一条：`uid` 是 int64，**可能超过 JavaScript 安全整数范围**。
 *   官方明确要求「不能先解析成普通 Number 再转字符串」，否则精度丢失，
 *   两个不同的用户可能被当成同一个人——而本功能正是用它来区分"谁的历史"。
 *
 *   所以这里先拿原始文本，用正则提取 uid 字符串，全程不经过 Number。
 */

const USER_URL = 'https://openapi.zhihu.com/user';

export interface ZhihuUser {
  /** int64 的十进制字符串，无损 */
  uid: string;
  hashId: string | null;
  name: string;
  avatar: string | null;
}

/**
 * 从原始 JSON 文本里无损提取 uid。
 *
 * 不能写成 `JSON.parse(raw).uid`：超过 2^53 的整数会被四舍五入，
 * 例如 969570047710216200 可能变成 969570047710216192。
 */
export function extractUid(raw: string): string | null {
  const m = raw.match(/"uid"\s*:\s*"?(\d+)"?/);
  return m ? m[1] : null;
}

/** 读字符串字段，字段名在文档里不完全统一，做多候选兜底 */
function pick(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

export async function fetchZhihuUser(accessToken: string): Promise<ZhihuUser> {
  const res = await fetch(USER_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  const raw = await res.text();

  if (!res.ok) {
    throw new Error(
      `获取知乎用户信息失败（HTTP ${res.status}）：${raw.replace(/\s+/g, ' ').slice(0, 120)}`,
    );
  }

  const uid = extractUid(raw);
  if (!uid) throw new Error('知乎用户信息里没有 uid，可能是 token 已失效');

  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    /* 解析失败不影响 uid 与默认昵称 */
  }

  return {
    uid,
    hashId: pick(data, ['hash_id', 'hashId', 'url_token', 'urlToken']),
    name: pick(data, ['name', 'fullname', 'nickname']) ?? '知乎用户',
    avatar: pick(data, ['avatar_url', 'avatarUrl', 'avatar']),
  };
}
