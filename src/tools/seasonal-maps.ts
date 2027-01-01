// src/tools/seasonal-maps.ts
// 赛季图 相关 Tool 实现 (2 核心 + 1 发现)
// 2026-11-29 重建：内容以 dist/tools/seasonal-maps.js（IMP-02 完成版）为基准恢复类型，
// 并合并 IMP-07（结构化 name->id 错误）与 IMP-03（incomplete 汇总）。

import { z } from "zod";
import { campaignsApi } from "../api/campaigns.js";
import { leaderboardsApi } from "../api/leaderboards.js";
import { mapsApi, stripFormatting } from "../api/maps.js";
import { oauthAccountsApi } from "../api/oauth-accounts.js";
import { initZoneHelper, getZoneId } from "../utils/zone-helper.js";
import { zoneResolver } from "../utils/zone-resolver.js";
import { formatTimes, formatTime, formatDelta } from "../utils/time-format.js";

// ============ Zod Schema 定义 ============

export const SeasonalCampaignsSchema = z.object({
  length: z.number().int().min(1).max(50).default(10).describe("返回活动数量（1-50）"),
  timezoneOffset: z.number().int().min(-12).max(14).default(8).describe("时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示"),
  offset: z.number().int().min(0).default(0).describe("分页偏移（跳过前 N 个赛季）"),
});

export const SeasonalCampaignMapsSchema = z.object({
  seasonUid: z.string().uuid().describe("赛季 UID（来自 get_seasonal_campaigns）"),
});

export const SeasonalLeaderboardSchema = z.object({
  seasonUid: z.string().uuid().describe("赛季 UID"),
  mapIndex: z.number().int().min(0).describe("地图索引（0 起）"),
  zone: z.string().describe("地区名（如 China）"),
  length: z.number().int().min(1).max(5).default(5).describe("返回条数（地区榜固定 5，兼容保留）"),
  timezoneOffset: z.number().int().min(-12).max(14).default(8).describe("时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示"),
});

export const SeasonalPlayerRecordSchema = z.object({
  seasonUid: z.string().uuid().describe("赛季 UID"),
  mapIndex: z.number().int().min(0).describe("地图索引（0 起）"),
  accountId: z.string().uuid().optional().describe("玩家 Account ID (UUID)，与 playerName 二选一"),
  playerName: z.string().optional().describe("玩家显示名，与 accountId 二选一"),
  zone: z.string().optional().describe("可选：查看该玩家在此地区的排名"),
  maxRank: z.number().int().min(100).max(10000).default(100)
    .describe("全球榜深查上限（100-10000，越大越慢）"),
  timezoneOffset: z.number().int().min(-12).max(14).default(8).describe("时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示"),
});

// ============ 辅助函数 ============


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

export async function getSeasonalCampaigns(args: z.infer<typeof SeasonalCampaignsSchema>) {
  const campaigns = await campaignsApi.getSeasonalCampaigns(args.length, args.offset);
  return {
    success: true,
    data: campaigns.map((c) => ({
      seasonUid: c.seasonUid,
      name: c.name,
      year: c.year,
      week: c.week,
      mapCount: c.playlist.length,
      startTime: formatTimes(c.startTimestamp, (args as any).timezoneOffset ?? 8).utc,
      startTimeLocal: formatTimes(c.startTimestamp, (args as any).timezoneOffset ?? 8).local,
      endTime: formatTimes(c.endTimestamp, (args as any).timezoneOffset ?? 8).utc,
      endTimeLocal: formatTimes(c.endTimestamp, (args as any).timezoneOffset ?? 8).local,
    })),
  };
}

export async function getSeasonalCampaignMaps(args: z.infer<typeof SeasonalCampaignMapsSchema>) {
  const campaign = await campaignsApi.getSeasonalCampaignByUid(args.seasonUid);
  if (!campaign || campaign.playlist.length === 0) {
    return { success: false, error: "未找到该赛季或该赛季无地图" };
  }
  // IMP-08: 批量拉地图元数据（25 uid 一次请求），列表直接含图名/作者时间/金牌时间
  const uids = campaign.playlist.map((m: any) => m.mapUid);
  const mapInfos = await mapsApi.getMapInfoByUids(uids);
  const infoByUid = new Map(mapInfos.map((mi: any) => [mi.uid, mi]));

  return {
    success: true,
    data: {
      seasonUid: args.seasonUid,
      seasonName: campaign.name,
      maps: campaign.playlist.map((m: any, i: number) => {
        const info = infoByUid.get(m.mapUid);
        return {
          index: i,
          mapUid: m.mapUid,
          position: m.position,
          // IMP-08: 附元数据
          mapName: info ? stripFormatting(info.name) : null,
          authorTime: info ? info.authorTime : null,
          goldTime: info ? info.goldTime : null,
        };
      }),
    },
  };
}

