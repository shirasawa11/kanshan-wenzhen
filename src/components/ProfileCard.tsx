'use client';

import { useEffect, useState } from 'react';

/**
 * 技术画像卡片（计划书 §5.4）
 *
 * ★ 产品立场：这不是「展示我的收藏」，而是「替你把环境条件填好」。
 *   所以展示的是聚合后的技术栈与平台，而非收藏列表本身。
 *
 * ★ 诚实原则：措辞必须让用户看出这是推断而非确认，
 *   并明确告知它只用于补全「你没说的字段」。
 */

export interface TechProfileData {
  stacks: Array<{ name: string; hits: number }>;
  domain: string | null;
  platform: string | null;
  level: 'beginner' | 'intermediate' | 'unknown';
  techItemCount: number;
  totalItemCount: number;
  confidence: number;
  note: string;
}

export interface ProfileResponse {
  mode: 'oauth' | 'self';
  oauthAvailable: boolean;
  profile?: TechProfileData;
  prefillHint?: string | null;
  error?: string;
}

const DOMAIN_LABEL: Record<string, string> = {
  'software-ops': '软件操作',
  llm: '大语言模型',
  'agent-arch': 'Agent 架构',
  other: '其他',
};

export function ProfileCard({
  onProfileLoaded,
}: {
  onProfileLoaded?: (p: { platform: string | null; domain: string | null }) => void;
}) {
  const [data, setData] = useState<ProfileResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch('/api/profile');
      const d: ProfileResponse = await res.json();
      setData(d);
      setOpen(true);
      if (d.profile && d.profile.confidence >= 0.3) {
        onProfileLoaded?.({ platform: d.profile.platform, domain: d.profile.domain });
      }
    } catch (e: any) {
      setData({ mode: 'self', oauthAvailable: false, error: e.message });
      setOpen(true);
    } finally {
      setLoading(false);
    }
  }

  // 已授权时自动加载
  useEffect(() => {
    if (typeof document !== 'undefined' && document.cookie.includes('zh_oauth_token')) {
      void load();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!open) {
    return (
      <button
        onClick={load}
        disabled={loading}
        className="text-sm text-slate-500 underline disabled:opacity-40"
      >
        {loading ? '读取中…' : '用我的知乎收藏预填环境'}
      </button>
    );
  }

  if (data?.error) {
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        读取知乎数据失败：{data.error}
      </div>
    );
  }

  const p = data?.profile;
  if (!p) return null;

  const weak = p.confidence < 0.3;

  return (
    <div className="rounded-xl border border-slate-300 bg-white p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="rounded bg-indigo-600 px-2 py-0.5 text-[11px] font-medium text-white">
            技术画像
          </span>
          <span className="text-xs text-slate-500">
            {data.mode === 'oauth' ? '来自你的知乎授权数据' : '来自本账号知乎数据'}
          </span>
        </div>
        <span className={`text-xs ${weak ? 'text-amber-700' : 'text-slate-500'}`}>
          置信度 {p.confidence}
        </span>
      </div>

      {weak ? (
        <p className="text-sm text-amber-800">{p.note}</p>
      ) : (
        <>
          <div className="space-y-1.5 text-sm">
            {p.stacks.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-slate-500">技术栈</span>
                {p.stacks.slice(0, 6).map((s) => (
                  <span
                    key={s.name}
                    className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700"
                  >
                    {s.name}
                    <span className="ml-1 text-slate-400">{s.hits}</span>
                  </span>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-700">
              {p.domain && (
                <span>
                  <span className="text-slate-500">主要领域</span> {DOMAIN_LABEL[p.domain] ?? p.domain}
                </span>
              )}
              {p.platform && (
                <span>
                  <span className="text-slate-500">平台</span> {p.platform}
                </span>
              )}
              <span>
                <span className="text-slate-500">样本</span> {p.techItemCount}/{p.totalItemCount} 条技术内容
              </span>
            </div>
          </div>
          <p className="mt-2 border-t border-slate-200 pt-2 text-xs leading-relaxed text-slate-500">
            以上为<strong className="font-medium text-slate-700">推断结果</strong>，
            仅用于补全你没有明确说明的环境条件。
            你在描述中写出的信息优先级更高，不会被覆盖。
          </p>
        </>
      )}

      {!data.oauthAvailable && (
        <p className="mt-2 text-[11px] text-slate-400">
          OAuth 应用凭据尚未配置，当前读取的是本账号数据。配置后可代表任意授权用户。
        </p>
      )}
    </div>
  );
}
