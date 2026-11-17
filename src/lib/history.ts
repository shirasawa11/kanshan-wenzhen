import { z } from 'zod';
import { SolutionCardSchema } from './schema/solution-card';

/**
 * 本机历史记录（一期）
 *
 * ★ 为什么是 localStorage 而不是数据库：
 *   部署目标是知乎 AIWorks，官方定位是「前端 + Node 后端全栈，**不含数据库写入**」
 *   （PLAN §2.6）。引入数据库就要换平台，而换平台的隐性成本（域名、OAuth 回调重登记、
 *   重新验证零网络缓存）远高于功能本身。
 *
 * ★ 代价必须如实告知用户：数据只在当前浏览器，换设备 / 清缓存即丢。
 *   所以文案一律写「本机」，不允许出现「云端同步」。
 *
 * ★ 记录按 ownerUid 归属：现在没有服务端，归属只用于筛选；
 *   等二期换成服务端存储时，这个字段直接复用，不用改数据结构。
 */

export const HISTORY_KEY = 'kanshan:history:v1';
/** 上限：localStorage 约 5 MB，单条记录 3-8 KB，100 条留足余量 */
export const MAX_RECORDS = 100;

export const HistoryAnswerSchema = z.object({
  question: z.string(),
  answer: z.string(),
});

export const HistoryRecordSchema = z.object({
  id: z.string(),
  createdAt: z.number().int(),
  /** 登录用户的知乎 uid（字符串，int64 无损）；未登录为 null */
  ownerUid: z.string().nullable().default(null),
  input: z.string(),
  answers: z.array(HistoryAnswerSchema).default([]),
  cards: z.array(SolutionCardSchema).default([]),
  candidateCount: z.number().int().default(0),
  domain: z.string().default('other'),
});

export type HistoryRecord = z.infer<typeof HistoryRecordSchema>;

/** 只依赖 getItem/setItem 的最小子集，便于测试注入假 storage */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // 隐私模式下访问 localStorage 可能直接抛错
  }
}

/**
 * 读取全部记录。
 *
 * 容错策略：**单条坏数据只丢那一条**，不让整个历史打不开。
 * 用户看不到历史时第一反应是"东西没了"，这比丢一条严重得多。
 */
/**
 * 读取原始串，并区分「读失败」与「读不到」。
 *
 * ★ 为什么要区分（2026-11-17 测试 agent 指出）：
 *   旧实现读失败时返回空数组，而写入是"先读后整表覆盖"。
 *   一旦出现"读抛错、写却成功"的组合（隐私模式、配额异常等），
 *   就会把整段历史静默覆盖成 1 条甚至 0 条。读失败时必须拒绝写。
 */
function readRaw(storage: StorageLike): { raw: string | null; error: boolean } {
  try {
    return { raw: storage.getItem(HISTORY_KEY), error: false };
  } catch {
    return { raw: null, error: true };
  }
}

export function loadHistory(storage: StorageLike | null = defaultStorage()): HistoryRecord[] {
  if (!storage) return [];
  const { raw, error } = readRaw(storage);
  if (error || !raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const out: HistoryRecord[] = [];
  for (const item of parsed) {
    const r = HistoryRecordSchema.safeParse(item);
    if (r.success) out.push(r.data);
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export type SaveResult = { ok: true; dropped: number } | { ok: false; reason: 'unavailable' | 'quota' };

/**
 * 写入一条记录。
 *
 * 超上限时淘汰最旧的；容量不足时先砍一半重试一次，
 * 仍失败则返回 quota，由调用方给出「本机存储已满」的提示。
 */
export function saveRecord(
  record: HistoryRecord,
  storage: StorageLike | null = defaultStorage(),
): SaveResult {
  if (!storage) return { ok: false, reason: 'unavailable' };

  // 读失败就别写：整表覆盖会把已有记录冲掉
  if (readRaw(storage).error) return { ok: false, reason: 'unavailable' };

  const existing = loadHistory(storage).filter((r) => r.id !== record.id);
  let next = [record, ...existing];
  let dropped = 0;
  if (next.length > MAX_RECORDS) {
    dropped = next.length - MAX_RECORDS;
    next = next.slice(0, MAX_RECORDS);
  }

  const attempt = (list: HistoryRecord[]): boolean => {
    try {
      storage.setItem(HISTORY_KEY, JSON.stringify(list));
      return true;
    } catch {
      return false;
    }
  };

  if (attempt(next)) return { ok: true, dropped };

  // 空间不够：砍到一半再试一次，尽量保住最近的记录
  const half = next.slice(0, Math.max(1, Math.floor(next.length / 2)));
  if (attempt(half)) return { ok: true, dropped: next.length - half.length };
  return { ok: false, reason: 'quota' };
}

export function deleteRecord(id: string, storage: StorageLike | null = defaultStorage()): boolean {
  if (!storage) return false;
  // 读失败时不写，避免把整段历史覆盖成空
  if (readRaw(storage).error) return false;
  const next = loadHistory(storage).filter((r) => r.id !== id);
  try {
    storage.setItem(HISTORY_KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

export function clearHistory(storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(HISTORY_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * 按登录态筛选。
 *
 * - 已登录：只看属于自己 uid 的记录
 * - 未登录：只看未归属的记录（历史上未登录时产生的）
 * 这样切换账号不会看到别人的记录，也不会把本机匿名记录混进账号历史。
 */
export function listForOwner(records: HistoryRecord[], uid: string | null): HistoryRecord[] {
  return records.filter((r) => (uid ? r.ownerUid === uid : r.ownerUid === null));
}

/** 构造一条记录（统一收口，避免各处手搓字段） */
export function buildRecord(input: {
  input: string;
  answers: Array<{ question: string; answer: string }>;
  cards: HistoryRecord['cards'];
  candidateCount: number;
  domain?: string;
  ownerUid: string | null;
}): HistoryRecord {
  return {
    id: globalThis.crypto?.randomUUID?.() ?? `r-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    createdAt: Date.now(),
    ownerUid: input.ownerUid,
    input: input.input,
    answers: input.answers,
    cards: input.cards,
    candidateCount: input.candidateCount,
    domain: input.domain ?? 'other',
  };
}
