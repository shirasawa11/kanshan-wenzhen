import { NextRequest } from 'next/server';
import { fetchRecentCollections, fetchUserContents, oauthConfigured } from '@/lib/zhihu/oauth';
import { inferTechProfile, toPrefillHint } from '@/lib/profile-infer';
import { cached } from '@/lib/cache';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * 读取知乎收藏与创作，推断技术画像
 *
 * ★ 两种模式（user-api.md §身份模型）：
 *   有 OAuth cookie → 代表该授权用户
 *   无 OAuth cookie → 读 Access Secret 所属账号本人数据
 *
 *   这让功能在 app_id 下发之前就完全可用，不是空壳。
 *
 * ★ 最小权限：只读 collections 与 contents，不读关注列表，
 *   不持久化任何条目内容，只返回聚合后的画像。
 */
export async function GET(req: NextRequest) {
  const oauthToken = req.cookies.get('zh_oauth_token')?.value;
  const mode = oauthToken ? 'oauth' : 'self';

  try {
    const profile = await cached(`profile:${mode}`, oauthToken ?? 'self', async () => {
      const collections = await fetchRecentCollections(30, oauthToken);
      // 创作内容可能为空（纯阅读型用户），失败也不应中断画像
      let contents: Awaited<ReturnType<typeof fetchUserContents>> = [];
      try {
        contents = await fetchUserContents(20, oauthToken);
      } catch {
        /* 降级：仅用收藏推断 */
      }
      return inferTechProfile(collections, contents);
    });

    return Response.json({
      mode,
      oauthAvailable: oauthConfigured(),
      profile,
      prefillHint: toPrefillHint(profile),
    });
  } catch (e: any) {
    return Response.json(
      {
        mode,
        oauthAvailable: oauthConfigured(),
        error: e?.message ?? '读取用户数据失败',
      },
      { status: 500 },
    );
  }
}
