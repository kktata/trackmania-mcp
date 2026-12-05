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

  // 深查：全球榜分页扫描，按 accountId 查找（最多前 10000 名）
  async findByAccount(options: FindRecordOptions): Promise<FindRecordResult> {
    const pageSize = Math.min(options.pageSize ?? 100, 100);
    const limit = Math.min(Math.max(options.maxRank ?? 100, pageSize), MAX_READABLE_RANK);

    let pagesFetched = 0;
    let searchedUpTo = 0;

    for (let offset = 0; offset < limit; offset += pageSize) {
      const data = await this.fetchWorldPageWithRetry(
        options.groupUid,
        options.mapUid,
        pageSize,
        offset
      );
      pagesFetched++;
      const top = data.tops[0]?.top || [];
      searchedUpTo = offset + top.length;

      const hit = top.find((e) => e.accountId === options.accountId);
      if (hit) return { record: hit, pagesFetched, searchedUpTo };

      if (top.length < pageSize) break; // 榜单到底，提前退出
    }

    return { record: null, pagesFetched, searchedUpTo };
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
