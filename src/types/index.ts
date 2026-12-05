// src/types/index.ts
// 所有接口响应 TypeScript 类型定义

export interface Zone {
  zoneId: string;
  name: string;
  parentId: string;
  icon: string;
  timestamp: string;
}

export interface CampaignMap {
  id: number;
  position: number;
  mapUid: string;
}

export interface Campaign {
  id: number;
  seasonUid: string;
  name: string;
  useCase: number;
  clubId: number;
  startTimestamp: number;
  endTimestamp: number;
  rankingSentTimestamp: number | null;
  year: number;
  week: number;
  day: number;
  monthYear: number;
  month: number;
  monthDay: number;
  playlist: CampaignMap[];
  editionTimestamp: number;
}

export interface CampaignsResponse {
  itemCount: number;
  campaignList: Campaign[];
  nextRequestTimestamp: number;
  relativeNextRequest: number;
}

export interface LeaderboardEntry {
  accountId: string;
  zoneId: string;
  zoneName: string;
  position: number;
  score: number;
  timestamp: number;
}

export interface LeaderboardTop {
  zoneId: string;
  zoneName: string;
  top: LeaderboardEntry[];
}

export interface LeaderboardResponse {
  groupUid: string;
  mapUid: string;
  tops: LeaderboardTop[];
}

export interface PlayerRecord {
  accountId: string;
  mapUid: string;
  score: number;
  position: number;
  zoneId: string;
  zoneName: string;
  timestamp: number;
}

export interface GetLeaderboardOptions {
  groupUid: string;
  mapUid: string;
  zoneId?: string;
  onlyWorld?: boolean;
  length?: number;
  offset?: number;
}
