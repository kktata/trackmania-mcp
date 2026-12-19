// src/api/leaderboards.ts
// ���а��ѯ (zoneId / onlyWorld / ��ҳ)

import { apiClient } from "./client.js";
import type { LeaderboardResponse, LeaderboardEntry, GetLeaderboardOptions } from "../types/index.js";

// 深查相关类型
export interface FindRecordOptions {
  groupUid: string;
  mapUid: string;
  accountId: string;
  maxRank?: number;   // 深查上限，默认 100，最大 10000
  pageSize?: number;  // 页大小，默认 100（API 上限）
}

export interface FindRecordResult {
  record: LeaderboardEntry | null;
  pagesFetched: number;
  searchedUpTo: number;
  /** IMP-09: 未命中时的建议深查上限（已扫页缓存存在时给出） */
  suggestionMaxRank?: number;
  note?: string;
}

const MAX_READABLE_RANK = 10000;

export class LeaderboardsApi {
  async getLeaderboard(options: GetLeaderboardOptions): Promise<LeaderboardResponse> {
    const params: Record<string, string | number | boolean> = {
      length: Math.min(options.length || 50, 100),
      offset: options.offset || 0,
    };

    if (options.zoneId && !options.onlyWorld) {
      params.zoneId = options.zoneId;
      // ע�⣺�� zoneId ʱֻ�ܷ���ǰ 5��length/offset ��Ч
    } else {
      params.onlyWorld = true;
    }

    const response = await apiClient.live.get<LeaderboardResponse>(
      `/token/leaderboard/group/${encodeURIComponent(options.groupUid)}/map/${encodeURIComponent(options.mapUid)}/top`,
      { params }
    );

    return response.data;
  }

  // ��ȡָ������ǰ 5 (�ڲ���)
  async getZoneTop5(groupUid: string, mapUid: string, zoneId: string): Promise<LeaderboardEntry[]> {
    const data = await this.getLeaderboard({
      groupUid,
      mapUid,
      zoneId,
      onlyWorld: false,
    });
    return data.tops[0]?.top || [];
  }

  // ��ȡȫ���ǰ N (�ڲ���)
  async getWorldTopN(groupUid: string, mapUid: string, n = 100): Promise<LeaderboardEntry[]> {
    const data = await this.getLeaderboard({
      groupUid,
      mapUid,
      onlyWorld: true,
      length: Math.min(n, 100),
    });
    return data.tops[0]?.top || [];
  }

  // ============ IMP-09: 全球榜页级缓存 ============
  // key: groupUid|mapUid|pageSize|offset -> { entries, ts }  TTL 10 分钟
  // 效益: maxRank 递增重试时已扫页命中（不再从第 1 页重扫）；同会话多玩家反查共享
  private pageCache = new Map<string, { entries: LeaderboardEntry[]; ts: number; reachedEnd: boolean }>();
  private readonly PAGE_CACHE_TTL = 10 * 60 * 1000;

  private pageKey(groupUid: string, mapUid: string, pageSize: number, offset: number): string {
    return `${groupUid}|${mapUid}|${pageSize}|${offset}`;
  }

  private getCachedPage(key: string): { entries: LeaderboardEntry[]; reachedEnd: boolean } | null {
    const hit = this.pageCache.get(key);
    if (hit && Date.now() - hit.ts < this.PAGE_CACHE_TTL) return { entries: hit.entries, reachedEnd: hit.reachedEnd };
    return null;
  }

  // 已扫描的最大 offset（供建议 maxRank 提示用）
  private scannedMaxOffset = new Map<string, number>(); // groupUid|mapUid|pageSize -> maxOffset

  // 深查：全球榜分页扫描，按 accountId 查找（最多前 10000 名）
  async findByAccount(options: FindRecordOptions): Promise<FindRecordResult> {
    const pageSize = Math.min(options.pageSize ?? 100, 100);
    const limit = Math.min(Math.max(options.maxRank ?? 100, pageSize), MAX_READABLE_RANK);

    let pagesFetched = 0;
    let searchedUpTo = 0;

    const scanKey = `${options.groupUid}|${options.mapUid}|${pageSize}`;
    for (let offset = 0; offset < limit; offset += pageSize) {
      // IMP-09: 先查页级缓存（命中则零网络请求）
      const key = this.pageKey(options.groupUid, options.mapUid, pageSize, offset);
      const cached = this.getCachedPage(key);
      let top: LeaderboardEntry[];

      if (cached) {
        top = cached.entries;
        // 命中缓存不计入 pagesFetched（区分真实网络请求）
      } else {
        const data = await this.fetchWorldPageWithRetry(options.groupUid, options.mapUid, pageSize, offset);
        pagesFetched++;
        top = data.tops[0]?.top || [];
        const reachedEnd = top.length < pageSize;
        this.pageCache.set(key, { entries: top, ts: Date.now(), reachedEnd });
        // 记录已扫描边界（供建议 maxRank）
        const prevMax = this.scannedMaxOffset.get(scanKey) ?? -1;
        this.scannedMaxOffset.set(scanKey, Math.max(prevMax, offset));
      }
      searchedUpTo = offset + top.length;

      const hit = top.find((e) => e.accountId === options.accountId);
      if (hit) return { record: hit, pagesFetched, searchedUpTo };

      if (cached?.reachedEnd || top.length < pageSize) break; // 榜单到底，提前退出
    }

    // IMP-09: 未命中时附建议 maxRank（下次直接从已扫位置继续）
    const scanned = this.scannedMaxOffset.get(scanKey);
    const suggestion = scanned !== undefined && scanned >= 0
      ? { suggestionMaxRank: Math.min((scanned + pageSize) * 2, MAX_READABLE_RANK), note: `IMP-09: 已扫至第 ${searchedUpTo} 名（带缓存），建议下次传 maxRank=${Math.min((scanned + pageSize) * 2, MAX_READABLE_RANK)}` }
      : undefined;

    return { record: null, pagesFetched, searchedUpTo, ...(suggestion ?? {}) };
  }

  // 单页请求带轻量重试（最多 2 次）
  private async fetchWorldPageWithRetry(
    groupUid: string,
    mapUid: string,
    length: number,
    offset: number,
    attempts = 2
  ): Promise<LeaderboardResponse> {
    let lastError: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        return await this.getLeaderboard({ groupUid, mapUid, onlyWorld: true, length, offset });
      } catch (error) {
        lastError = error;
        if (i < attempts - 1) await new Promise((r) => setTimeout(r, 500));
      }
    }
    throw lastError;
  }
}

export const leaderboardsApi = new LeaderboardsApi();
