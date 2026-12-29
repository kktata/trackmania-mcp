// src/api/campaigns.ts
// Weekly Shorts / Seasonal / WeeklyGrands 获取

import { apiClient } from "./client.js";
import { config } from "../config/env.js";
import type { Campaign, CampaignsResponse, CampaignMap } from "../types/index.js";

export class CampaignsApi {
  // 获取当前 Weekly Shorts (最新一周)
  async getWeeklyShorts(): Promise<Campaign | null> {
    const response = await apiClient.live.get<CampaignsResponse>(
      "/campaign/weekly-shorts",
      { params: { length: 1, offset: 0 } }
    );
    return response.data.campaignList[0] || null;
  }

  // getWeeklyShortsAt: 指定偏移(0=本周,1=上周)，高效取 1 周
  async getWeeklyShortsAt(weekOffset = 0): Promise<Campaign | null> {
    const response = await apiClient.live.get<CampaignsResponse>(
      "/campaign/weekly-shorts",
      { params: { length: 1, offset: weekOffset } }
    );
    return response.data.campaignList[0] || null;
  }

  // 获取 Weekly Shorts 历史 (可分页)
  async getAllWeeklyShorts(length = 10, offset = 0): Promise<Campaign[]> {
    const response = await apiClient.live.get<CampaignsResponse>(
      "/campaign/weekly-shorts",
      // 【B4】bulk fetch -> long timeout
      { params: { length, offset }, timeout: config.httpTimeoutLongMs }
    );
    return response.data.campaignList;
  }

  // 获取当前 Weekly Shorts 的 5 张图
  async getCurrentWeeklyShortsMaps(): Promise<CampaignMap[]> {
    const campaign = await this.getWeeklyShorts();
    return campaign?.playlist || [];
  }

  // 获取赛季活动 (Seasonal campaigns v2)
  async getSeasonalCampaigns(length = 10, offset = 0): Promise<Campaign[]> {
    const response = await apiClient.live.get<CampaignsResponse>(
      "/campaign/official",
      { params: { length, offset } }
    );
    return response.data.campaignList;
  }

  // 获取指定赛季的地图列表
  async getCampaignMaps(seasonUid: string): Promise<CampaignMap[]> {
    const campaign = await this.getSeasonalCampaignByUid(seasonUid);
    return campaign?.playlist || [];
  }

  // 【C 方案】按 seasonUid 取完整赛季对象（含 name，用于把 UUID 还原成人话）
  // IMP-08: 加 seasonUid->Campaign 缓存（TTL 10 分钟），避免每次拉 50 条列表再 find
  private campaignCache = new Map<string, { campaign: Campaign; ts: number }>();
  private readonly CAMPAIGN_CACHE_TTL = 10 * 60 * 1000;

  async getSeasonalCampaignByUid(seasonUid: string): Promise<Campaign | null> {
    const hit = this.campaignCache.get(seasonUid);
    if (hit && Date.now() - hit.ts < this.CAMPAIGN_CACHE_TTL) return hit.campaign;

    const campaigns = await this.getSeasonalCampaigns(50, 0);
    const found = campaigns.find((c) => c.seasonUid === seasonUid) || null;
    if (found) this.campaignCache.set(seasonUid, { campaign: found, ts: Date.now() });
    return found;
  }

  // 获取 Weekly Grands
  async getWeeklyGrands(length = 10, offset = 0): Promise<Campaign[]> {
    const response = await apiClient.live.get<CampaignsResponse>(
      "/campaign/weekly-grands",
      { params: { length, offset } }
    );
    return response.data.campaignList;
  }

  // getWeeklyGrandsAt: 指定全局序号偏移(0=最新一期)，高效取 1 条
  async getWeeklyGrandsAt(grandOffset = 0): Promise<Campaign | null> {
    const response = await apiClient.live.get<CampaignsResponse>(
      "/campaign/weekly-grands",
      { params: { length: 1, offset: grandOffset } }
    );
    return response.data.campaignList[0] || null;
  }
}

export const campaignsApi = new CampaignsApi();
