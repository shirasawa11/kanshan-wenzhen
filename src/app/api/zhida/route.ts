import { NextRequest } from 'next/server';
import { zhida } from '@/lib/zhihu/client';

export const runtime = 'nodejs';
export const maxDuration = 120;

/**
 * 直答对照基线
 *
 * 用原始问题直接问知乎直答，拿到它的「综述式答案」，
 * 与我们的条件化解法卡并排展示，当场自证差异（计划书 §4.4）。
 *
 * ★ 关键：本接口必须走缓存，且会被 precompute 录制进 L3。
 *   否则 Demo 现场每演示一次就多一次直答调用，
 *   叠加主管线的 2 次，极易触发 429（实测约每窗口 3 次）。
 */
export async function POST(req: NextRequest) {
  const { input } = (await req.json()) as { input?: string };
  if (!input?.trim()) {
    return Response.json({ error: '请描述你遇到的问题' }, { status: 400 });
  }

  try {
    // 不加任何额外约束，要的就是直答最自然的回答形态
    const answer = await zhida(input, { model: 'zhida-fast-1p5' });
    return Response.json({ answer });
  } catch (err: any) {
    return Response.json({ error: err?.message ?? '直答调用失败' }, { status: 500 });
  }
}
