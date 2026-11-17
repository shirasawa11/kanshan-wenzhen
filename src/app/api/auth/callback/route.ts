import { NextRequest } from 'next/server';
import { decideOAuthState, exchangeToken } from '@/lib/zhihu/oauth';
import { cookieOptions, redirectWithCookies } from '@/lib/http/redirect';

export const runtime = 'nodejs';

/**
 * OAuth 回调
 *
 * ⚠️ 实测协议偏差（oauth.md §已验证的协议偏差）：
 *   回调参数名为 authorization_code，不是标准的 code。
 *
 * ★ 安全：OAuth token 只写入 HttpOnly cookie，绝不回传到前端 JS 或 URL。
 *
 * ★ state 校验（2026-11-17 收紧）：
 *   - 有 cookie、有回传：必须一致，否则拒绝
 *   - 有 cookie、无回传：平台偏差，留痕放行
 *   - **无 cookie**：直接拒绝。此前这一格是放行的，等于裸回调 URL
 *     （`/api/auth/callback?authorization_code=攻击者的code`）会被接受，
 *     受害者浏览器被登录成攻击者账号（login CSRF）。
 *
 * ★ 不能用 `Response.redirect()`：其 headers 为 immutable，追加 Set-Cookie 会抛错
 *   （2026-11-17 实测 `THROWS: immutable`），那会让登录必然 500。
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const origin = url.origin;

  // 失败也回历史页：那里有登录入口与提示条，用户能立刻看到原因并重试
  const fail = (reason: string) =>
    redirectWithCookies(`${origin}/history?oauth=failed&reason=${encodeURIComponent(reason)}`, [
      `zh_oauth_state=; ${cookieOptions(origin)}; Max-Age=0`,
    ]);

  const code =
    url.searchParams.get('authorization_code') ?? url.searchParams.get('code') ?? null;

  if (!code) {
    return fail(url.searchParams.get('error') ?? '未返回授权码');
  }

  const returnedState = url.searchParams.get('state');
  const cookieState = req.cookies.get('zh_oauth_state')?.value;

  const verdict = decideOAuthState(cookieState, returnedState);
  if (!verdict.ok) return fail(verdict.reason);
  if (verdict.warned) {
    console.warn('[oauth] 回调未回传 state，已跳过 CSRF 校验（官方文档记录过该协议偏差）');
  }

  try {
    const { accessToken, expiresIn } = await exchangeToken(code, `${origin}/api/auth/callback`);
    const maxAge = Math.floor(Number(expiresIn) || 3600);
    return redirectWithCookies(`${origin}/history?oauth=ok`, [
      // token 可能含 URL 不安全字符，编码后再放进 cookie
      `zh_oauth_token=${encodeURIComponent(accessToken)}; ${cookieOptions(origin)}; Max-Age=${maxAge}`,
      // 一次性 state 用完即清，避免重放
      `zh_oauth_state=; ${cookieOptions(origin)}; Max-Age=0`,
    ]);
  } catch (e: any) {
    // 鉴权失败时不静默回退到 Access Secret 所属账号（oauth.md §安全要求）
    return fail(e?.message ?? '换取 token 失败');
  }
}
