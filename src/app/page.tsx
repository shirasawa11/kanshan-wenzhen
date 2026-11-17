'use client';

import { useRef, useState } from 'react';
import { SolutionCardView } from '@/components/SolutionCardView';
import { ZhidaCompare } from '@/components/ZhidaCompare';
import { ProfileCard } from '@/components/ProfileCard';
import { StateNotice } from '@/components/StateNotice';
import { BackgroundPanel, EMPTY_BACKGROUND, draftToBackground, type BackgroundDraft } from '@/components/BackgroundPanel';
import { CANCELLED_NOTICE, classifyError, emptyResultNotice, type ClassifiedError } from '@/lib/errors';
import type { SolutionCard } from '@/lib/schema/solution-card';

/**
 * ★ 这段文本必须与 cases/precomputed/manifest.json 里 case-001 的 userInput 逐字节一致。
 * 原因：L3 预计算缓存以「输入文本的 sha256」为键，差一个字符就命中不了，
 * 会绕过缓存去打真实接口——而真实接口需要 ZHIHU_ACCESS_SECRET，没有就报错。
 * 改动这里时，同步改 manifest（或重跑 npm run precompute）。
 */
const EXAMPLE = `Spring Boot 项目接入 LangChain4j，之前跑得好好的，就升了一个 patch 版本，代码一行没改，重启直接报错：

Caused by: java.lang.NoSuchMethodError:
    dev.langchain4j.model.openai.OpenAiChatModel.<init>(Ldev/langchain4j/model/openai/OpenAiChatModel$Builder;)V
    at dev.langchain4j.spring.boot.starter...ChatModelAutoConfig (OpenAiChatModelAutoConfig.java:42)

完全不知道哪里出了问题，谁动了我的代码？`;