export async function getSeasonalLeaderboard(args: z.infer<typeof SeasonalLeaderboardSchema>) {
  const campaign = await campaignsApi.getSeasonalCampaignByUid(args.seasonUid);
  if (!campaign) {
    return { success: false, error: "未找到该赛季" };
  }
  const maps = campaign.playlist;
  if (args.mapIndex >= maps.length) {
    return { success: false, error: `地图索引超出范围（0-${maps.length - 1}）` };
  }
  const map = maps[args.mapIndex];

  await initZoneHelper();
  const zoneId = await getZoneId(args.zone);
  if (!zoneId) {
    return { success: false, error: `未找到地区 "${args.zone}"` };
  }

  const [data, mapBrief] = await Promise.all([
    leaderboardsApi.getLeaderboard({
      groupUid: args.seasonUid,
      mapUid: map.mapUid,
      zoneId,
      onlyWorld: false,
    }),
    mapsApi.getMapBrief(map.mapUid),
  ]);
  const tops = data.tops[0]?.top || [];
  const names = await oauthAccountsApi.resolveNames(tops.map((r: any) => r.accountId));
  // IMP-02: 区分"未请求"与"请求失败"，失败标记 nameResolved:false（成绩数据照常返回）
  const failedIds = oauthAccountsApi.getLastFailedIds();

  const resolvedZoneName = data.tops[0]?.zoneName || (await zoneResolver.resolve(zoneId));
  const at = mapBrief?.authorTime ?? -1;

  return {
    success: true,
    data: {
      seasonUid: args.seasonUid,
      seasonName: campaign.name,
      mapUid: map.mapUid,
      mapName: mapBrief?.mapName ?? null,
      mapIndex: args.mapIndex,
      authorTime: at >= 0 ? formatTime(at) : null,
      goldTime: mapBrief ? formatTime(mapBrief.goldTime) : null,
      mapType: mapBrief?.mapType ?? null,
      collectionName: mapBrief?.collectionName ?? null,
      zone: args.zone,
      zoneId,
      resolvedZoneName,
      isZoneLeaderboard: true,
      // IMP-03: 名字解析汇总（成绩数据不受影响）
      ...(failedIds.size > 0 ? {
        incomplete: true,
        incompleteDetail: { namesFailed: failedIds.size, namesTotal: tops.length, note: "部分玩家名解析失败（nameResolved:false 的条目），成绩与排名数据完整" },
      } : {}),
      records: tops.map((r: any, i: number) => ({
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

export async function getSeasonalPlayerRecord(args: z.infer<typeof SeasonalPlayerRecordSchema>) {
  const campaign = await campaignsApi.getSeasonalCampaignByUid(args.seasonUid);
  if (!campaign) {
    return { success: false, error: "未找到该赛季" };
  }
  const maps = campaign.playlist;
  if (args.mapIndex >= maps.length) {
    return { success: false, error: `地图索引超出范围（0-${maps.length - 1}）` };
  }
  const map = maps[args.mapIndex];

  // 解析 accountId：accountId 与 playerName 二选一（IMP-07: 结构化错误）
  const idRes = await resolveAccountIdEx(args);
  if ("error" in idRes) {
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
      groupUid: args.seasonUid,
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

  // 可选：地区榜前5补区排名
  let zoneRank: number | null = null;
  let zoneName: string | null = null;
  if (args.zone) {
    await initZoneHelper();
    const zoneId = await getZoneId(args.zone);
    if (zoneId) {
      const zoneTops = await leaderboardsApi.getZoneTop5(args.seasonUid, map.mapUid, zoneId);
      const zoneRecord = zoneTops.find((r: any) => r.accountId === resolvedAccountId);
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
      seasonUid: args.seasonUid,
      seasonName: campaign.name,
      mapUid: map.mapUid,
      mapName: mapBrief?.mapName ?? null,
      mapIndex: args.mapIndex,
      authorTime: at >= 0 ? formatTime(at) : null,
      goldTime: mapBrief ? formatTime(mapBrief.goldTime) : null,
      mapType: mapBrief?.mapType ?? null,
      collectionName: mapBrief?.collectionName ?? null,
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


// ============ IMP-08: 批量地区榜（复数 Tool）============
// 设计：一次调用查多张图（mapIndexes 数组或整赛季模式），地区榜 5 图/批顺序执行
// 收益：整赛季 25 图从 25+ 次调用降至 5-7 次（batchSize=5）

export const SeasonalZoneLeaderboardsSchema = z.object({
  seasonUid: z.string().uuid().describe("赛季 UID"),
  mapIndexes: z.array(z.number().int().min(0)).optional().describe("地图索引数组（如 [0,1,2]）；缺省=整赛季全部地图"),
  zone: z.string().describe("地区名（如 China、湖北省、Hubei；支持英文/拼音/中文简称）"),
  length: z.number().int().min(1).max(5).default(5).describe("每图返回条数（地区榜固定 5）"),
  timezoneOffset: z.number().int().min(-12).max(14).default(8).describe("时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示"),
});

export async function getSeasonalZoneLeaderboards(args: z.infer<typeof SeasonalZoneLeaderboardsSchema>) {
  const campaign = await campaignsApi.getSeasonalCampaignByUid(args.seasonUid);
  if (!campaign) return { success: false, error: "未找到该赛季" };
  const maps = campaign.playlist;
  if (maps.length === 0) return { success: false, error: "该赛季无地图" };

  // 索引集合：显式指定 或 整赛季
  const indexes: number[] = args.mapIndexes ?? maps.map((_: any, i: number) => i);
  const bad = indexes.filter((i) => i >= maps.length);
  if (bad.length > 0) return { success: false, error: `地图索引超出范围: ${bad.join(",")}（有效 0-${maps.length - 1}）` };

  await initZoneHelper();
  const zoneId = await getZoneId(args.zone);
  if (!zoneId) return { success: false, error: `未找到地区 "${args.zone}"` };

  // IMP-08: 批量拉元数据（一次请求）
  const uids = indexes.map((i) => maps[i].mapUid);
  const mapInfos = await mapsApi.getMapInfoByUids(uids);
  const infoByUid = new Map(mapInfos.map((mi: any) => [mi.uid, mi]));
  const resolvedZoneName = await zoneResolver.resolve(zoneId);

  // 5 图/批 顺序执行（遵守限流；每批内并行 1 次榜单请求 + 共享元数据）
  const BATCH = 5;
  const results: any[] = [];
  let namesFailed = 0;
  for (let b = 0; b < indexes.length; b += BATCH) {
    const batch = indexes.slice(b, b + BATCH);
    const perMap = await Promise.all(
      batch.map(async (idx) => {
        const m = maps[idx];
        const info = infoByUid.get(m.mapUid);
        const data = await leaderboardsApi.getLeaderboard({
          groupUid: args.seasonUid, mapUid: m.mapUid, zoneId, onlyWorld: false,
        });
        const tops = data.tops[0]?.top || [];
        const names = await oauthAccountsApi.resolveNames(tops.map((r: any) => r.accountId));
        const failed = oauthAccountsApi.getLastFailedIds();
        if (failed.size > 0) namesFailed += failed.size;
        const at = info ? info.authorTime : -1;
        return {
          mapIndex: idx,
          mapUid: m.mapUid,
          mapName: info ? stripFormatting(info.name) : null,
          authorTime: at >= 0 ? formatTime(at) : null,
          goldTime: info ? formatTime(info.goldTime) : null,
          resolvedZoneName: data.tops[0]?.zoneName || resolvedZoneName,
          records: tops.map((r: any, i: number) => ({
            rank: i + 1,
            playerName: names[r.accountId] ?? null,
            nameResolved: failed.size === 0 ? undefined : !failedIdsHas(failed, r.accountId),
            score: r.score,
            timeFormatted: formatTime(r.score),
            vsAuthor: at >= 0 && r.score >= 0 ? formatDelta(r.score - at) : null,
            beatAuthor: at >= 0 && r.score >= 0 ? r.score < at : null,
            zoneName: r.zoneName,
            timestamp: formatTimes(r.timestamp, args.timezoneOffset ?? 8).utc,
            timestampLocal: formatTimes(r.timestamp, args.timezoneOffset ?? 8).local,
          })),
        };
      })
    );
    results.push(...perMap);
  }

  return {
    success: true,
    data: {
      seasonUid: args.seasonUid,
      seasonName: campaign.name,
      zone: args.zone,
      zoneId,
      resolvedZoneName,
      mapCount: results.length,
      timezoneOffset: args.timezoneOffset ?? 8,
      ...(namesFailed > 0 ? {
        incomplete: true,
        incompleteDetail: { namesFailed, note: "部分玩家名解析失败（nameResolved:false 条目），成绩与排名数据完整" },
      } : {}),
      maps: results,
    },
  };
}

function failedIdsHas(failed: Set<string>, id: string): boolean {
  return failed.has(id);
}
