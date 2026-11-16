'use client';

import { useState } from 'react';
import { SolutionCardView } from '@/components/SolutionCardView';
import { ZhidaCompare } from '@/components/ZhidaCompare';
import { ProfileCard } from '@/components/ProfileCard';
import type { SolutionCard } from '@/lib/schema/solution-card';

const EXAMPLE = `Spring Boot 项目接入 LangChain4j，之前跑得好好的，就升了一个 patch 版本，代码一行没改，重启直接报错：

Caused by: java.lang.NoSuchMethodError:
    dev.langchain4j.model.openai.OpenAiChatModel.<init>(Ldev/langchain4j/model/openai/OpenAiChatModel$Builder;)V
    at dev.langchain4j.spring.boot.starter...ChatModelAutoConfig

完全不知道哪里出了问题。`;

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

  async function run() {
    if (!input.trim() || running) return;
    setRunning(true);
    setLogs([]);
    setCards([]);
    setMissing([]);
    setZhidaAnswer(null);

    // 对照模式下并行拉直答，不阻塞主管线
    if (compare) void fetchZhida(input);

    const res = await fetch('/api/diagnose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input, inferred }),
    });
    if (!res.body) {
      setLogs((l) => [...l, '连接失败']);
      setRunning(false);
      return;
    }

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
        const e = JSON.parse(p.slice(6));
        if (e.type === 'deconstruct:done') {
          setLogs((l) => [...l, `已拆出 ${e.queries.length} 个检索角度`]);
          if (e.profile?.missingCritical?.length) setMissing(e.profile.missingCritical);
        }
        if (e.type === 'search:done')
          setLogs((l) => [
            ...l,
            `找到 ${e.candidateCount} 条候选，其中 ${e.withCommentCount} 条带评论`,
          ]);
        if (e.type === 'rank:done') setLogs((l) => [...l, `重排后取前 ${e.topCount} 条进入分析`]);
        if (e.type === 'extract:start') setLogs((l) => [...l, '正在评估适用性与前提条件…']);
        if (e.type === 'card') setCards((c) => [...c, e.card]);
        if (e.type === 'error') setLogs((l) => [...l, `出错：${e.message}`]);
      }
    }
    setRunning(false);
  }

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

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          onClick={run}
          disabled={running || !input.trim()}
          className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white disabled:opacity-40"
        >
          {running ? '问诊中…' : '开始问诊'}
        </button>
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
        </div>
      )}

      {compare && (cards.length > 0 || zhidaLoading || zhidaAnswer) && (
        <ZhidaCompare answer={zhidaAnswer} cards={cards} loading={zhidaLoading || running} />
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
