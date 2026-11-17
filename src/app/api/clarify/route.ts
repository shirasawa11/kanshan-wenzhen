import { NextRequest } from 'next/server';
import { clarify, type ProgressEvent } from '@/lib/pipeline';
import { InferredProfileSchema } from '@/lib/schema/user-profile';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * 澄清接口（流式）
 *
 * 读题 + 检索，但**不出卡**，只把「缺哪些条件」交回前端。
 *
 * ★ 为什么检索也在这里跑：
 *   检索不依赖用户的回答。先跑完写进缓存，用户填完澄清面板后
 *   只需要等抽取那一次直答，而不是「检索 + 抽取」两段都等。
 *
 * ★ 为什么用 SSE 而不是 JSON：
 *   这一段要花 8-10 秒（解构 5s + 检索 4s）。让用户看到「正在拆解 / 已找到 N 条候选」，
 *   本身就是产品原则（计划书 §5.5 原则四），也避免进度条假装在动。
 */
export async function POST(req: NextRequest) {
  const body = (await req.json()) as { input?: string; inferred?: unknown };
  const input = body.input;
  if (!input?.trim()) {
    return new Response(JSON.stringify({ error: '请描述你遇到的问题' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const inferredParsed = InferredProfileSchema.safeParse(body.inferred);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: ProgressEvent | { type: 'clarify:done'; [k: string]: unknown }) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
      };
      try {
        const res = await clarify(input, {
          onProgress: send,
          inferred: inferredParsed.success ? inferredParsed.data : undefined,
        });
        send({
          type: 'clarify:done',
          items: res.items,
          candidateCount: res.candidateCount,
          queryCount: res.queries.length,
        });
      } catch (err: any) {
        send({ type: 'error', message: err?.message ?? '读取问题失败' });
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
