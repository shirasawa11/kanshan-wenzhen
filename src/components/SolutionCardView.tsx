'use client';

import type { SolutionCard } from '@/lib/schema/solution-card';

/**
 * 解法卡视图
 *
 * ★ 三个必须在视觉上做出区分的设计点（计划书 §4.2）：
 *   1. applicability 三态 —— conflicts 也要展示，并说明原因
 *   2. premise.stated   —— 「原文声明」与「系统推断」必须可分辨
 *   3. fromComment      —— 评论证据要显著标识，这是路演记忆点
 */

const STYLE = {
  fits: { box: 'bg-green-50 border-green-300', label: '对你适用', badge: 'bg-green-600' },
  conflicts: { box: 'bg-red-50 border-red-300', label: '与你的环境冲突', badge: 'bg-red-600' },
  unknown: { box: 'bg-amber-50 border-amber-300', label: '条件未知', badge: 'bg-amber-600' },
} as const;

export function SolutionCardView({ card }: { card: SolutionCard }) {
  const s = STYLE[card.applicability];
  const commentEvidence = card.evidence.filter((e) => e.fromComment);

  return (
    <div className={`rounded-xl border-2 p-5 ${s.box}`}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <h3 className="text-base font-semibold leading-snug">{card.title}</h3>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium text-white ${s.badge}`}>
          {s.label}
        </span>
      </div>

      {card.conflictReason && (
        <p className="mb-3 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-800">
          {card.conflictReason}
        </p>
      )}

      {card.staleness?.warning && (
        <p className="mb-3 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-900">
          ⚠ {card.staleness.warning}
        </p>
      )}

      {/* ★ 前提条件区：产品内核所在 */}
      <div className="mb-3 rounded-lg bg-white/70 p-3">
        <div className="mb-2 flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-700">前提条件</span>
          {card.premise.stated ? (
            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] text-slate-700">
              原文已声明
            </span>
          ) : (
            <span className="rounded bg-amber-200 px-1.5 py-0.5 text-[10px] text-amber-900">
              系统推断，未经原文确认
            </span>
          )}
        </div>
        <dl className="space-y-1 text-xs text-slate-700">
          {card.premise.versions.length > 0 && (
            <Row k="版本" v={card.premise.versions.join('、')} />
          )}
          {card.premise.platform.length > 0 && (
            <Row k="平台" v={card.premise.platform.join('、')} />
          )}
          {card.premise.buildTool && <Row k="构建工具" v={card.premise.buildTool} />}
          {card.premise.prerequisites.length > 0 && (
            <Row k="前置要求" v={card.premise.prerequisites.join('、')} />
          )}
          {!card.premise.versions.length &&
            !card.premise.platform.length &&
            !card.premise.buildTool &&
            !card.premise.prerequisites.length && (
              <p className="text-slate-500">原文未交代适用条件</p>
            )}
        </dl>
      </div>

      {card.steps.length > 0 && (
        <ol className="mb-3 list-decimal space-y-1 pl-5 text-sm text-slate-800">
          {card.steps.map((st, i) => (
            <li key={i}>{st}</li>
          ))}
        </ol>
      )}

      {/* ★ 证据链：评论来源要显著 */}
      <details className="text-xs">
        <summary className="cursor-pointer text-slate-600">
          证据 {card.evidence.length} 条
          {commentEvidence.length > 0 && (
            <span className="ml-1 font-medium text-indigo-700">
              · 其中 {commentEvidence.length} 条来自评论区
            </span>
          )}
        </summary>
        <ul className="mt-2 space-y-2">
          {card.evidence.map((e, i) => (
            <li key={i} className="rounded-lg bg-white/80 p-2.5">
              <div className="mb-1 flex flex-wrap items-center gap-1.5">
                {e.fromComment && (
                  <span className="rounded bg-indigo-600 px-1.5 py-0.5 text-[10px] font-medium text-white">
                    评论
                  </span>
                )}
                <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px]">
                  权威 {e.authorityLevel}
                </span>
                <span className="text-[10px] text-slate-500">赞 {e.voteUpCount}</span>
              </div>
              <a
                href={e.url}
                target="_blank"
                rel="noreferrer"
                className="text-slate-800 underline decoration-slate-300 hover:decoration-slate-600"
              >
                {e.title}
              </a>
              <p className="mt-1 line-clamp-3 text-slate-600">{e.quote}</p>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex gap-2">
      <dt className="shrink-0 text-slate-500">{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}
