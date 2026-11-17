import { NextRequest } from 'next/server';

export const runtime = 'nodejs';

/**
 * 退出登录：只清 cookie。
 *
 * ★ 不动本机历史记录：记录属于这台浏览器，退出登录不等于删除数据。
 *   要删数据用历史页的「清空」。
 */
export async function GET(req: NextRequest) {
  const res = Response.redirect(`${new URL(req.url).origin}/history`, 302);
  res.headers.append('Set-Cookie', 'zh_oauth_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  return res;
}
