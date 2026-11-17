/**
 * 带 Set-Cookie 的 302 重定向
 *
 * ★ 为什么不用 `Response.redirect()`（2026-11-17 实测）：
 *   `Response.redirect()` 返回的 Response，其 headers guard 是 `immutable`，
 *   再 `headers.append('Set-Cookie', …)` 会抛 `TypeError: immutable`。
 *   而登录、回调、退出登录三处都必须在重定向的同时写 cookie，
 *   用 `Response.redirect()` 就等于每次登录都 500。
 *
 *   实测命令：
 *     node -e "const r=Response.redirect('http://x/');
 *              r.headers.append('Set-Cookie','a=b')"  → THROWS: immutable
 *
 *   所以这里手工构造 Response，把 Location 与 Set-Cookie 一起放进 init。
 */

export function redirectWithCookies(
  location: string,
  cookies: string[] = [],
  status: 302 | 303 = 302,
): Response {
  const headers = new Headers({ Location: location });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status, headers });
}

/**
 * 生成 cookie 属性串。
 *
 * ★ Secure 只在 https 下加：本地 http 开发时加了 Secure，浏览器会直接忽略，
 *   表现为"登录成功但立刻又变成未登录"，很难排查。
 */
export function cookieOptions(origin: string): string {
  const secure = origin.startsWith('https://') ? '; Secure' : '';
  return `Path=/; HttpOnly; SameSite=Lax${secure}`;
}
