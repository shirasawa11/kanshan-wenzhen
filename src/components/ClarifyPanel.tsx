'use client';

import type { ClarifyItem } from '@/lib/clarify';

/**
 * 澄清面板（技术背景的动态版）
 *
 * ★ 它只在「读完题」之后出现，因为题目不同、要问的东西就不同：
 *   问 Docker 显卡透传 → 会问系统、Container Toolkit、驱动版本
 *   问 LangChain4j 版本冲突 → 会问升级前后版本号、构建工具、依赖声明方式
 *   固定的「平台/运行时/工具链」chips 只覆盖第一类，所以被这个面板取代。
 *
 * ★ 问题来自模型（missingCritical），选项来自本地规则（clarify.ts）。
 *   问题动态、选项固定，是这个场景里成本与稳定性的最优切分。
 *
 * ★ 每条都能答「不确定」，这不是偷懒而是产品原则：
 *   蒙一个假答案会把 applicability 从诚实的 unknown 变成错误的 fits。
 */

export function ClarifyPanel({
  items,
  answers,
  onChange,
  onConfirm,
  onSkip,
  busy,
}: {
  items: ClarifyItem[];
  answers: string[];
  onChange: (index: number, value: string) => void;
  onConfirm: () => void;
  onSkip: () => void;
  busy: boolean;
}) {
  if (items.length === 0) return null;

  const filled = answers.filter((a) => a.trim()).length;

  return (
    <div className="mt-4 rounded-xl border-2 border-slate-900 bg-white p-4">
      <div className="mb-1 flex flex-wrap items-baseline gap-2">
        <p className="text-sm font-semibold text-slate-900">读完你的问题，还需要确认这几件事</p>
        <span className="text-[11px] text-slate-400">答了判定更准，不答也能看结果</span>
      </div>
      <p className="mb-3 text-xs text-slate-500">
        这些条件会决定哪些方案对你成立。不知道的直接选「不确定」，我们不会替你猜。
      </p>

      <div className="space-y-3">
        {items.map((item, i) => (
          <div key={i}>
            <p className="mb-1 text-xs text-slate-700">{item.question}</p>
            <div className="flex flex-wrap items-center gap-1.5">
              {(item.options ?? []).map((opt) => {
                const active = answers[i] === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChange(i, active ? '' : opt)}
                    className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                      active
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {opt}
                  </button>
                );
              })}
              <input
                value={answers[i] ?? ''}
                onChange={(e) => onChange(i, e.target.value)}
                placeholder={item.options ? '或自己填' : '填一下'}
                className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs outline-none focus:border-slate-500"
              />
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
        >
          {filled > 0 ? `带着这 ${filled} 个条件开始检索` : '开始检索'}
        </button>
        <button
          type="button"
          onClick={onSkip}
          disabled={busy}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 disabled:opacity-40"
        >
          跳过，直接看结果
        </button>
        {busy && <span className="text-xs text-slate-500">正在检索并合成解法卡…</span>}
      </div>
    </div>
  );
}
