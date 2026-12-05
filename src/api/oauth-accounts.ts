// src/api/oauth-accounts.ts
// 【OAuth API】accountId <-> 玩家显示名 双向解析
// 速率考量：批量查询 + 内存/磁盘长缓存 + 仅对未命中项发请求

import fs from "node:fs";
import path from "node:path";
import axios from "axios";
import { config, isOAuthConfigured } from "../config/env.js";
import { oauthTokenManager } from "../auth/oauth-token-manager.js";
import { rateLimiter } from "../utils/rate-limiter.js";

// 【P-b】use config.cacheDir
const CACHE_DIR = config.cacheDir;
const CACHE_FILE = path.join(CACHE_DIR, "account-names.json");  // id -> name
const ID_CACHE_FILE = path.join(CACHE_DIR, "account-ids.json"); // name -> id
// IMP-04: TTL 24h -> 30 天。依据：Ubisoft 官方"用户名每 30 天只能修改一次"
// https://www.ubisoft.com/en-us/help/ubisoft-account/account/article/changing-the-username-on-your-ubisoft-account/000077823
// 30 天冷却保证缓存旧名在绝大多数场景仍然正确；改名有邮件通知，罕见失效可删缓存兜底。
const CACHE_TTL_MS = 30 * 24 * 3600 * 1000; // 30 天
// IMP-02: 解析失败的负缓存 TTL（失败≠账号不存在，不能长期锁定 null）
const NEG_TTL_MS = 5 * 60 * 1000; // 5 分钟

