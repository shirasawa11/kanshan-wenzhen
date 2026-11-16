import { NextRequest } from 'next/server';
import { exchangeToken } from '@/lib/zhihu/oauth';

export const runtime = 'nodejs';

/**
 * OAuth 回调
 *
 * ⚠️ 实测协议偏差（oauth.md §已验证的协议偏差）：
 *   回调参数名为 authorization_code，不是标准的 code。
 *   为兼容可能的协议修订，两者都接受，以 authorization_code 为主路径。
 *
 * ★ 安全：OAuth token 只写入 HttpOnly cookie，绝不回传到前端 JS 或 URL。
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const code =
    url.searchParams.get('authorization_code') ?? url.searchParams.get('code') ?? null;

  if (!code) {
    const err = url.searchParams.get('error') ?? '未返回授权码';
    return Response.redirect(`${url.origin}/?oauth=failed&reason=${encodeURIComponent(err)}`, 302);
  }

  try {
    const { accessToken, expiresIn } = await exchangeToken(code, `${url.origin}/api/auth/callback`);
    const res = Response.redirect(`${url.origin}/?oauth=ok`, 302);
    res.headers.append(
      'Set-Cookie',
      `zh_oauth_token=${accessToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${expiresIn}`,
    );
    return res;
  } catch (e: any) {
    // 鉴权失败时不静默回退到 Access Secret 所属账号（oauth.md §安全要求）
    return Response.redirect(
      `${url.origin}/?oauth=failed&reason=${encodeURIComponent(e?.message ?? '换取 token 失败')}`,
      302,
    );
  }
}
