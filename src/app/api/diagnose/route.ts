import { NextRequest } from 'next/server';
import { diagnose, type ProgressEvent } from '@/lib/pipeline';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * 问诊主接口（流式）
 *
 * 用 SSE 推送管线进度与解法卡。
 *
 * ★ 为什么必须流式（计划书 §5.5 原则四）：
 *   单次问诊 2 次直答调用 + 7s 节流，端到端可能 15-20s。
 *   让用户看到系统在做什么，本身就是产品价值的可视化。
 */
export async function POST(req: NextRequest) {
  const { input, inferred } = (await req.json()) as {
    input?: string;
    inferred?: { platform?: string | null; domain?: string | null };
  };
  if (!input?.trim()) {
    return new Response(JSON.stringify({ error: '请描述你遇到的问题' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: ProgressEvent | { type: 'done'; [k: string]: unknown }) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
      };
      try {
        const res = await diagnose(input, {
          onProgress: send,
          inferred: inferred as any,
        });
        send({ type: 'done', cardCount: res.cards.length, candidateCount: res.candidateCount });
      } catch (err: any) {
        send({ type: 'error', message: err?.message ?? '未知错误' });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
