// src/tools/weekly-shorts.ts
// Weekly Shorts 相关 Tool 实现 (2 核心 + 2 发现)

import { z } from "zod";
import { campaignsApi } from "../api/campaigns.js";
import { leaderboardsApi } from "../api/leaderboards.js";
import { mapsApi } from "../api/maps.js";
import { oauthAccountsApi } from "../api/oauth-accounts.js";
import { initZoneHelper, getZoneId } from "../utils/zone-helper.js";
import { zoneResolver } from "../utils/zone-resolver.js";
import { formatTimes, formatTime, formatDelta } from "../utils/time-format.js";
import type { CampaignMap, LeaderboardEntry } from "../types/index.js";

// ============ Zod Schema 定义 ============

export const WeeklyShortsCurrentSchema = z.object({});

export const WeeklyShortsMapsSchema = z.object({
  // 【B2】unify name with get_weekly_shorts_zone_leaderboard -> weekOffset
  // 【B5】align max with index.ts JSON schema (200)
  weekOffset: z.number().int().min(0).max(200).default(0).describe("周偏移量（0=本周，1=上周，...）"),
  // legacy alias (deprecated)
  offset: z.number().int().min(0).max(200).optional().describe("[已废弃，请改用 weekOffset]"),
});

export const WeeklyShortsLeaderboardSchema = z.object({
  mapIndex: z.number().int().min(0).max(4).describe("地图索引（0-4，对应 5 张图的顺序）"),
  zone: z.string().describe("地区名称（如 China、France 等）"),
  length: z.number().int().min(1).max(5).default(5).describe("返回条数（地区榜固定 5，保留参数兼容）"),
  weekOffset: z.number().int().min(0).max(200).default(0).describe("周偏移（0=本周，1=上周…）"),
});

export const WeeklyShortsPlayerRecordSchema = z.object({
  mapIndex: z.number().int().min(0).max(4).describe("地图索引（0-4）"),
  accountId: z.string().uuid().optional().describe("玩家 Account ID (UUID)，与 playerName 二选一"),
  playerName: z.string().optional().describe("玩家显示名，与 accountId 二选一"),
  zone: z.string().optional().describe("可选：想看该玩家在指定地区的排名"),
  maxRank: z.number().int().min(100).max(10000).default(100)
    .describe("全球榜深查上限（默认 100，最大 10000；越大越慢）"),
  weekOffset: z.number().int().min(0).max(200).default(0).describe("周偏移（0=本周，1=上周…）"),
});

// ============ 辅助函数 ============


async function getCampaignAt(weekOffset = 0) {
  const campaign = await campaignsApi.getWeeklyShortsAt(weekOffset);
  if (!campaign) {
    throw new Error("未找到第 " + weekOffset + " 周前的 Weekly Shorts（可能超出历史）");
  }
  return campaign;
}

// 解析玩家标识：accountId 优先，其次 playerName
// IMP-07: 返回 {id} 或 {error} 结构化结果（区分"名字不存在"与"请求失败"）
async function resolveAccountIdEx(
  args: { accountId?: string; playerName?: string }
): Promise<{ id: string } | { error: string; reason: "not_found" | "timeout" | "oauth_unconfigured" | "network" }> {
  if (args.accountId) return { id: args.accountId };
  if (args.playerName) {
    const r = await oauthAccountsApi.resolveIdByNameEx(args.playerName);
    if (r.ok !== false) return { id: (r as any).id };
    const reasonMap: Record<string, string> = {
      not_found: `玩家名 "${args.playerName}" 不存在（Nadeo 显示名全局唯一，注意 30 天改名冷却）`,
      timeout: `名字解析请求超时（可重试；玩家名 "${args.playerName}"）`,
      network: `网络错误导致名字解析失败（可重试；玩家名 "${args.playerName}"）`,
      oauth_unconfigured: `未配置 OAuth（TM_OAUTH_CLIENT_ID/SECRET），无法按名字查询；请改用 accountId`,
    };
    return { error: reasonMap[r.reason], reason: r.reason };
  }
  return { error: "必须提供 accountId 或 playerName 之一", reason: "not_found" };
}

// ============ Tool 实现 ============

