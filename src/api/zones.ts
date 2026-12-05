// src/api/zones.ts
// /zones 请求 + 名称→ID 映射

import { apiClient } from "./client.js";
import type { Zone } from "../types/index.js";

export class ZonesApi {
  private zonesCache: Zone[] | null = null;
  private cacheTime = 0;
  private readonly CACHE_TTL = 3600000; // 1 小时

  async getAllZones(): Promise<Zone[]> {
    const now = Date.now();
    if (this.zonesCache && now - this.cacheTime < this.CACHE_TTL) {
      return this.zonesCache;
    }

    const response = await apiClient.core.get<Zone[]>("/zones/");
    this.zonesCache = response.data;
    this.cacheTime = now;
    return this.zonesCache;
  }

  // 按名称查找 zoneId (支持模糊匹配)
  async findZoneIdByName(name: string): Promise<string | null> {
    const zones = await this.getAllZones();
    const lowerName = name.toLowerCase();
    const zone = zones.find(
      (z) =>
        z.name.toLowerCase().includes(lowerName) ||
        z.zoneId.toLowerCase().includes(lowerName)
    );
    return zone?.zoneId || null;
  }

  // 获取常用的地区映射 (缓存)
  private commonZonesCache: Record<string, string> = {};

  async getCommonZones(): Promise<Record<string, string>> {
    if (Object.keys(this.commonZonesCache).length > 0) {
      return this.commonZonesCache;
    }

    const zones = await this.getAllZones();
    const targets = [
      "World",
      "Mainland China",
      "Europe",
      "Asia",
      "North America",
      "France",
      "Germany",
      "United States",
      "United Kingdom",
      "Russia",
      "Brazil",
      "Japan",
      "Korea",
      "Taiwan",
      "Hong Kong",
    ];

    for (const target of targets) {
      const zone = zones.find((z) => z.name.toLowerCase() === target.toLowerCase());
      if (zone) this.commonZonesCache[target] = zone.zoneId;
    }

    return this.commonZonesCache;
  }
}

export const zonesApi = new ZonesApi();
