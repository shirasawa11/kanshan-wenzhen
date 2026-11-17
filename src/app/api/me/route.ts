import { NextRequest } from 'next/server';
import { oauthConfigured } from '@/lib/zhihu/oauth';
import { fetchZhihuUser } from '@/lib/zhihu/identity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * 当前登录态
 *
 * ★ 不缓存：身份是个人数据，且 token 过期后必须立刻反映出来。
 *   （`dynamic = 'force-dynamic'` 显式声明，不依赖"读了 cookie 就自动动态"的默认行为）
 *
 * ★ 失败不抛 500：未登录 / token 过期都是**正常状态**，
 *   前端据此显示"登录"按钮即可，不该当成服务故障。
 *
 * ★ token 只在服务端使用，绝不回传前端。
 *
 * ★ 不做二次 decode：`NextRequest.cookies` 读取时已经 decode 过一次
 *   （Next 15 的 RequestCookies），这里再 decode 会把 token 里字面的 `%XX` 解坏。
 */
export async function GET(req: NextRequest) {
  const token = req.cookies.get('zh_oauth_token')?.value;
  const available = oauthConfigured();
  const noStore = { 'Cache-Control': 'no-store' };

  if (!token) {
    return Response.json({ authenticated: false, oauthAvailable: available }, { headers: noStore });
  }

  try {
    const user = await fetchZhihuUser(token);
    return Response.json(
      { authenticated: true, oauthAvailable: available, user },
      { headers: noStore },
    );
  } catch (e: any) {
    /**
     * 区分「token 过期」与「网络/接口故障」。
     * 把网络故障说成"登录已过期"，会让用户白白重新登录一次。
     */
    const message: string = e?.message ?? '读取登录状态失败';
    const expired = /HTTP 40[13]|401|403|uid/.test(message) && !/HTTP 5\d\d|ECONN|timeout|abort/i.test(message);
    return Response.json(
      {
        authenticated: false,
        oauthAvailable: available,
        expired,
        error: message,
      },
      { headers: noStore },
    );
  }
}
