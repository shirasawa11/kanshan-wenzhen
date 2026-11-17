'use client';

import { useRef, useState, useEffect } from 'react';
import { SolutionCardView } from '@/components/SolutionCardView';
import { ZhidaCompare } from '@/components/ZhidaCompare';
import { ProfileCard } from '@/components/ProfileCard';
import { StateNotice } from '@/components/StateNotice';
import { ClarifyPanel } from '@/components/ClarifyPanel';
import { CANCELLED_NOTICE, classifyError, emptyResultNotice, type ClassifiedError } from '@/lib/errors';
import type { SolutionCard } from '@/lib/schema/solution-card';
import type { ClarifyItem } from '@/lib/clarify';
import { buildRecord, saveRecord } from '@/lib/history';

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

/**
 * 两段式问诊的状态机
 *
 *   idle       → 什么都没发生
 *   reading    → 读题 + 检索中（尚不出卡）
 *   clarifying → 已读完题，等用户回答「还需要确认」的几条
 *   running    → 正在抽取并合成解法卡
 */
type Stage = 'idle' | 'reading' | 'clarifying' | 'running';

export default function Home() {
  const [input, setInput] = useState('');
  const [stage, setStage] = useState<Stage>('idle');
  const [logs, setLogs] = useState<string[]>([]);
  const [cards, setCards] = useState<SolutionCard[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [compare, setCompare] = useState(false);
  const [zhidaAnswer, setZhidaAnswer] = useState<string | null>(null);
  const [zhidaLoading, setZhidaLoading] = useState(false);
  // OAuth 画像推断结果，用于补全用户未声明的环境条件
  const [inferred, setInferred] = useState<{ platform: string | null; domain: string | null } | null>(null);
  /**
   * 澄清条目：由 deconstruct 的 missingCritical 动态生成，
   * 所以「要问什么」随题目而变——这正是固定 chips 面板做不到的事。
   */
  const [items, setItems] = useState<ClarifyItem[]>([]);
  const [answers, setAnswers] = useState<string[]>([]);
  const clarifyRef = useRef<HTMLDivElement | null>(null);
  // 统一的状态提示：错误 / 额度 / 限流 / 空结果 / 已取消
  const [notice, setNotice] = useState<ClassifiedError | null>(null);
  const [rawError, setRawError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  /** 当前登录用户（用于历史归属与顶栏展示）。ref 供异步流程读取最新值 */
  const meRef = useRef<{ uid: string | null; name: string | null; loaded: boolean }>({
    uid: null,
    name: null,
    loaded: false,
  });
  const [meInfo, setMeInfo] = useState<{ uid: string | null; name: string | null } | null>(null);
  const [oauthAvailable, setOauthAvailable] = useState(false);

  async function loadMe(): Promise<{ uid: string | null; name: string | null }> {
    try {
      const res = await fetch('/api/me');
      const d = (await res.json()) as {
        authenticated: boolean;
        oauthAvailable: boolean;
        user?: { uid: string; name: string };
      };
      const uid = d.authenticated && d.user ? d.user.uid : null;
      const name = d.authenticated && d.user ? d.user.name : null;
      meRef.current = { uid, name, loaded: true };
      setMeInfo({ uid, name });
      setOauthAvailable(!!d.oauthAvailable);
      return { uid, name };
    } catch {
      // 网络失败：不标 loaded，下次保存前会再试一次（避免"已登录却存成匿名"）
      setOauthAvailable(false);
      return { uid: meRef.current.uid, name: meRef.current.name };
    }
  }

  /** 写入历史前确保拿到登录态；已加载则直接返回，不重复请求 */
  async function ensureMe(): Promise<string | null> {
    if (meRef.current.loaded) return meRef.current.uid;
    const r = await loadMe();
    return r.uid;
  }

  useEffect(() => {
    void loadMe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const busy = stage === 'reading' || stage === 'running';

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

  function resetResults() {
    setLogs([]);
    setCards([]);
    setMissing([]);
    setZhidaAnswer(null);
    setNotice(null);
    setRawError(null);
  }

  /** 通用 SSE 读取。两段请求共用，保留半截帧容错 */
  async function readSSE(res: Response, onEvent: (e: any) => void) {
    if (!res.body) throw new Error('响应没有 body');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop() ?? '';
      for (const p of parts) {
        if (!p.startsWith('data: ')) continue;
        try {
          onEvent(JSON.parse(p.slice(6)));
        } catch {
          /* 半截帧，跳过 */
        }
      }
    }
  }

  async function postSSE(
    url: string,
    body: unknown,
    onEvent: (e: any) => void,
    signal: AbortSignal,
  ) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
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
      throw new Error(msg || `HTTP ${res.status}`);
    }
    await readSSE(res, onEvent);
  }

  /**
   * 第一段：读题 + 检索，然后**停下来**问用户几个条件。
   *
   * 检索放在提问之前是刻意的：它不依赖用户的回答，
   * 先跑完进缓存，用户填完面板后只剩抽取那一次直答要等。
   */
  async function startClarify() {
    if (!input.trim() || stage !== 'idle') return;
    resetResults();
    setItems([]);
    setAnswers([]);
    setStage('reading');

    if (compare) void fetchZhida(input);

    const ac = new AbortController();
    abortRef.current = ac;
    let next: ClarifyItem[] = [];
    let failed = false;

    try {
      await postSSE(
        '/api/clarify',
        { input, inferred },
        (e) => {
          switch (e.type) {
            case 'deconstruct:start':
              setLogs((l) => [...l, '正在读你的问题…']);
              break;
            case 'deconstruct:done':
              setLogs((l) => [...l, `已拆出 ${e.queries.length} 个检索角度`]);
              break;
            case 'search:done':
              setLogs((l) => [
                ...l,
                `找到 ${e.candidateCount} 条候选，其中 ${e.withCommentCount} 条带评论` +
                  (e.failedCount > 0 ? `（${e.failedCount} 次检索请求失败，结果可能不完整）` : ''),
              ]);
              break;
            case 'rank:done':
              setLogs((l) => [...l, `重排后取前 ${e.topCount} 条待分析`]);
              break;
            case 'clarify:done':
              next = (e.items ?? []) as ClarifyItem[];
              break;
            case 'error':
              failed = true;
              setRawError(e.message ?? null);
              setNotice(classifyError(e.message));
              break;
          }
        },
        ac.signal,
      );
    } catch (e: any) {
      failed = true;
      if (e?.name === 'AbortError') {
        setNotice(CANCELLED_NOTICE);
      } else {
        setRawError(e?.message ?? String(e));
        setNotice(classifyError(e));
      }
    } finally {
      abortRef.current = null;
    }

    if (failed) {
      setStage('idle');
      return;
    }

    setItems(next);
    setAnswers(new Array(next.length).fill(''));

    if (next.length === 0) {
      // 没有需要确认的条件：不停，直接出卡
      await runDiagnose(next, []);
      return;
    }

    setStage('clarifying');
    window.setTimeout(() => {
      clarifyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
  }

  /** 第二段：带着用户的回答抽取并合成。回答为空时等同于「跳过」 */
  async function runDiagnose(withItems: ClarifyItem[], withAnswers: string[]) {
    setStage('running');
    const payload = withItems
      .map((it, i) => ({ question: it.question, answer: (withAnswers[i] ?? '').trim() }))
      .filter((a) => a.answer);

    const ac = new AbortController();
    abortRef.current = ac;

    // 先确认登录态再开跑：否则会出现"已登录却把记录存成匿名"，
    // 之后默认视图看不到，用户会以为记录丢了
    const ownerUid = await ensureMe();

    // 本次问诊的卡片累积在这里：done 事件需要完整卡片才能写历史，
    // 而 setCards 是异步的，不能依赖它读当前值
    const collected: SolutionCard[] = [];
    let lastDomain: string | undefined;

    try {
      await postSSE(
        '/api/diagnose',
        { input, inferred, answers: payload },
        (e) => {
          switch (e.type) {
            // 回答生效后的画像：已答过的条目已被剔除
            case 'profile:updated':
              if (e.profile?.missingCritical) {
                setMissing(e.profile.missingCritical.map((m: any) => m.question));
              }
              lastDomain = e.profile?.domain;
              break;
            case 'extract:start':
              setLogs((l) => [...l, '正在评估适用性与前提条件…']);
              break;
            case 'card':
              collected.push(e.card);
              setCards((c) => [...c, e.card]);
              break;
            case 'error':
              setRawError(e.message ?? null);
              setNotice(classifyError(e.message));
              break;
            case 'done': {
              // 官方第 7 条要求「空数据」也有真实提示，不能只显示 0 张卡
              if ((e.cardCount ?? 0) === 0) {
                setNotice(emptyResultNotice(e.candidateCount ?? 0));
                break;
              }
              // 本机历史：数据不出浏览器，不消耗任何额度
              const saved = saveRecord(
                buildRecord({
                  input,
                  answers: payload,
                  cards: collected,
                  candidateCount: e.candidateCount ?? 0,
                  domain: lastDomain,
                  ownerUid,
                }),
              );
              setLogs((l) => [
                ...l,
                saved.ok
                  ? `已存入本机历史（${collected.length} 张卡${
                      saved.dropped > 0 ? `，为腾空间清理了 ${saved.dropped} 条旧记录` : ''
                    }）`
                  : saved.reason === 'quota'
                    ? '本机历史保存失败：浏览器存储空间不足'
                    : '本机历史保存失败：当前浏览器不支持本地存储',
              ]);
              break;
            }
          }
        },
        ac.signal,
      );
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        setNotice(CANCELLED_NOTICE);
      } else {
        setRawError(e?.message ?? String(e));
        setNotice(classifyError(e));
      }
    } finally {
      abortRef.current = null;
      setStage('idle');
    }
  }

  const showSkeleton = stage === 'running' && cards.length === 0 && !notice;

  return (
    <main className="mx-auto max-w-3xl px-5 py-10">
      <header className="mb-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-2xl font-bold">看山问诊</h1>
          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-500">
            {meInfo?.name ? (
              <span>已登录：{meInfo.name}</span>
            ) : (
              oauthAvailable && (
                <a href="/api/auth/login" className="underline hover:text-slate-700">
                  用知乎账号登录
                </a>
              )
            )}
            <a href="/history" className="underline hover:text-slate-700">
              问诊历史 →
            </a>
          </div>
        </div>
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

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          onClick={startClarify}
          disabled={busy || !input.trim()}
          className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white disabled:opacity-40"
        >
          {stage === 'reading' ? '读题中…' : stage === 'running' ? '问诊中…' : '开始问诊'}
        </button>
        {busy && (
          <button
            onClick={cancel}
            className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm text-slate-600 hover:bg-slate-100"
          >
            取消
          </button>
        )}
        <button
          onClick={() => setInput(EXAMPLE)}
          disabled={busy}
          className="text-sm text-slate-500 underline disabled:opacity-40"
        >
          填入示例
        </button>
        <label className="ml-auto flex cursor-pointer items-center gap-2 text-sm text-slate-600">
          <input
            type="checkbox"
            checked={compare}
            onChange={(e) => setCompare(e.target.checked)}
            disabled={busy}
            className="h-4 w-4 accent-slate-900"
          />
          与知乎直答对照
        </label>
      </div>

      <div ref={clarifyRef}>
        <ClarifyPanel
          items={items}
          answers={answers}
          busy={stage === 'running'}
          onChange={(i, v) =>
            setAnswers((prev) => {
              const next = [...prev];
              next[i] = v;
              return next;
            })
          }
          onConfirm={() => void runDiagnose(items, answers)}
          onSkip={() => void runDiagnose(items, [])}
        />
      </div>

      {stage === 'clarifying' && (
        <p className="mt-2 text-xs text-slate-400">
          提示：这些都是选填。直接跳过也能看结果，只是判定会更保守（标注为「未知」而不是「适用」）。
        </p>
      )}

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
          {busy && <p className="py-0.5 text-slate-400">…</p>}
        </div>
      )}

      {notice && (
        <StateNotice
          notice={notice}
          rawMessage={rawError}
          onRetry={notice.retryable ? startClarify : undefined}
          onDismiss={() => setNotice(null)}
        />
      )}

      {stage === 'idle' && missing.length > 0 && (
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
            跑完仍缺条件时，回到澄清面板补答一次。
            只多花 1 次直答：解构与检索的缓存键没变，必然命中。
          */}
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (items.length === 0) {
                void startClarify();
                return;
              }
              setStage('clarifying');
              clarifyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }}
            className="mt-2 rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-40"
          >
            补充条件，再检索一次
          </button>
        </div>
      )}

      {compare && (cards.length > 0 || zhidaLoading || zhidaAnswer) && (
        <ZhidaCompare answer={zhidaAnswer} cards={cards} loading={zhidaLoading || busy} />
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