// IMP-05: 写缓存失败可观测化（节流防刷屏：同一文件 60 秒内只报一次）
let _lastCacheErrLog: Record<string, number> = {};
function logCacheWriteError(file: string, err: unknown) {
  const now = Date.now();
  if (_lastCacheErrLog[file] && now - _lastCacheErrLog[file] < 60_000) return;
  _lastCacheErrLog[file] = now;
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[cache] 写入失败 path=${file} reason=${msg}`);
}

// IMP-07: 名字->ID 解析的结构化结果（区分失败原因，决定是否值得重试）
export type NameIdResult =
  | { ok: true; id: string }
  | { ok: false; reason: "not_found" | "timeout" | "oauth_unconfigured" | "network" };

type NameMap = Record<string, { name: string; ts: number }>;
type IdMap = Record<string, { id: string; ts: number }>;

export class OAuthAccountsApi {
  // 【P-a】store original ts so disk write preserves TTL
  private mem = new Map<string, { name: string; ts: number }>();
  // IMP-02: 负缓存（近期解析失败的 id），防止同会话反复撞同一失败
  private negCache = new Map<string, number>(); // id -> failTs
  private negCacheIds = new Map<string, number>(); // name -> failTs
  // IMP-02: 最近一次 resolveNames 的失败 id 集合
  private lastFailedIds: string[] = [];
  private memIds = new Map<string, { id: string; ts: number }>();
  private loaded = false;
  private loadedIds = false;

  private loadDisk() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const data = JSON.parse(fs.readFileSync(CACHE_FILE, "utf-8")) as NameMap;
      // IMP-04: 过期条目也加载（保留旧名），由 resolveNames 做 stale-while-revalidate：
      // 过期 -> 先返回旧名，同时列入 misses 触发后台刷新
      for (const [id, v] of Object.entries(data)) {
        this.mem.set(id, { name: v.name, ts: v.ts });
      }
    } catch { /* 无缓存/损坏，忽略 */ }
  }

  private saveDisk() {
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      const out: NameMap = {};
      // 【P-a】preserve original ts, do NOT refresh on save
      for (const [id, v] of this.mem) out[id] = v;
      fs.writeFileSync(CACHE_FILE, JSON.stringify(out));
    } catch (err) {
      logCacheWriteError(CACHE_FILE, err); // IMP-05: 静默失败改为可观测
    }
  }

  private loadDiskIds() {
    if (this.loadedIds) return;
    this.loadedIds = true;
    try {
      const data = JSON.parse(fs.readFileSync(ID_CACHE_FILE, "utf-8")) as IdMap;
      // IMP-04: 过期条目也加载
      for (const [name, v] of Object.entries(data)) {
        this.memIds.set(name.toLowerCase(), { id: v.id, ts: v.ts });
      }
    } catch (err) {
      logCacheWriteError(ID_CACHE_FILE, err); // IMP-05: 静默失败改为可观测
    }
  }

  private saveDiskIds() {
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      const out: IdMap = {};
      // 【P-a】preserve original ts
      for (const [name, v] of this.memIds) out[name] = v;
      fs.writeFileSync(ID_CACHE_FILE, JSON.stringify(out));
    } catch (err) {
      logCacheWriteError(ID_CACHE_FILE, err); // IMP-05
    }
  }

  // accountId[] -> { accountId: name }
  // IMP-02: 分批（BATCH_SIZE 个/批）+ 每批重试 + 负缓存（5 分钟）+ 失败标记
  // 设计依据：E2/E8——单请求超时曾导致整批 null；分批缩小爆炸半径，重试提高成功率
  async resolveNames(accountIds: string[]): Promise<Record<string, string>> {
    if (!isOAuthConfigured() || accountIds.length === 0) return {};
    this.loadDisk();

    const result: Record<string, string> = {};
    const misses: string[] = [];
    const now = Date.now();
    for (const id of accountIds) {
      const cached = this.mem.get(id);
      if (cached && now - cached.ts < CACHE_TTL_MS) {
        result[id] = cached.name;
        continue;
      }
      // IMP-04: stale-while-revalidate——过期条目先返回旧名
      if (cached) result[id] = cached.name;
      // IMP-02: 命中负缓存（近期失败）则跳过，不再反复请求
      const negTs = this.negCache.get(id);
      if (negTs && now - negTs < NEG_TTL_MS) continue;
      if (!misses.includes(id)) misses.push(id);
    }
    if (misses.length === 0) return result;

    // IMP-02: 按 BATCH_SIZE 分批请求（每批失败只影响该批）
    const BATCH_SIZE = 3;
    const batches: string[][] = [];
    for (let i = 0; i < misses.length; i += BATCH_SIZE) {
      batches.push(misses.slice(i, i + BATCH_SIZE));
    }

    const fetched = await Promise.all(
      batches.map((batch) => this.fetchNamesBatch(batch))
    );
    for (const partial of fetched) {
      Object.assign(result, partial);
    }
    // IMP-02: 记录本轮"请求过但未解析出名字"的 id（供工具层输出 nameResolved:false）
    this.lastFailedIds = misses.filter((id) => !(id in result));
    if (batches.length > 0) this.saveDisk();
    return result;
  }

  // IMP-02: 读取最近一次 resolveNames 中失败的 id 集合
  // 工具层用它区分"缓存命中null(无需请求)"与"请求失败null(值得重试)"
  getLastFailedIds(): Set<string> {
    return new Set(this.lastFailedIds);
  }

  // IMP-02: 单批请求 + 重试 2 次（退避 500ms）
  private async fetchNamesBatch(batch: string[]): Promise<Record<string, string>> {
    const MAX_RETRY = 2;
    const RETRY_DELAY_MS = 500;
    for (let attempt = 1; attempt <= MAX_RETRY; attempt++) {
      try {
        await rateLimiter.acquire();
        const token = await oauthTokenManager.getToken();
        const params = new URLSearchParams();
        for (const id of batch) params.append("accountId[]", id);

        const response = await axios.get(`${config.oauthBaseUrl}/api/display-names`, {
          params,
          headers: { Authorization: `Bearer ${token}`, "User-Agent": config.userAgent },
          timeout: config.httpTimeoutMs,
        });
        const data = response.data as Record<string, string>;
        const out: Record<string, string> = {};
        for (const [id, name] of Object.entries(data)) {
          out[id] = name;
          this.mem.set(id, { name, ts: Date.now() });
        }
        return out;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (attempt === MAX_RETRY) {
          // 最终失败：写入负缓存，本会话不再重试这些 id
          for (const id of batch) this.negCache.set(id, Date.now());
          console.error(`[OAuth] 名字解析最终失败（已重试${MAX_RETRY}次），批次: ${batch.length} 个 id，降级 null: ${msg}`);
          return {};
        }
        console.warn(`[OAuth] 名字解析第${attempt}次失败，${RETRY_DELAY_MS}ms 后重试: ${msg}`);
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
      }
    }
    return {};
  }

  // IMP-07: 结构化版名字->ID（区分失败原因）
  // not_found: 名字确实不存在（重试无意义）
  // timeout/network: 瞬时故障（值得重试）
  // oauth_unconfigured: 未配置 OAuth（需补环境变量）
  async resolveIdByNameEx(name: string): Promise<NameIdResult> {
    if (!name) return { ok: false, reason: "not_found" };
    if (!isOAuthConfigured()) return { ok: false, reason: "oauth_unconfigured" };
    this.loadDiskIds();

    const key = name.toLowerCase();
    const cached = this.memIds.get(key);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return { ok: true, id: cached.id };
    const negTs = this.negCacheIds.get(key);
    if (negTs && Date.now() - negTs < NEG_TTL_MS) return { ok: false, reason: "timeout" }; // 近期失败视为 timeout（负缓存期内）
    // IMP-04: 过期条目 stale 返回旧 id
    if (cached) return { ok: true, id: cached.id };

    try {
      await rateLimiter.acquire();
      const token = await oauthTokenManager.getToken();
      const params = new URLSearchParams();
      params.append("displayName[]", name);

      const response = await axios.get(
        `${config.oauthBaseUrl}/api/display-names/account-ids`,
        {
          params,
          headers: { Authorization: `Bearer ${token}`, "User-Agent": config.userAgent },
          timeout: config.httpTimeoutMs,
        }
      );
      const data = response.data as Record<string, string>;
      const id = data[name] ?? Object.values(data)[0] ?? null;
      if (id) {
        this.memIds.set(key, { id, ts: Date.now() });
        this.saveDiskIds();
        return { ok: true, id };
      }
      return { ok: false, reason: "not_found" }; // 请求成功但查无此名
    } catch (err: any) {
      const msg = err instanceof Error ? err.message : String(err);
      this.negCacheIds.set(key, Date.now());
      console.error(`[OAuth] 名字转ID失败: ${msg}`);
      if (err?.code === "ENOTFOUND" || err?.code === "EAI_AGAIN") return { ok: false, reason: "network" };
      if (err?.code === "ETIMEDOUT" || /timeout/i.test(msg)) return { ok: false, reason: "timeout" };
      return { ok: false, reason: "network" };
    }
  }

  // 玩家名 -> accountId（兼容包装：内部转调 resolveIdByNameEx）
  async resolveIdByName(name: string): Promise<string | null> {
    const r = await this.resolveIdByNameEx(name);
    return r.ok ? r.id : null;
  }

  // 旧实现保留为 _resolveIdByNameLegacy（不再被外部调用）
  private async _resolveIdByNameLegacy(name: string): Promise<string | null> {
    if (!isOAuthConfigured() || !name) return null;
    this.loadDiskIds();

    const key = name.toLowerCase();
    const cached = this.memIds.get(key);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.id;
    // IMP-02: 命中负缓存则直接返回 null（近期失败过）
    const negTs = this.negCacheIds.get(key);
    if (negTs && Date.now() - negTs < NEG_TTL_MS) return null;

    try {
      await rateLimiter.acquire();
      const token = await oauthTokenManager.getToken();
      const params = new URLSearchParams();
      params.append("displayName[]", name);

      const response = await axios.get(
        `${config.oauthBaseUrl}/api/display-names/account-ids`,
        {
          params,
          headers: { Authorization: `Bearer ${token}`, "User-Agent": config.userAgent },
          timeout: config.httpTimeoutMs, // 【B1】
        }
      );
      const data = response.data as Record<string, string>; // { name: accountId }
      const id = data[name] ?? Object.values(data)[0] ?? null;
      if (id) {
        this.memIds.set(key, { id, ts: Date.now() });
        this.saveDiskIds();
      }
      return id;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // IMP-02: 失败写负缓存（5 分钟内不再重试同一名字）
      this.negCacheIds.set(key, Date.now());
      console.error(`[OAuth] 名字转ID失败: ${msg}`);
      return null;
    }
  }
}

export const oauthAccountsApi = new OAuthAccountsApi();
