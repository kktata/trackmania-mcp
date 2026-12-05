// src/tools/club-maps.ts
// Tool: 查询 指定俱乐部活动(战役) 指定地图 的 官方地区榜，并定位某玩家成绩

import { z } from "zod";
import { clubsApi } from "../api/clubs.js";
import { leaderboardsApi } from "../api/leaderboards.js";
import { mapsApi } from "../api/maps.js";
import { oauthAccountsApi } from "../api/oauth-accounts.js";
import { initZoneHelper, getZoneId } from "../utils/zone-helper.js";
import { zoneResolver } from "../utils/zone-resolver.js";

export const ClubMapZoneLeaderboardSchema = z.object({
  club: z.string().describe("俱乐部名 或 数字 clubId"),
  campaign: z.string().describe("俱乐部活动(战役)名 或 数字 campaignId"),
  mapIndex: z.number().int().min(0).describe("地图索引(从 0 开始)"),
  zone: z.string().optional().describe("地区名，默认 China"),
  playerName: z.string().optional().describe("玩家显示名(与 accountId 二选一)"),
  accountId: z.string().optional().describe("玩家 accountId(与 playerName 二选一)"),
  maxRank: z.number().int().min(100).max(10000).default(100).describe("全球榜深查上限"),
});

function formatTime(ms: number): string {
  if (ms < 0) return "N/A";
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const ms2 = ms % 1000;
  return m + ":" + String(s).padStart(2, "0") + "." + String(ms2).padStart(3, "0");
}

function formatDelta(ms: number): string {
  const sign = ms < 0 ? "-" : "+";
  const abs = Math.abs(ms);
  const m = Math.floor(abs / 60000);
  const s = Math.floor((abs % 60000) / 1000);
  const ms2 = abs % 1000;
  return sign + m + ":" + String(s).padStart(2, "0") + "." + String(ms2).padStart(3, "0");
}

export async function getClubMapZoneLeaderboard(args: z.infer<typeof ClubMapZoneLeaderboardSchema>) {
  const clubId = await clubsApi.resolveClubId(args.club);
  if (!clubId) return { success: false, error: "未找到俱乐部: " + args.club };

  const campaignId = await clubsApi.resolveCampaignId(clubId, args.campaign);
  if (!campaignId) return { success: false, error: "未找到该俱乐部活动(战役): " + args.campaign };

  const detail = await clubsApi.getCampaignDetail(clubId, campaignId);
  if (!detail) return { success: false, error: "未获取到战役详情" };

  if (args.mapIndex < 0 || args.mapIndex >= detail.playlist.length) {
    return { success: false, error: "地图索引越界(0-" + (detail.playlist.length - 1) + ")" };
  }
  const mapUid = detail.playlist[args.mapIndex].mapUid;

  const zoneName = args.zone || "China";
  await initZoneHelper();
  const zoneId = getZoneId(zoneName);
  if (!zoneId) return { success: false, error: "未找到地区: " + zoneName };

  // 官方地区榜(Personal_Best + zoneId) 前 5
  const [zoneData, mapBrief] = await Promise.all([
    leaderboardsApi.getLeaderboard({ groupUid: "Personal_Best", mapUid, zoneId, onlyWorld: false }),
    mapsApi.getMapBrief(mapUid),
  ]);
  const zoneTop = zoneData.tops[0]?.top || [];
  const resolvedZoneName = zoneData.tops[0]?.zoneName || (await zoneResolver.resolve(zoneId));
  const zoneNameMap = await oauthAccountsApi.resolveNames(zoneTop.map((r) => r.accountId));
  // IMP-02: 失败标记（false=本轮请求过但失败，成绩照常返回）
  const failedIds = oauthAccountsApi.getLastFailedIds();

  // 解析目标玩家
  let accountId = args.accountId || null;
  if (!accountId && args.playerName) {
    const r = await oauthAccountsApi.resolveIdByNameEx(args.playerName);
    if (r.ok === false) {
      // IMP-07: 结构化错误
      const reasonMap: Record<string, string> = {
        not_found: `玩家名 "${args.playerName}" 不存在`,
        timeout: `名字解析请求超时（可重试）`,
        network: `网络错误导致名字解析失败（可重试）`,
        oauth_unconfigured: "未配置 OAuth，无法按名字查询",
      };
      return {
        success: false,
        error: reasonMap[r.reason],
        errorCategory: r.reason === "not_found" ? "input" : "transient",
        retryable: r.reason === "timeout" || r.reason === "network",
      };
    }
    accountId = r.id;
  }

  let player: any = null;
  if (accountId) {
    const found = await leaderboardsApi.findByAccount({
      groupUid: "Personal_Best",
      mapUid,
      accountId,
      maxRank: args.maxRank,
    });
    const nm = (await oauthAccountsApi.resolveNames([accountId]))[accountId] || args.playerName || null;
    const idx = zoneTop.findIndex((r) => r.accountId === accountId);
    const at = mapBrief ? mapBrief.authorTime : -1;
    player = {
      playerName: nm,
      zoneRank: idx >= 0 ? idx + 1 : null,
      globalRank: found.record ? found.record.position : null,
      score: found.record ? found.record.score : null,
      timeFormatted: found.record ? formatTime(found.record.score) : null,
      vsAuthor: (found.record && at >= 0) ? formatDelta(found.record.score - at) : null,
      beatAuthor: (found.record && at >= 0) ? found.record.score < at : null,
      zoneName: found.record ? found.record.zoneName : null,
      searchedUpTo: found.searchedUpTo,
      pagesFetched: found.pagesFetched,
    };
    if (args.accountId) player.accountId = accountId;
  }

  return {
    success: true,
    data: {
      clubId,
      campaignId,
      campaignName: detail.name,
      mapIndex: args.mapIndex,
      mapUid,
      mapName: mapBrief ? mapBrief.mapName : null,
      authorTime: mapBrief ? formatTime(mapBrief.authorTime) : null,
      authorMedal: mapBrief ? { time: formatTime(mapBrief.authorTime), score: mapBrief.authorTime } : null,
      goldTime: mapBrief ? formatTime(mapBrief.goldTime) : null,
      zone: zoneName,
      zoneId,
      resolvedZoneName,
      // IMP-03: 名字解析汇总（成绩数据不受影响）
      ...(failedIds.size > 0 ? {
        incomplete: true,
        incompleteDetail: { namesFailed: failedIds.size, namesTotal: zoneTop.length, note: "部分玩家名解析失败（nameResolved:false 的条目），成绩与排名数据完整" },
      } : {}),
      zoneTop5: zoneTop.map((r, i) => ({
        rank: i + 1,
        playerName: zoneNameMap[r.accountId] || null,
        nameResolved: failedIds.size === 0 ? undefined : !failedIds.has(r.accountId), // IMP-02
        timeFormatted: formatTime(r.score),
        zoneName: r.zoneName,
      })),
      player,
    },
  };
}