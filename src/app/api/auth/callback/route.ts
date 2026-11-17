import { NextRequest } from 'next/server';
import { exchangeToken } from '@/lib/zhihu/oauth';

export const runtime = 'nodejs';

const clearStateCookie = 'zh_oauth_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0';

/**
 * OAuth 回调
 *
 * ⚠️ 实测协议偏差（oauth.md §已验证的协议偏差）：
 *   回调参数名为 authorization_code，不是标准的 code。
 *   为兼容可能的协议修订，两者都接受，以 authorization_code 为主路径。
 *
 * ★ 安全：OAuth token 只写入 HttpOnly cookie，绝不回传到前端 JS 或 URL。
 *
 * ★ state 校验（2026-11-17 补）：
 *   授权发起时下发了 `zh_oauth_state` cookie，但此前回调**从不校验**，等于白下发。
 *   现在：平台若回传 state 就必须与 cookie 一致；若平台不回传（官方文档标注过这一偏差），
 *   打日志放行而不是直接拒绝——否则登录会整体不可用，这不叫安全，叫坏掉。
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const fail = (reason: string, clearState = true) => {
    const res = Response.redirect(
      `${url.origin}/?oauth=failed&reason=${encodeURIComponent(reason)}`,
      302,
    );
    if (clearState) res.headers.append('Set-Cookie', clearStateCookie);
    return res;
  };

  const code =
    url.searchParams.get('authorization_code') ?? url.searchParams.get('code') ?? null;

  if (!code) {
    const err = url.searchParams.get('error') ?? '未返回授权码';
    return fail(err);
  }

  const returnedState = url.searchParams.get('state');
  const cookieState = req.cookies.get('zh_oauth_state')?.value;

  if (returnedState && cookieState && returnedState !== cookieState) {
    return fail('state 校验失败：回调与发起授权的会话不一致，请重新登录');
  }
  if (cookieState && !returnedState) {
    // 平台不回传 state 时的降级路径：不是静默忽略，而是留痕
    console.warn('[oauth] 回调未回传 state，已跳过 CSRF 校验（官方文档记录过该协议偏差）');
  }

  try {
    const { accessToken, expiresIn } = await exchangeToken(code, `${url.origin}/api/auth/callback`);
    const res = Response.redirect(`${url.origin}/?oauth=ok`, 302);
    res.headers.append(
      'Set-Cookie',
      `zh_oauth_token=${accessToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${expiresIn}`,
    );
    // 一次性 state 用完即清，避免重放
    res.headers.append('Set-Cookie', clearStateCookie);
    return res;
  } catch (e: any) {
    // 鉴权失败时不静默回退到 Access Secret 所属账号（oauth.md §安全要求）
    return fail(e?.message ?? '换取 token 失败');
  }
}
