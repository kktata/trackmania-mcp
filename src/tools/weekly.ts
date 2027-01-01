// src/tools/weekly.ts — Weekly Shorts/Grands 统一 Tool（series 参数分发）

import { z } from "zod";
import { campaignsApi } from "../api/campaigns.js";
import { leaderboardsApi } from "../api/leaderboards.js";
import { mapsApi } from "../api/maps.js";
import { oauthAccountsApi } from "../api/oauth-accounts.js";
import { initZoneHelper, getZoneId } from "../utils/zone-helper.js";
import { zoneResolver } from "../utils/zone-resolver.js";
import { formatTimes, formatTime, formatDelta } from "../utils/time-format.js";
import type { Campaign, CampaignMap } from "../types/index.js";

// ============ Zod Schema 定义（4 个导出，series 默认 "shorts"） ============

export const WeeklyCurrentSchema = z.object({ series: z.enum(["shorts","grands"]).default("shorts").describe("系列：shorts（每周5图）或 grands（每周1图），默认 shorts"), weekOffset: z.number().int().min(0).max(200).default(0).describe("偏移：shorts=日历周偏移（0=本周）；grands=全局序号偏移（0=最新一期）"), timezoneOffset: z.number().int().min(-12).max(14).default(8).describe("时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示") });

export const WeeklyMapsSchema = z.object({ series: z.enum(["shorts","grands"]).default("shorts").describe("系列：shorts 或 grands，默认 shorts"), weekOffset: z.number().int().min(0).max(200).default(0).describe("偏移：shorts=日历周偏移；grands=全局序号偏移（0=最新一期）"), timezoneOffset: z.number().int().min(-12).max(14).default(8).describe("时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示") });

export const WeeklyZoneLeaderboardSchema = z.object({ series: z.enum(["shorts","grands"]).default("shorts").describe("系列：shorts 或 grands，默认 shorts"), weekOffset: z.number().int().min(0).max(200).default(0).describe("偏移：shorts=日历周偏移（0=本周）；grands=全局序号偏移（0=最新一期）"), mapIndex: z.number().int().min(0).max(4).optional().describe("地图索引：shorts 必填（0-4）；grands 省略或 0"), zone: z.string().describe("地区名（如 China、France）"), length: z.number().int().min(1).max(5).default(5).describe("返回条数（地区榜固定 5，兼容保留）"), timezoneOffset: z.number().int().min(-12).max(14).default(8).describe("时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示") });

export const WeeklyPlayerRecordSchema = z.object({ series: z.enum(["shorts","grands"]).default("shorts").describe("系列：shorts 或 grands，默认 shorts"), weekOffset: z.number().int().min(0).max(200).default(0).describe("偏移：shorts=日历周偏移；grands=全局序号偏移（0=最新一期）"), mapIndex: z.number().int().min(0).max(4).optional().describe("地图索引：shorts 必填（0-4）；grands 省略或 0"), accountId: z.string().uuid().optional().describe("玩家 Account ID (UUID)，与 playerName 二选一"), playerName: z.string().optional().describe("玩家显示名，与 accountId 二选一"), zone: z.string().optional().describe("可选：查看该玩家在此地区的排名"), maxRank: z.number().int().min(100).max(10000).default(100).describe("全球榜深查上限（100-10000，越大越慢）"), timezoneOffset: z.number().int().min(-12).max(14).default(8).describe("时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示") });

// ============ 内部辅助函数（不导出） ============

// 按 series 取对应 campaign：shorts -> getWeeklyShortsAt，grands -> getWeeklyGrandsAt
// 找不到时 throw（getWeeklyMaps 用 try/catch 转结构化错误，其余直接抛给上层）
async function getWeeklyCampaignAt(series: "shorts" | "grands", offset: number) {
  const campaign = series === "grands"
    ? await campaignsApi.getWeeklyGrandsAt(offset)
    : await campaignsApi.getWeeklyShortsAt(offset);
  if (!campaign) throw new Error("未找到偏移 " + offset + " 的 Weekly " + (series === "grands" ? "Grands" : "Shorts") + "（可能超出历史）");
  return campaign;
}

// 选图：grands 每期仅 1 张（mapIndex 只能省略或为 0）；shorts 需要 mapIndex（0-4）
function pickWeeklyMap(campaign: Campaign, series: "shorts" | "grands", mapIndex?: number): { map: CampaignMap; index: number } | { error: string } {
  if (series === "grands") {
    if (mapIndex !== undefined && mapIndex !== 0) return { error: "grands 每期仅 1 张图，mapIndex 只能省略或为 0" };
    return { map: campaign.playlist[0], index: 0 };
  }
  if (mapIndex === undefined) return { error: "shorts 需要 mapIndex（0-4）" };
  if (mapIndex >= campaign.playlist.length) return { error: "地图索引超出范围（0-" + (campaign.playlist.length - 1) + "）" };
  return { map: campaign.playlist[mapIndex], index: mapIndex };
}

