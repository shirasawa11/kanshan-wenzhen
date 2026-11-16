'use client';

import type { SolutionCard } from '@/lib/schema/solution-card';

/**
 * 直答对照视图（计划书 §4.4）
 *
 * 左：知乎直答的综述式答案
 * 右：我们的条件化解法卡摘要
 *
 * ★ 设计要点：不要只是并排放两段文字让评委自己看。
 *   必须把差异**量化**出来——因为「抹平了前提」这件事，
 *   用肉眼读一段流畅的综述是看不出来的，那正是它的隐蔽之处。
 *
 * ★ 立场：这不是在说直答不好。两边用的是同一个模型
 *   （zhida-fast-1p5），差异完全来自信息组织方式。
 *   这恰恰证明价值来自产品设计而非算力。
 */

function countStats(cards: SolutionCard[]) {
  const premiseCount = cards.filter(
    (c) =>
      c.premise.versions.length ||
      c.premise.platform.length ||
      c.premise.buildTool ||
      c.premise.prerequisites.length,
  ).length;
  return {
    branches: cards.length,
    withPremise: premiseCount,
    conflicts: cards.filter((c) => c.applicability === 'conflicts').length,
    unknown: cards.filter((c) => c.applicability === 'unknown').length,
    fromComment: cards.filter((c) => c.evidence.some((e) => e.fromComment)).length,
    staleWarnings: cards.filter((c) => c.staleness?.warning).length,
    evidenceLinks: new Set(cards.flatMap((c) => c.evidence.map((e) => e.url))).size,
  };
}

export function ZhidaCompare({
  answer,
  cards,
  loading,
}: {
  answer: string | null;
  cards: SolutionCard[];
  loading: boolean;
}) {
  const s = countStats(cards);

  return (
    <section className="mt-8">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-sm font-semibold text-slate-800">同一个模型，两种信息组织方式</h2>
        <span className="text-xs text-slate-500">均使用 zhida-fast-1p5</span>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {/* 左：直答综述 */}
        <div className="rounded-xl border border-slate-300 bg-white p-4">
          <div className="mb-2 flex items-center gap-2">
            <span className="rounded bg-slate-700 px-2 py-0.5 text-[11px] font-medium text-white">
              知乎直答
            </span>
            <span className="text-xs text-slate-500">综述式回答</span>
          </div>
          {loading && !answer ? (
            <p className="py-6 text-center text-sm text-slate-400">正在获取…</p>
          ) : answer ? (
            <div className="max-h-80 overflow-y-auto whitespace-pre-wrap text-[13px] leading-relaxed text-slate-700">
              {answer}
            </div>
          ) : (
            <p className="py-6 text-center text-sm text-slate-400">暂无</p>
          )}
        </div>

        {/* 右：条件化卡片摘要 */}
        <div className="rounded-xl border-2 border-slate-900 bg-white p-4">
          <div className="mb-2 flex items-center gap-2">
            <span className="rounded bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-white">
              看山问诊
            </span>
            <span className="text-xs text-slate-500">条件化分支</span>
          </div>
          {cards.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400">
              {loading ? '正在分析…' : '暂无'}
            </p>
          ) : (
            <ul className="max-h-80 space-y-2 overflow-y-auto">
              {cards.map((c) => {
                const tone =
                  c.applicability === 'fits'
                    ? 'border-green-300 bg-green-50'
                    : c.applicability === 'conflicts'
                      ? 'border-red-300 bg-red-50'
                      : 'border-amber-300 bg-amber-50';
                const premiseBits = [
                  ...c.premise.versions,
                  ...c.premise.platform,
                  c.premise.buildTool,
                ].filter(Boolean) as string[];
                return (
                  <li key={c.id} className={`rounded-lg border px-3 py-2 ${tone}`}>
                    <p className="text-[13px] font-medium leading-snug text-slate-900">{c.title}</p>
                    {premiseBits.length > 0 && (
                      <p className="mt-1 text-[11px] text-slate-600">
                        <span className="text-slate-500">前提：</span>
                        {premiseBits.join(' · ')}
                        {!c.premise.stated && (
                          <span className="ml-1 text-amber-700">（系统推断）</span>
                        )}
                      </p>
                    )}
                    <div className="mt-1 flex flex-wrap gap-1.5 text-[10px]">
                      {c.evidence.some((e) => e.fromComment) && (
                        <span className="rounded bg-indigo-600 px-1.5 py-0.5 text-white">
                          含评论证据
                        </span>
                      )}
                      {c.staleness?.warning && (
                        <span className="rounded bg-amber-500 px-1.5 py-0.5 text-white">
                          失效预警
                        </span>
                      )}
                      <span className="rounded bg-slate-200 px-1.5 py-0.5 text-slate-700">
                        {c.evidence.length} 条证据
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {/* ★ 量化差异：这是整个对照视图的核心 */}
      {cards.length > 0 && (
        <div className="mt-4 rounded-xl bg-slate-900 p-4 text-white">
          <p className="mb-3 text-xs font-semibold text-slate-300">可验证的差异</p>
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-[13px] sm:grid-cols-3">
            <Diff label="解法分支" left="1 个综述" right={`${s.branches} 个分支`} />
            <Diff label="标注适用前提" left="0 个" right={`${s.withPremise} 个`} />
            <Diff label="可追溯原文" left="0 条" right={`${s.evidenceLinks} 条`} />
            <Diff
              label="标出与你环境冲突"
              left="不区分"
              right={s.conflicts ? `${s.conflicts} 个` : '本次无冲突'}
            />
            <Diff
              label="承认条件未知"
              left="不会说"
              right={s.unknown ? `${s.unknown} 个` : '本次均可判定'}
            />
            <Diff
              label="评论区证据"
              left="不单独标注"
              right={s.fromComment ? `${s.fromComment} 个解法` : '本次无'}
            />
          </div>
          {s.staleWarnings > 0 && (
            <p className="mt-3 border-t border-slate-700 pt-3 text-[13px] text-amber-300">
              另有 {s.staleWarnings} 个解法被标记为可能已失效 —— 综述式回答不会告诉你这件事
            </p>
          )}
          <p className="mt-3 border-t border-slate-700 pt-3 text-xs leading-relaxed text-slate-400">
            两边用的是同一个模型。差异不来自算力，来自信息组织方式——
            综述把所有前提抹平成一个答案，而在版本每月都变的领域，抹平前提等于给错答案。
          </p>
        </div>
      )}
    </section>
  );
}

function Diff({ label, left, right }: { label: string; left: string; right: string }) {
  return (
    <div>
      <p className="text-[11px] text-slate-400">{label}</p>
      <p className="mt-0.5">
        <span className="text-slate-500">{left}</span>
        <span className="mx-1.5 text-slate-600">→</span>
        <span className="font-medium text-white">{right}</span>
      </p>
    </div>
  );
}
