// src/api/maps.ts
// 地图信息查询：mapUid -> { name, authorTime, goldTime, mapType, collectionName }

import { apiClient } from "./client.js";

export interface MapInfo {
  uid: string;
  mapId: string;
  name: string;
  author: string;
  authorTime: number;
  goldTime: number;
  silverTime: number;
  bronzeTime: number;
  mapType: string;
  collectionName: string;
}

export interface MapBrief {
  mapName: string;
  authorTime: number;
  goldTime: number;
  mapType: string;
  collectionName: string;
}

// 清理 Trackmania 颜色/样式格式码：$xxx(3位16进制) 或 $字母
export function stripFormatting(name: string): string {
  return name.replace(/\$[0-9a-fA-F]{3}|\$[a-zA-Z]/g, "").trim();
}

export class MapsApi {
  // 批量按 mapUid 取地图信息
  async getMapInfoByUids(uids: string[]): Promise<MapInfo[]> {
    if (uids.length === 0) return [];
    const response = await apiClient.live.get<{ mapList: MapInfo[]; itemCount: number }>(
      "/token/map/get-multiple",
      { params: { mapUidList: uids.join(",") } }
    );
    return response.data.mapList || [];
  }

  // 单个 mapUid -> 关键信息（name 已清理格式码）
  async getMapBrief(mapUid: string): Promise<MapBrief | null> {
    const list = await this.getMapInfoByUids([mapUid]);
    const m = list.find((x) => x.uid === mapUid);
    if (!m) return null;
    return {
      mapName: stripFormatting(m.name),
      authorTime: m.authorTime,
      goldTime: m.goldTime,
      mapType: m.mapType,
      collectionName: m.collectionName,
    };
  }
}

export const mapsApi = new MapsApi();