export async function getCurrentWeeklyShorts(args: z.infer<typeof WeeklyShortsCurrentSchema>) {
  const campaign = await getCampaignAt((args as any).weekOffset ?? 0);
  return {
    success: true,
    data: {
      name: campaign.name,
      seasonUid: campaign.seasonUid,
      week: campaign.week,
      year: campaign.year,
      startTime: formatTimes(campaign.startTimestamp, (args as any).timezoneOffset ?? 8).utc,
      startTimeLocal: formatTimes(campaign.startTimestamp, (args as any).timezoneOffset ?? 8).local,
      endTime: formatTimes(campaign.endTimestamp, (args as any).timezoneOffset ?? 8).utc,
      endTimeLocal: formatTimes(campaign.endTimestamp, (args as any).timezoneOffset ?? 8).local,
      timeTz: formatTimes(campaign.startTimestamp, (args as any).timezoneOffset ?? 8).tzLabel,
      maps: campaign.playlist.map((m, i) => ({
        index: i,
        mapUid: m.mapUid,
        position: m.position,
      })),
    },
  };
}

export async function getWeeklyShortsMaps(args: z.infer<typeof WeeklyShortsMapsSchema>) {
  // 【B2】prefer weekOffset, fall back to legacy offset
  const weekOffset = args.weekOffset ?? args.offset ?? 0;
  const campaign = await campaignsApi.getWeeklyShortsAt(weekOffset);
  if (!campaign) {
    return { success: false, error: "未找到指定周的 Weekly Shorts（weekOffset=" + weekOffset + "）" };
  }
  return {
    success: true,
    data: {
      name: campaign.name,
      seasonUid: campaign.seasonUid,
      week: campaign.week,
      year: campaign.year,
      maps: campaign.playlist.map((m, i) => ({
        index: i,
        mapUid: m.mapUid,
        position: m.position,
      })),
    },
  };
}

export async function getWeeklyShortsLeaderboard(args: z.infer<typeof WeeklyShortsLeaderboardSchema>) {
  const campaign = await getCampaignAt((args as any).weekOffset ?? 0);
  if (args.mapIndex >= campaign.playlist.length) {
    return { success: false, error: `地图索引超出范围（0-${campaign.playlist.length - 1}）` };
  }
  const map = campaign.playlist[args.mapIndex];

  await initZoneHelper();
  const zoneId = await getZoneId(args.zone);
  if (!zoneId) {
    return { success: false, error: `未找到地区 "${args.zone}"` };
  }

  const [data, mapBrief] = await Promise.all([
    leaderboardsApi.getLeaderboard({
      groupUid: campaign.seasonUid,
      mapUid: map.mapUid,
      zoneId,
      onlyWorld: false,
    }),
    mapsApi.getMapBrief(map.mapUid),
  ]);
  const tops = data.tops[0]?.top || [];
  const names = await oauthAccountsApi.resolveNames(tops.map((r) => r.accountId));
  // IMP-02: 区分"未请求"与"请求失败"，失败标记 nameResolved:false（成绩数据照常返回）
  const failedIds = oauthAccountsApi.getLastFailedIds();

  const resolvedZoneName = data.tops[0]?.zoneName || (await zoneResolver.resolve(zoneId));
  const at = mapBrief?.authorTime ?? -1;

  return {
    success: true,
    data: {
      mapUid: map.mapUid,
      mapName: mapBrief?.mapName ?? null,
      mapIndex: args.mapIndex,
      authorTime: at >= 0 ? formatTime(at) : null,
      goldTime: mapBrief ? formatTime(mapBrief.goldTime) : null,
      mapType: mapBrief?.mapType ?? null,
      collectionName: mapBrief?.collectionName ?? null,
      seasonUid: campaign.seasonUid,
      seasonName: campaign.name,
      zone: args.zone,
      zoneId,
      resolvedZoneName,
      isZoneLeaderboard: true,
      // IMP-03: 名字解析汇总（成绩数据不受影响）
      ...(failedIds.size > 0 ? {
        incomplete: true,
        incompleteDetail: { namesFailed: failedIds.size, namesTotal: tops.length, note: "部分玩家名解析失败（nameResolved:false 的条目），成绩与排名数据完整" },
      } : {}),
      records: tops.map((r, i) => ({
        rank: i + 1,
        accountId: r.accountId,
        playerName: names[r.accountId] ?? null,
        nameResolved: failedIds.size === 0 ? undefined : !failedIds.has(r.accountId), // IMP-02: false=本轮请求过但失败(可重试); undefined=全成功不显示
        score: r.score,
        timeFormatted: formatTime(r.score),
        vsAuthor: at >= 0 && r.score >= 0 ? formatDelta(r.score - at) : null,
        beatAuthor: at >= 0 && r.score >= 0 ? r.score < at : null,
        zoneId: r.zoneId,
        zoneName: r.zoneName,
        timestamp: formatTimes(r.timestamp, (args as any).timezoneOffset ?? 8).utc,
        timestampLocal: formatTimes(r.timestamp, (args as any).timezoneOffset ?? 8).local,
      })),
    },
  };
}

