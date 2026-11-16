import { NextRequest } from 'next/server';
import { authorizeUrl, oauthConfigured } from '@/lib/zhihu/oauth';

export const runtime = 'nodejs';

/**
 * 发起知乎 OAuth 授权
 *
 * ⚠️ 协议待确认（oauth.md §协议待确认项）：
 *   授权回调实测不返 state，因此无法做标准 CSRF 校验。
 *   我们仍下发 state cookie 并在回调中尽力校验，
 *   但平台确认支持 state 之前，这不能作为生产级安全保证。
 */
export async function GET(req: NextRequest) {
  if (!oauthConfigured()) {
    return Response.json(
      {
        error: 'OAuth 未配置',
        hint: '在黑客松项目后台领取 App ID 与 OAuth App Key，配置回调地址后设置 ZHIHU_OAUTH_APP_ID 与 ZHIHU_OAUTH_APP_KEY',
        notes: [
          '知乎账号需绑定手机号并完成实名认证，否则无法通过 OAuth 校验',
          'redirect_uri 必须与后台登记地址完全一致（含协议、域名、路径、参数）',
        ],
      },
      { status: 503 },
    );
  }

  const origin = new URL(req.url).origin;
  const redirectUri = `${origin}/api/auth/callback`;
  const state = crypto.randomUUID();

  const res = Response.redirect(authorizeUrl(redirectUri), 302);
  // state 仅作尽力而为的关联校验，HttpOnly 防止前端读取
  res.headers.append(
    'Set-Cookie',
    `zh_oauth_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`,
  );
  return res;
}
