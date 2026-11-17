'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { SolutionCardView } from '@/components/SolutionCardView';
import {
  clearHistory,
  deleteRecord,
  listForOwner,
  loadHistory,
  type HistoryRecord,
} from '@/lib/history';

interface Me {
  authenticated: boolean;
  oauthAvailable: boolean;
  expired?: boolean;
  user?: { uid: string; name: string; avatar: string | null };
}

/**
 * 历史记录页（一期：浏览器本机存储）
 *
 * ★ 数据不出浏览器，所以这一页没有任何写接口，也不需要登录才能看。
 *   登录的作用是**身份**：记录按 uid 归属，未来换服务端存储时数据结构不用改。
 *
 * ★ 打开历史是纯本地渲染，不重跑问诊、不消耗直答额度。
 */
export default function HistoryPage() {
  const [records, setRecords] = useState<HistoryRecord[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [oauthStatus, setOauthStatus] = useState<{ status: 'ok' | 'failed'; reason?: string } | null>(
    null,
  );

  useEffect(() => {
    setRecords(loadHistory());
    fetch('/api/me')
      .then((r) => r.json() as Promise<Me>)
      .then(setMe)
      .catch(() => setMe({ authenticated: false, oauthAvailable: false }))
      .finally(() => setLoaded(true));

    /**
     * 消费登录回调里的 ?oauth=ok|failed。
     * 此前 callback 会写这个参数但全仓没人读，等于登录失败对用户完全静默。
     *
     * ★ 成功不能只信 URL：`/history?oauth=ok` 谁都能手敲。
     *   真正的判据是 /api/me 是否拿到了登录态，见下面 banner 的推导。
     */
    const q = new URLSearchParams(window.location.search);
    const status = q.get('oauth');
    if (status === 'ok') setOauthStatus({ status: 'ok' });
    else if (status === 'failed') {
      setOauthStatus({ status: 'failed', reason: q.get('reason') ?? '未知原因' });
    }
    if (status) {
      // 清掉 URL 上的参数，避免刷新时重复提示（保留 Next 写入的 history.state）
      window.history.replaceState(window.history.state, '', window.location.pathname);
    }
  }, []);

  const uid = me?.authenticated ? (me.user?.uid ?? null) : null;
  const visible = showAll ? records : listForOwner(records, uid);

  /**
   * 登录结果横幅。
   * `?oauth=ok` 必须与「/api/me 真的返回了登录态」双重确认，
   * 否则任何人手敲 URL 都能伪造一条绿色的「登录成功」。
   */
  const banner = (() => {
    if (!oauthStatus) return null;
    if (oauthStatus.status === 'failed') {
      return { ok: false, text: `登录失败：${oauthStatus.reason}` };
    }
    if (!me) return null; // 登录态还没加载完，先不表态
    return me.authenticated
      ? { ok: true, text: '登录成功' }
      : { ok: false, text: '登录未完成：没有拿到有效登录态，请重新登录' };
  })();

  function remove(id: string) {
    if (!deleteRecord(id)) {
      // 写失败时不要做乐观更新：否则用户以为删掉了，刷新又回来
      window.alert('删除失败：当前浏览器存储不可用');
      return;
    }
    setRecords(loadHistory());
    if (openId === id) setOpenId(null);
  }

  function clearAll() {
    if (!window.confirm('清空本机全部问诊记录？此操作不可撤销。')) return;
    clearHistory();
    setRecords([]);
    setOpenId(null);
  }

  return (
    <main className="mx-auto max-w-3xl px-5 py-10">
      <header className="mb-6">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h1 className="text-2xl font-bold">问诊历史</h1>
          <Link href="/" className="text-sm text-slate-500 underline">
            ← 回到问诊
          </Link>
        </div>
        <p className="mt-1.5 text-sm text-slate-600">
          记录保存在<strong className="text-slate-900">这台设备的浏览器里</strong>
          ，不上传、不同步。换设备或清缓存会丢失。
        </p>
      </header>

      {banner && (
        <div
          className={`mb-4 rounded-lg border px-3 py-2 text-sm ${
            banner.ok
              ? 'border-green-300 bg-green-50 text-green-900'
              : 'border-amber-300 bg-amber-50 text-amber-900'
          }`}
        >
          {banner.text}
          <button
            type="button"
            onClick={() => setOauthStatus(null)}
            className="ml-3 text-xs underline opacity-70"
          >
            知道了
          </button>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
        {!loaded && <span className="text-slate-400">读取登录状态…</span>}
        {loaded && me?.authenticated && (
          <>
            <span className="text-slate-700">
              已登录：<strong>{me.user?.name}</strong>
            </span>
            <a href="/api/auth/logout" className="text-slate-500 underline">
              退出登录
            </a>
          </>
        )}
        {loaded && !me?.authenticated && (
          <>
            <span className="text-slate-500">
              {me?.oauthAvailable
                ? '未登录：当前显示本机匿名记录'
                : '未配置知乎 OAuth，当前显示本机匿名记录'}
            </span>
            {me?.oauthAvailable && (
              <a href="/api/auth/login" className="text-slate-900 underline">
                用知乎账号登录
              </a>
            )}
            {me?.expired && <span className="text-amber-700">登录已过期，重新登录即可</span>}
          </>
        )}
        {(!uid && records.some((r) => r.ownerUid)) && (
          <span className="text-xs text-slate-500">
            本机另有 {records.filter((r) => r.ownerUid).length} 条账号记录，登录后可见
          </span>
        )}
        {(records.length > visible.length || showAll) && (
          <label className="ml-auto flex items-center gap-2 text-xs text-slate-500">
            <input
              type="checkbox"
              checked={showAll}
              onChange={(e) => setShowAll(e.target.checked)}
              className="h-3.5 w-3.5 accent-slate-900"
            />
            显示本机全部记录
          </label>
        )}
      </div>

      {visible.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500">
          还没有记录。去问一个问题，结果会自动存在这里。
        </div>
      ) : (
        <>
          <ul className="space-y-3">
            {visible.map((r) => {
              const open = openId === r.id;
              return (
                <li key={r.id} className="rounded-xl border border-slate-200 bg-white">
                  <button
                    type="button"
                    onClick={() => setOpenId(open ? null : r.id)}
                    className="w-full px-4 py-3 text-left"
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="line-clamp-2 text-sm text-slate-800">{r.input}</p>
                      <span className="shrink-0 text-xs text-slate-400">
                        {new Date(r.createdAt).toLocaleString('zh-CN')}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {r.cards.length} 张解法卡 · {r.candidateCount} 条候选
                      {r.answers.length > 0 && ` · 补了 ${r.answers.length} 个条件`}
                      {r.ownerUid ? '' : ' · 匿名'}
                    </p>
                  </button>

                  {open && (
                    <div className="border-t border-slate-100 px-4 py-3">
                      {r.answers.length > 0 && (
                        <div className="mb-3 rounded-lg bg-slate-50 p-3">
                          <p className="mb-1 text-xs font-medium text-slate-600">你补充的条件</p>
                          <ul className="space-y-0.5 text-xs text-slate-600">
                            {r.answers.map((a, i) => (
                              <li key={i}>
                                {a.question}：<strong className="text-slate-800">{a.answer}</strong>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      <div className="space-y-3">
                        {r.cards.map((c) => (
                          <SolutionCardView key={c.id} card={c} />
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => remove(r.id)}
                        className="mt-3 text-xs text-slate-400 underline hover:text-slate-600"
                      >
                        删除这条记录
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          <button
            type="button"
            onClick={clearAll}
            className="mt-6 text-xs text-slate-400 underline hover:text-slate-600"
          >
            清空本机全部记录
          </button>
        </>
      )}
    </main>
  );
}