export async function getWeeklyShortsPlayerRecord(args: z.infer<typeof WeeklyShortsPlayerRecordSchema>) {
  const campaign = await getCampaignAt((args as any).weekOffset ?? 0);
  if (args.mapIndex >= campaign.playlist.length) {
    return { success: false, error: `地图索引超出范围（0-${campaign.playlist.length - 1}）` };
  }
  const map = campaign.playlist[args.mapIndex];

  // 解析 accountId：accountId 与 playerName 二选一
  const idRes = await resolveAccountIdEx(args);
  if ("error" in idRes) {
    // IMP-07: 结构化错误（not_found 无需重试 / timeout|network 可重试）
    return {
      success: false,
      error: idRes.error,
      errorCategory: idRes.reason === "not_found" ? "input" : "transient",
      retryable: idRes.reason === "timeout" || idRes.reason === "network",
    };
  }
  const resolvedAccountId = idRes.id;

  const [found, mapBrief, names] = await Promise.all([
    leaderboardsApi.findByAccount({
      groupUid: campaign.seasonUid,
      mapUid: map.mapUid,
      accountId: resolvedAccountId,
      maxRank: args.maxRank,
    }),
    mapsApi.getMapBrief(map.mapUid),
    oauthAccountsApi.resolveNames([resolvedAccountId]),
  ]);
  const { record, pagesFetched, searchedUpTo } = found;
  if (!record) {
    return {
      success: false,
      error: `该玩家未在全球榜前 ${searchedUpTo} 名中（已扫描 ${pagesFetched} 页）${found.suggestionMaxRank ? `；${found.note}` : ""}`,
    };
  }

  let zoneRank: number | null = null;
  let zoneName: string | null = null;
  if (args.zone) {
    await initZoneHelper();
    const zoneId = await getZoneId(args.zone);
    if (zoneId) {
      const zoneTops = await leaderboardsApi.getZoneTop5(campaign.seasonUid, map.mapUid, zoneId);
      const zoneRecord = zoneTops.find((r) => r.accountId === resolvedAccountId);
      if (zoneRecord) {
        zoneRank = zoneRecord.position;
        zoneName = zoneRecord.zoneName;
      }
    }
  }

  const at = mapBrief?.authorTime ?? -1;

  return {
    success: true,
    data: {
      mapUid: map.mapUid,
      mapName: mapBrief?.mapName ?? null,
      mapIndex: args.mapIndex,
      authorTime: at >= 0 ? formatTime(at) : null,
      goldTime: mapBrief ? formatTime(mapBrief.goldTime) : null,
      mapType: mapBrief?.mapType ?? null,
      collectionName: mapBrief?.collectionName ?? null,
      seasonUid: campaign.seasonUid,
      seasonName: campaign.name,
      accountId: resolvedAccountId,
      playerName: names[resolvedAccountId] ?? args.playerName ?? null,
      globalRank: record.position,
      globalScore: record.score,
      globalTimeFormatted: formatTime(record.score),
      vsAuthor: at >= 0 && record.score >= 0 ? formatDelta(record.score - at) : null,
      beatAuthor: at >= 0 && record.score >= 0 ? record.score < at : null,
      zoneRank,
      zoneName,
      searchedUpTo,
      pagesFetched,
      timestamp: formatTimes(record.timestamp, (args as any).timezoneOffset ?? 8).utc,
      timestampLocal: formatTimes(record.timestamp, (args as any).timezoneOffset ?? 8).local,
      timestampTz: formatTimes(record.timestamp, (args as any).timezoneOffset ?? 8).tzLabel,
    },
  };
}
