import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 三层缓存（计划书 §5.5 原则二）
 *
 *   L1 内存缓存   —— 进程内 Map，零配置，开发期调试用
 *   L2 文件缓存   —— 落盘，跨进程复用，eval 脚本反复跑时救命
 *   L3 预计算结果 —— Demo 专用，完全不走网络
 *
 * ★ 为什么缓存是生命线：直答实测约每窗口 3 次调用，第 4 次即 429。
 *
 * Upstash Redis 适配器预留在 setRemoteAdapter()，
 * 部署上线时再接，接口已抽象好，不会返工。
 */

export interface CacheAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
}

const CACHE_DIR = join(process.cwd(), '.cache');
const DEFAULT_TTL = 60 * 60 * 24 * 7; // 7 天

// ---------- L1 内存 ----------
const memory = new Map<string, { value: string; expireAt: number }>();

// ---------- L3 预计算（只读） ----------
const PRECOMPUTED_DIR = join(process.cwd(), 'cases', 'precomputed');

// ---------- 远程适配器（可选，上线时接 Upstash） ----------
let remote: CacheAdapter | null = null;
export function setRemoteAdapter(adapter: CacheAdapter | null) {
  remote = adapter;
}

// ---------- 录制模式（供 precompute-cases 使用） ----------
/**
 * 录制期间捕获所有 cacheSet 的 key/value。
 *
 * 用途：预计算脚本跑一遍真实管线，把途中产生的全部缓存条目
 * 提升为 L3 预计算结果，使 Demo 现场零网络调用。
 */
let recording: Map<string, string> | null = null;

export function startRecording(): void {
  recording = new Map();
}

export function stopRecording(): Map<string, string> {
  const r = recording ?? new Map();
  recording = null;
  return r;
}

/** 把 key 转换为 L3 预计算目录下的文件名 */
export function precomputedFileName(key: string): string {
  return `${key.replace(/[:/\\]/g, '_')}.json`;
}

export { PRECOMPUTED_DIR };

/** 生成稳定的缓存键 */
export function cacheKey(namespace: string, payload: unknown): string {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const hash = createHash('sha256').update(raw).digest('hex').slice(0, 24);
  return `${namespace}:${hash}`;
}

async function readFileCache(key: string): Promise<string | null> {
  const f = join(CACHE_DIR, `${key.replace(/[:/\\]/g, '_')}.json`);
  if (!existsSync(f)) return null;
  try {
    const raw = JSON.parse(await readFile(f, 'utf8'));
    if (raw.expireAt && Date.now() > raw.expireAt) return null;
    return raw.value as string;
  } catch {
    return null;
  }
}

async function writeFileCache(key: string, value: string, ttl: number): Promise<void> {
  await mkdir(CACHE_DIR, { recursive: true });
  const f = join(CACHE_DIR, `${key.replace(/[:/\\]/g, '_')}.json`);
  await writeFile(f, JSON.stringify({ value, expireAt: Date.now() + ttl * 1000 }), 'utf8');
}

async function readPrecomputed(key: string): Promise<string | null> {
  const f = join(PRECOMPUTED_DIR, `${key.replace(/[:/\\]/g, '_')}.json`);
  if (!existsSync(f)) return null;
  try {
    return await readFile(f, 'utf8');
  } catch {
    return null;
  }
}

/**
 * 按 L3 → L1 → L2 → remote 顺序查找。
 * L3 优先是刻意的：Demo 时预计算结果必须压倒一切，确保零网络调用。
 */
export async function cacheGet(key: string): Promise<string | null> {
  const pre = await readPrecomputed(key);
  if (pre !== null) {
    // 已在 L3 中，录制时无需重复捕获
    return pre;
  }

  const mem = memory.get(key);
  if (mem && Date.now() < mem.expireAt) {
    if (recording) recording.set(key, mem.value);
    return mem.value;
  }
  if (mem) memory.delete(key);

  const file = await readFileCache(key);
  if (file !== null) {
    memory.set(key, { value: file, expireAt: Date.now() + DEFAULT_TTL * 1000 });
    // ★ 关键：命中 L2 时也要录制。
    // 否则本机已有缓存的条目不会进入 L3，换台机器或清缓存后 Demo 会穿透到网络。
    if (recording) recording.set(key, file);
    return file;
  }

  if (remote) {
    const r = await remote.get(key);
    if (r !== null) {
      memory.set(key, { value: r, expireAt: Date.now() + DEFAULT_TTL * 1000 });
      if (recording) recording.set(key, r);
      return r;
    }
  }
  return null;
}

export async function cacheSet(key: string, value: string, ttl = DEFAULT_TTL): Promise<void> {
  memory.set(key, { value, expireAt: Date.now() + ttl * 1000 });
  await writeFileCache(key, value, ttl);
  if (remote) await remote.set(key, value, ttl);
  if (recording) recording.set(key, value);
}

/** 缓存包装器：命中直接返回，未命中执行 fn 并写回 */
export async function cached<T>(
  namespace: string,
  payload: unknown,
  fn: () => Promise<T>,
  ttl = DEFAULT_TTL,
): Promise<T> {
  const key = cacheKey(namespace, payload);
  const hit = await cacheGet(key);
  if (hit !== null) {
    try {
      return JSON.parse(hit) as T;
    } catch {
      /* 缓存损坏，继续执行 */
    }
  }
  const result = await fn();
  await cacheSet(key, JSON.stringify(result), ttl);
  return result;
}

/** 统计信息，供 eval 脚本输出命中率 */
export const cacheStats = {
  get size() {
    return memory.size;
  },
  clear() {
    memory.clear();
  },
};
