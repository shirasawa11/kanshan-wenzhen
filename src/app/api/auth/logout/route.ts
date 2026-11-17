import { NextRequest } from 'next/server';
import { cookieOptions, redirectWithCookies } from '@/lib/http/redirect';

export const runtime = 'nodejs';

/**
 * 退出登录：只清 cookie。
 *
 * ★ 不动本机历史记录：记录属于这台浏览器，退出登录不等于删除数据。
 *   要删数据用历史页的「清空」。
 *
 * ★ 不能用 `Response.redirect()`：headers 是 immutable，追加 Set-Cookie 会抛错。
 */
export async function GET(req: NextRequest) {
  const origin = new URL(req.url).origin;
  return redirectWithCookies(`${origin}/history`, [
    `zh_oauth_token=; ${cookieOptions(origin)}; Max-Age=0`,
  ]);
}
