'use client';

import type { ClassifiedError } from '@/lib/errors';

/**
 * 状态提示面板
 *
 * ★ 存在的理由：官方《提交前检查》第 7 条要求
 *   「接口失败、额度耗尽和空数据有真实的错误或降级提示」。
 *
 *   区分三种视觉语气，因为它们对用户的含义不同：
 *     · error   —— 出了故障，需要排查（凭证/网络/服务端）
 *     · warning —— 没坏，但有条件限制（额度用完、被限流、条件未知）
 *     · info    —— 中性说明（已取消）
 *
 *   额度耗尽必须用 warning 而不是 error：
 *   它不是故障，是平台的自然日额度机制，涂成红色会让用户以为产品坏了。
 */

const TONE = {
  error: 'border-red-300 bg-red-50 text-red-900',
  warning: 'border-amber-300 bg-amber-50 text-amber-950',
  info: 'border-slate-300 bg-slate-50 text-slate-800',
} as const;

const ICON = {
  error: '✕',
  warning: '!',
  info: 'i',
} as const;

const ICON_BG = {
  error: 'bg-red-600',
  warning: 'bg-amber-500',
  info: 'bg-slate-500',
} as const;

function toneOf(kind: ClassifiedError['kind']): keyof typeof TONE {
  if (kind === 'quota' || kind === 'rate' || kind === 'structure') return 'warning';
  if (kind === 'auth' || kind === 'network' || kind === 'server') return 'error';
  return 'warning';
}

export function StateNotice({
  notice,
  rawMessage,
  onRetry,
  onDismiss,
}: {
  notice: ClassifiedError;
  /** 原始错误串，折叠展示，供排查用 */
  rawMessage?: string | null;
  onRetry?: () => void;
  onDismiss?: () => void;
}) {
  const tone = toneOf(notice.kind);

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`mt-6 rounded-xl border-2 p-4 ${TONE[tone]}`}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white ${ICON_BG[tone]}`}
        >
          {ICON[tone]}
        </span>

        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-snug">{notice.title}</p>
          <p className="mt-1 text-sm leading-relaxed opacity-90">{notice.detail}</p>
          {notice.action && (
            <p className="mt-2 border-t border-black/10 pt-2 text-sm leading-relaxed opacity-90">
              {notice.action}
            </p>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-3">
            {notice.retryable && onRetry && (
              <button
                onClick={onRetry}
                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
              >
                重试
              </button>
            )}
            {onDismiss && (
              <button
                onClick={onDismiss}
                className="text-xs underline decoration-black/30 underline-offset-2 opacity-70 hover:opacity-100"
              >
                知道了
              </button>
            )}
            {rawMessage && (
              <details className="text-xs opacity-70">
                <summary className="cursor-pointer select-none">技术细节</summary>
                <code className="mt-1 block whitespace-pre-wrap break-all rounded bg-white/60 p-2 text-[11px] leading-relaxed">
                  {rawMessage.slice(0, 600)}
                </code>
              </details>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
