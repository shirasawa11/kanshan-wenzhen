import { NextRequest } from 'next/server';
import { oauthConfigured } from '@/lib/zhihu/oauth';
import { fetchZhihuUser } from '@/lib/zhihu/identity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** cookie 里存的是 encodeURIComponent 过的 token，这里做一次安全解码 */
function decodeToken(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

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
 */
export async function GET(req: NextRequest) {
  const raw = req.cookies.get('zh_oauth_token')?.value;
  const available = oauthConfigured();
  const noStore = { 'Cache-Control': 'no-store' };

  if (!raw) {
    return Response.json({ authenticated: false, oauthAvailable: available }, { headers: noStore });
  }

  try {
    const user = await fetchZhihuUser(decodeToken(raw));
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