export default function Home() {
  const [input, setInput] = useState('');
  const [running, setRunning] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);
  const [cards, setCards] = useState<SolutionCard[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [compare, setCompare] = useState(false);
  const [zhidaAnswer, setZhidaAnswer] = useState<string | null>(null);
  const [zhidaLoading, setZhidaLoading] = useState(false);
  // OAuth 画像推断结果，用于补全用户未声明的环境条件
  const [inferred, setInferred] = useState<{ platform: string | null; domain: string | null } | null>(null);
  /**
   * 用户显式声明的技术背景（chips 面板）。
   * 与 inferred 严格区分：这个是「用户自己说的」，上面那个是「系统猜的」。
   */
  const [background, setBackground] = useState<BackgroundDraft>(EMPTY_BACKGROUND);
  const [bgHighlight, setBgHighlight] = useState(false);
  const bgPanelRef = useRef<HTMLDivElement | null>(null);
  // 统一的状态提示：错误 / 额度 / 限流 / 空结果 / 已取消
  const [notice, setNotice] = useState<ClassifiedError | null>(null);
  const [rawError, setRawError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  /** 拉取直答基线。独立于主管线，失败不影响解法卡 */
  async function fetchZhida(text: string) {
    setZhidaLoading(true);
    setZhidaAnswer(null);
    try {
      const res = await fetch('/api/zhida', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: text }),
      });
      const data = await res.json();
      setZhidaAnswer(data.answer ?? `获取失败：${data.error ?? '未知错误'}`);
    } catch (e: any) {
      setZhidaAnswer(`获取失败：${e.message}`);
    } finally {
      setZhidaLoading(false);
    }
  }

  function cancel() {
    abortRef.current?.abort();
  }

  async function run() {
    if (!input.trim() || running) return;
    setRunning(true);
    setLogs([]);
    setCards([]);
    setMissing([]);
    setZhidaAnswer(null);
    setNotice(null);
    setRawError(null);

    // 对照模式下并行拉直答，不阻塞主管线
    if (compare) void fetchZhida(input);

    const ac = new AbortController();
    abortRef.current = ac;

    try {
      const res = await fetch('/api/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input, inferred, background: draftToBackground(background) }),
        signal: ac.signal,
      });

      if (!res.ok) {
        // 非 2xx 时返回的是 JSON 错误体，不是 SSE 流
        let msg = '';
        try {
          const j = await res.json();
          msg = j?.error ?? JSON.stringify(j);
        } catch {
          msg = await res.text().catch(() => '');
        }
        setRawError(msg || `HTTP ${res.status}`);
        setNotice(classifyError(msg || `HTTP ${res.status}`));
        return;
      }
      if (!res.body) {
        setRawError('响应没有 body');
        setNotice(classifyError('连接失败'));
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      // 记录检索到的候选数，用于区分"一条都没搜到"和"搜到了但没产出解法"
      let candidateTotal = 0;

      const handleEvent = (e: any) => {
        switch (e.type) {
          case 'deconstruct:done':
            setLogs((l) => [...l, `已拆出 ${e.queries.length} 个检索角度`]);
            if (e.profile?.missingCritical?.length) setMissing(e.profile.missingCritical);
            break;
          case 'search:done':
            candidateTotal = e.candidateCount ?? 0;
            setLogs((l) => [
              ...l,
              `找到 ${e.candidateCount} 条候选，其中 ${e.withCommentCount} 条带评论`,
            ]);
            break;
          case 'rank:done':
            setLogs((l) => [...l, `重排后取前 ${e.topCount} 条进入分析`]);
            break;
          case 'extract:start':
            setLogs((l) => [...l, '正在评估适用性与前提条件…']);
            break;
          case 'card':
            setCards((c) => [...c, e.card]);
            break;
          case 'error':
            setRawError(e.message ?? null);
            setNotice(classifyError(e.message));
            break;
          case 'done':
            // 官方第 7 条要求「空数据」也有真实提示，不能只显示 0 张卡
            if ((e.cardCount ?? 0) === 0) {
              setNotice(emptyResultNotice(e.candidateCount ?? candidateTotal));
            }
            break;
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() ?? '';
        for (const p of parts) {
          if (!p.startsWith('data: ')) continue;
          let e: any;
          try {
            e = JSON.parse(p.slice(6));
          } catch {
            continue; // 半截帧，跳过
          }
          handleEvent(e);
        }
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        setNotice(CANCELLED_NOTICE);
      } else {
        setRawError(e?.message ?? String(e));
        setNotice(classifyError(e));
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  }

  const showSkeleton = running && cards.length === 0 && !notice;

  return (
    <main className="mx-auto max-w-3xl px-5 py-10">
      <header className="mb-8">
        <h1 className="text-2xl font-bold">看山问诊</h1>
        <p className="mt-1.5 text-sm text-slate-600">
          知乎上的答案不缺，缺的是——<strong className="text-slate-900">这个答案对我还成立吗</strong>
        </p>
      </header>

      <textarea
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder="粘贴报错日志，或描述你卡在哪里。不用会提问，把现象说清楚就行。"
        rows={7}
        className="w-full resize-y rounded-xl border border-slate-300 bg-white p-4 text-sm outline-none focus:border-slate-500"
      />

      <div ref={bgPanelRef}>
        <BackgroundPanel draft={background} onChange={setBackground} highlight={bgHighlight} />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          onClick={run}
          disabled={running || !input.trim()}
          className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white disabled:opacity-40"
        >
          {running ? '问诊中…' : '开始问诊'}
        </button>
        {running && (
          <button
            onClick={cancel}
            className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm text-slate-600 hover:bg-slate-100"
          >
            取消
          </button>
        )}
        <button
          onClick={() => setInput(EXAMPLE)}
          disabled={running}
          className="text-sm text-slate-500 underline disabled:opacity-40"
        >
          填入示例
        </button>
        <label className="ml-auto flex cursor-pointer items-center gap-2 text-sm text-slate-600">
          <input
            type="checkbox"
            checked={compare}
            onChange={(e) => setCompare(e.target.checked)}
            disabled={running}
            className="h-4 w-4 accent-slate-900"
          />
          与知乎直答对照
        </label>
      </div>

      <div className="mt-4">
        <ProfileCard onProfileLoaded={setInferred} />
      </div>

      {logs.length > 0 && (
        <div className="mt-6 rounded-xl bg-slate-100 p-4 text-sm text-slate-700">
          {logs.map((l, i) => (
            <p key={i} className="py-0.5">
              {l}
            </p>
          ))}
          {running && <p className="py-0.5 text-slate-400">…</p>}
        </div>
      )}

      {notice && (
        <StateNotice
          notice={notice}
          rawMessage={rawError}
          onRetry={notice.retryable ? run : undefined}
          onDismiss={() => setNotice(null)}
        />
      )}

      {missing.length > 0 && (
        <div className="mt-4 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
          <p className="mb-1.5 text-sm font-semibold text-amber-900">还需要确认</p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-amber-900">
            {missing.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-amber-700">
            这些条件会直接影响哪个方案对你有效，补充后结果会更准。
          </p>
          {/*
            两个分支，刻意合并成一个按钮：
              已选背景 → 直接带着背景重跑（只多花 1 次直答，解构与检索都走缓存）
              没选背景 → 滚回背景面板并高亮，让他先选
            否则用户在什么都没选时点它，只会得到一模一样的结果。
          */}
          <button
            type="button"
            disabled={running}
            onClick={() => {
              if (draftToBackground(background)) {
                void run();
                return;
              }
              bgPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              setBgHighlight(true);
              window.setTimeout(() => setBgHighlight(false), 1800);
            }}
            className="mt-2 rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-40"
          >
            再问一次，带上背景
          </button>
        </div>
      )}

      {compare && (cards.length > 0 || zhidaLoading || zhidaAnswer) && (
        <ZhidaCompare answer={zhidaAnswer} cards={cards} loading={zhidaLoading || running} />
      )}

      {showSkeleton && (
        <section aria-hidden className="mt-6 space-y-4">
          {[0, 1].map((i) => (
            <div key={i} className="animate-pulse rounded-xl border-2 border-slate-200 bg-white p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="h-4 w-2/3 rounded bg-slate-200" />
                <div className="h-5 w-16 rounded-full bg-slate-200" />
              </div>
              <div className="mt-4 space-y-2">
                <div className="h-3 w-1/4 rounded bg-slate-100" />
                <div className="h-3 w-full rounded bg-slate-100" />
                <div className="h-3 w-5/6 rounded bg-slate-100" />
              </div>
            </div>
          ))}
        </section>
      )}

      {cards.length > 0 && (
        <section className="mt-6 space-y-4">
          {cards.map((c) => (
            <SolutionCardView key={c.id} card={c} />
          ))}
        </section>
      )}
    </main>
  );
}
