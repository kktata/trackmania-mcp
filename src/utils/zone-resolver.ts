// src/utils/zone-resolver.ts
// 【C 方案】zoneId -> 地区名 解析器
// 全量拉取 /zones 一次，建立 zoneId->name 映射，落盘缓存 7 天

import fs from "node:fs";
import path from "node:path";
import { zonesApi } from "../api/zones.js";
import { config } from "../config/env.js";

// 【P-b】use config.cacheDir instead of process.cwd()
const CACHE_DIR = config.cacheDir;
const CACHE_FILE = path.join(CACHE_DIR, "zones.json");
const TTL_MS = 7 * 24 * 3600 * 1000; // 7 天

class ZoneResolver {
  private map = new Map<string, string>();
  private loading: Promise<void> | null = null;

  async ensureLoaded(): Promise<void> {
    if (this.map.size > 0) return;
    if (this.loading) return this.loading;

    this.loading = (async () => {
      // 1. 先尝试磁盘缓存
      try {
        const raw = fs.readFileSync(CACHE_FILE, "utf-8");
        const data = JSON.parse(raw) as { timestamp: number; zones: Record<string, string> };
        if (Date.now() - data.timestamp < TTL_MS && data.zones && Object.keys(data.zones).length > 0) {
          for (const [k, v] of Object.entries(data.zones)) this.map.set(k, v);
          return;
        }
      } catch {
        // 缓存不存在或损坏，忽略
      }

      // 2. 从 API 拉取全量地区
      const zones = await zonesApi.getAllZones();
      for (const z of zones) this.map.set(z.zoneId, z.name);

      // 3. 写回磁盘缓存
      try {
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        fs.writeFileSync(
          CACHE_FILE,
          JSON.stringify({ timestamp: Date.now(), zones: Object.fromEntries(this.map) })
        );
      } catch (err) {
        // IMP-05: 静默失败改为可观测（节流 60s）
        const now = Date.now();
        if (!(globalThis as any).__lastZoneCacheErr || now - (globalThis as any).__lastZoneCacheErr > 60_000) {
          (globalThis as any).__lastZoneCacheErr = now;
          const msg = err instanceof Error ? err.message : String(err);
          console.error(`[cache] zones.json 写入失败 path=${CACHE_FILE} reason=${msg}`);
        }
      }
    })();

    return this.loading;
  }

  // 把 zoneId 解析成地区名；失败则原样返回 zoneId（兜底）
  async resolve(zoneId: string): Promise<string> {
    try {
      await this.ensureLoaded();
      return this.map.get(zoneId) ?? zoneId;
    } catch {
      return zoneId;
    }
  }

  get size(): number {
    return this.map.size;
  }
}

export const zoneResolver = new ZoneResolver();
