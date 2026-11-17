'use client';

import { useEffect, useState } from 'react';
import type { Background } from '@/lib/schema/user-profile';

/**
 * 技术背景面板（设计见 docs/specs/2026-11-17-background-panel-design.md）
 *
 * ★ 它解决的是一个很具体的浪费：
 *   deconstruct 严格只抽取「用户明说的」环境，而用户不知道要写。
 *   实测不写平台时四张卡全判 unknown，理由都是「此方案限定 Linux，但你未说明所用平台」。
 *
 * ★ 为什么用固定清单而不是让模型生成选项：
 *   少一次直答调用（直答是全项目最紧的资源），选项可预测，不会出现模型抽风的怪选项。
 *
 * ★ 为什么 localStorage 而不是后端存储：
 *   这是本机偏好，不涉及身份；写后端要多一张表、多一次读写，收益为零。
 */

export interface BackgroundDraft {
  platform: string | null;
  runtime: string | null;
  buildTool: string | null;
  /** 自由输入一行，多个用逗号分隔；提交时再切成数组 */
  versionsText: string;
}

export const EMPTY_BACKGROUND: BackgroundDraft = {
  platform: null,
  runtime: null,
  buildTool: null,
  versionsText: '',
};

const STORAGE_KEY = 'kanshan:background:v1';

type GroupKey = 'platform' | 'runtime' | 'buildTool';

const GROUPS: Array<{ key: GroupKey; label: string; options: string[] }> = [
  { key: 'platform', label: '平台', options: ['Windows', 'macOS', 'Linux'] },
  { key: 'runtime', label: '运行时', options: ['本地', 'Docker', '云服务器'] },
  { key: 'buildTool', label: '工具链', options: ['Maven', 'Gradle', 'npm', 'pip'] },
];

/** 草稿 → 提交给 API 的结构；什么都没填时返回 undefined，等价于「没有背景」 */
export function draftToBackground(d: BackgroundDraft): Background | undefined {
  const versions = d.versionsText
    .split(/[,，、;；\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8);
  const platform = d.platform?.trim() || null;
  const runtime = d.runtime?.trim() || null;
  const buildTool = d.buildTool?.trim() || null;
  if (!platform && !runtime && !buildTool && versions.length === 0) return undefined;
  return { platform, runtime, buildTool, versions };
}

function isEmptyDraft(d: BackgroundDraft): boolean {
  return !d.platform && !d.runtime && !d.buildTool && !d.versionsText.trim();
}

function loadDraft(): BackgroundDraft {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_BACKGROUND;
    const p = JSON.parse(raw) as Partial<BackgroundDraft>;
    return {
      platform: typeof p.platform === 'string' ? p.platform : null,
      runtime: typeof p.runtime === 'string' ? p.runtime : null,
      buildTool: typeof p.buildTool === 'string' ? p.buildTool : null,
      versionsText: typeof p.versionsText === 'string' ? p.versionsText : '',
    };
  } catch {
    return EMPTY_BACKGROUND;
  }
}

export function BackgroundPanel({
  draft,
  onChange,
  highlight = false,
}: {
  draft: BackgroundDraft;
  onChange: (d: BackgroundDraft) => void;
  /** 从结果页「再问一次，带上背景」跳回来时高亮一下 */
  highlight?: boolean;
}) {
  const [hydrated, setHydrated] = useState(false);

  // 首次挂载时读本地偏好。放在 effect 里是刻意的：
  // 直接用作初始 state 会导致服务端渲染与客户端首帧不一致。
  useEffect(() => {
    const saved = loadDraft();
    if (!isEmptyDraft(saved)) onChange(saved);
    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      if (isEmptyDraft(draft)) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
    } catch {
      /* 隐私模式下 localStorage 可能不可写，忽略即可 */
    }
  }, [draft, hydrated]);

  function pick(key: GroupKey, option: string) {
    // 再点一次同一个 chip = 取消选择
    onChange({ ...draft, [key]: draft[key] === option ? null : option });
  }

  function pickCustom(key: GroupKey, options: string[]) {
    const isCustom = draft[key] !== null && !options.includes(draft[key]!);
    // 进入「其他」时先放空串，让输入框出现并聚焦
    onChange({ ...draft, [key]: isCustom ? null : '' });
  }

  const hasAny = !isEmptyDraft(draft);

  return (
    <div
      className={`mt-3 rounded-xl border p-3 transition-colors ${
        highlight ? 'border-slate-900 bg-white' : 'border-slate-200 bg-slate-50'
      }`}
    >
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-700">技术背景</span>
        <span className="text-[11px] text-slate-400">可选，填了判定会准很多</span>
        {hasAny && (
          <button
            type="button"
            onClick={() => onChange(EMPTY_BACKGROUND)}
            className="ml-auto text-[11px] text-slate-400 underline hover:text-slate-600"
          >
            清空
          </button>
        )}
      </div>

      <div className="space-y-1.5">
        {GROUPS.map((g) => {
          const value = draft[g.key];
          const isCustom = value !== null && !g.options.includes(value);
          return (
            <div key={g.key} className="flex flex-wrap items-center gap-1.5">
              <span className="w-12 shrink-0 text-xs text-slate-500">{g.label}</span>
              {g.options.map((opt) => {
                const active = value === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => pick(g.key, opt)}
                    aria-pressed={active}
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
              <button
                type="button"
                onClick={() => pickCustom(g.key, g.options)}
                aria-pressed={isCustom}
                className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                  isCustom
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-dashed border-slate-300 bg-white text-slate-500 hover:bg-slate-100'
                }`}
              >
                其他
              </button>
              {isCustom && (
                <input
                  value={value ?? ''}
                  autoFocus
                  onChange={(e) => onChange({ ...draft, [g.key]: e.target.value })}
                  onBlur={(e) => {
                    // 填了空就退回「未选择」，避免留下一个空字符串假装已声明
                    if (!e.target.value.trim()) onChange({ ...draft, [g.key]: null });
                  }}
                  placeholder="自己填"
                  className="w-28 rounded border border-slate-300 bg-white px-2 py-1 text-xs outline-none focus:border-slate-500"
                />
              )}
            </div>
          );
        })}

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="w-12 shrink-0 text-xs text-slate-500">版本</span>
          <input
            value={draft.versionsText}
            onChange={(e) => onChange({ ...draft, versionsText: e.target.value })}
            placeholder="如 langchain4j 1.0.0-beta5，多个用逗号分隔"
            className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs outline-none focus:border-slate-500"
          />
        </div>
      </div>
    </div>
  );
}
