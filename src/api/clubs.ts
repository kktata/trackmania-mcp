// src/api/clubs.ts
// 俱乐部相关：club 名->id、campaign 名->id、campaign 详情

import { apiClient } from "./client.js";

export interface ClubBrief {
  id: number;
  name: string;
  tag?: string;
}

export interface ClubActivity {
  id: number;
  name: string;
  activityType: string;
  campaignId: number;
}

export interface ClubCampaignDetail {
  campaignId: number;
  name: string;
  leaderboardGroupUid: string;
  playlist: { mapUid: string; position: number }[];
}

export class ClubsApi {
  // 俱乐部名或数字ID -> clubId
  async resolveClubId(nameOrId: string): Promise<number | null> {
    const s = (nameOrId || "").trim();
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    const r = await apiClient.live.get("/token/club", { params: { name: s, length: 50, offset: 0 } });
    const list: ClubBrief[] = r.data.clubList || [];
    if (list.length === 0) return null;
    const exact = list.find((c) => (c.name || "").toLowerCase() === s.toLowerCase());
    return (exact || list[0]).id;
  }

  // 俱乐部活动(战役)名或数字ID -> campaignId
  async resolveCampaignId(clubId: number, nameOrId: string): Promise<number | null> {
    const s = (nameOrId || "").trim();
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    const r = await apiClient.live.get(
      "/token/club/" + clubId + "/activity",
      { params: { length: 50, offset: 0, active: true } }
    );
    const list: ClubActivity[] = r.data.activityList || [];
    const hit = list.find(
      (a) => a.activityType === "campaign" && (a.name || "").toLowerCase().includes(s.toLowerCase())
    );
    return hit ? hit.campaignId : null;
  }

  // 战役详情（含 leaderboardGroupUid 与地图列表）
  async getCampaignDetail(clubId: number, campaignId: number): Promise<ClubCampaignDetail | null> {
    const r = await apiClient.live.get("/token/club/" + clubId + "/campaign/" + campaignId);
    const camp = r.data.campaign;
    if (!camp) return null;
    return {
      campaignId,
      name: camp.name,
      leaderboardGroupUid: camp.leaderboardGroupUid || camp.seasonUid,
      playlist: (camp.playlist || []).map((m: any) => ({ mapUid: m.mapUid, position: m.position })),
    };
  }
}

export const clubsApi = new ClubsApi();