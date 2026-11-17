import { NextRequest } from 'next/server';
import { oauthConfigured } from '@/lib/zhihu/oauth';
import { fetchZhihuUser } from '@/lib/zhihu/identity';

export const runtime = 'nodejs';

/**
 * 当前登录态
 *
 * ★ 不缓存：身份是个人数据，且 token 过期后必须立刻反映出来。
 *
 * ★ 失败不抛 500：未登录 / token 过期都是**正常状态**，
 *   前端据此显示"登录"按钮即可，不该当成服务故障。
 */
export async function GET(req: NextRequest) {
  const token = req.cookies.get('zh_oauth_token')?.value;
  const available = oauthConfigured();

  if (!token) {
    return Response.json({ authenticated: false, oauthAvailable: available });
  }

  try {
    const user = await fetchZhihuUser(token);
    return Response.json({ authenticated: true, oauthAvailable: available, user });
  } catch (e: any) {
    return Response.json({
      authenticated: false,
      oauthAvailable: available,
      expired: true,
      error: e?.message ?? '读取登录状态失败',
    });
  }
}