// 解析玩家标识：accountId 优先，其次 playerName（自 weekly-shorts.ts 逐字复制）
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

// ============ Tool 实现（本步：getWeeklyCurrent / getWeeklyMaps） ============

export async function getWeeklyCurrent(args: z.infer<typeof WeeklyCurrentSchema>) {
  const series = args.series ?? "shorts";
  const campaign = await getWeeklyCampaignAt(series, args.weekOffset ?? 0);
  return {
    success: true,
    data: {
      series, // 新增字段：标明本期来自哪个系列（shorts/grands）
      // grands 额外字段：grandName（本期 Grands 名）/ calendarWeek（日历周）
      ...(series === "grands" ? { grandName: campaign.name, calendarWeek: campaign.week } : {}),
      name: campaign.name,
      seasonUid: campaign.seasonUid,
      week: campaign.week,
      year: campaign.year,
      startTime: formatTimes(campaign.startTimestamp, args.timezoneOffset ?? 8).utc,
      startTimeLocal: formatTimes(campaign.startTimestamp, args.timezoneOffset ?? 8).local,
      endTime: formatTimes(campaign.endTimestamp, args.timezoneOffset ?? 8).utc,
      endTimeLocal: formatTimes(campaign.endTimestamp, args.timezoneOffset ?? 8).local,
      timeTz: formatTimes(campaign.startTimestamp, args.timezoneOffset ?? 8).tzLabel,
      maps: campaign.playlist.map((m, i) => ({
        index: i,
        mapUid: m.mapUid,
        position: m.position,
      })),
    },
  };
}

export async function getWeeklyMaps(args: z.infer<typeof WeeklyMapsSchema>) {
  const series = args.series ?? "shorts";
  const weekOffset = args.weekOffset ?? 0;
  try {
    const campaign = await getWeeklyCampaignAt(series, weekOffset);
    return {
      success: true,
      data: {
        series,
        ...(series === "grands" ? { grandName: campaign.name, calendarWeek: campaign.week } : {}),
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
  } catch (e) {
    // getWeeklyCampaignAt 对"超出历史"的偏移会 throw，这里转成结构化错误返回
    return { success: false, error: (e as Error).message };
  }
}

export async function getWeeklyZoneLeaderboard(args: z.infer<typeof WeeklyZoneLeaderboardSchema>) {
  const series = args.series ?? "shorts";
  const campaign = await getWeeklyCampaignAt(series, args.weekOffset ?? 0);
  const picked = pickWeeklyMap(campaign, series, args.mapIndex);
  if ("error" in picked) {
    return { success: false, error: picked.error, errorCategory: "input", retryable: false };
  }
  const map = picked.map;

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
      series,
      ...(series === "grands" ? { grandName: campaign.name, calendarWeek: campaign.week } : {}),
      mapUid: map.mapUid,
      mapName: mapBrief?.mapName ?? null,
      mapIndex: picked.index,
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
        timestamp: formatTimes(r.timestamp, args.timezoneOffset ?? 8).utc,
        timestampLocal: formatTimes(r.timestamp, args.timezoneOffset ?? 8).local,
      })),
    },
  };
}

export async function getWeeklyPlayerRecord(args: z.infer<typeof WeeklyPlayerRecordSchema>) {
  const series = args.series ?? "shorts";
  const campaign = await getWeeklyCampaignAt(series, args.weekOffset ?? 0);
  const picked = pickWeeklyMap(campaign, series, args.mapIndex);
  if ("error" in picked) {
    return { success: false, error: picked.error, errorCategory: "input", retryable: false };
  }
  const map = picked.map;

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
      series,
      ...(series === "grands" ? { grandName: campaign.name, calendarWeek: campaign.week } : {}),
      mapUid: map.mapUid,
      mapName: mapBrief?.mapName ?? null,
      mapIndex: picked.index,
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
      timestamp: formatTimes(record.timestamp, args.timezoneOffset ?? 8).utc,
      timestampLocal: formatTimes(record.timestamp, args.timezoneOffset ?? 8).local,
      timestampTz: formatTimes(record.timestamp, args.timezoneOffset ?? 8).tzLabel,
    },
  };
}
