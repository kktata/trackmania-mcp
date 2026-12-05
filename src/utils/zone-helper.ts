// src/utils/zone-helper.ts
// 通用地区名→zoneId 工具函数 (供 Tool 层直接调用)

import { zonesApi } from "../api/zones.js";

let commonZonesCache: Record<string, string> = {};
let initialized = false;

export async function initZoneHelper(): Promise<void> {
  if (initialized) return;
  commonZonesCache = await zonesApi.getCommonZones();
  initialized = true;
}

export function getZoneId(name: string): string | undefined {
  if (!initialized) {
    // 懒初始化：首次调用时同步初始化（工具层建议先 await initZoneHelper()）
    console.warn("zone-helper: 首次调用前建议 await initZoneHelper()");
  }
  // 直接匹配常用地区
  if (commonZonesCache[name]) return commonZonesCache[name];
  // 模糊匹配
  const keys = Object.keys(commonZonesCache);
  const match = keys.find((k) => k.toLowerCase().includes(name.toLowerCase()));
  return match ? commonZonesCache[match] : undefined;
}

export function getAllCommonZones(): Record<string, string> {
  return { ...commonZonesCache };
}
