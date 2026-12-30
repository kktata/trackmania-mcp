// src/tools/weekly-shorts.ts
// [兼容别名·deprecated] Weekly Shorts 旧 Tool 名 —— thin wrapper，内部转调统一实现（series="shorts"）
// 新调用方请使用 get_weekly_* 统一工具（src/tools/weekly.ts，series 可选 shorts/grands）

import { z } from "zod";
import { getWeeklyCurrent, getWeeklyMaps, getWeeklyZoneLeaderboard, getWeeklyPlayerRecord } from "./weekly.js";

// ============ Zod Schema 定义（保留旧导出，向后兼容） ============

export const WeeklyShortsCurrentSchema = z.object({
  timezoneOffset: z.number().int().min(-12).max(14).default(8).describe("时区偏移小时数（默认 8=UTC+8）"),
});

export const WeeklyShortsMapsSchema = z.object({
  // 【B2】unify name with get_weekly_shorts_zone_leaderboard -> weekOffset
  // 【B5】align max with index.ts JSON schema (200)
  weekOffset: z.number().int().min(0).max(200).default(0).describe("周偏移量（0=本周，1=上周，...）"),
  // legacy alias (deprecated)
  offset: z.number().int().min(0).max(200).optional().describe("[已废弃，请改用 weekOffset]"),
  timezoneOffset: z.number().int().min(-12).max(14).default(8).describe("时区偏移小时数（默认 8=UTC+8）"),
});

export const WeeklyShortsLeaderboardSchema = z.object({
  mapIndex: z.number().int().min(0).max(4).describe("地图索引（0-4，对应 5 张图的顺序）"),
  zone: z.string().describe("地区名称（如 China、France 等）"),
  length: z.number().int().min(1).max(5).default(5).describe("返回条数（地区榜固定 5，保留参数兼容）"),
  weekOffset: z.number().int().min(0).max(200).default(0).describe("周偏移（0=本周，1=上周…）"),
  timezoneOffset: z.number().int().min(-12).max(14).default(8).describe("时区偏移小时数（默认 8=UTC+8）"),
});

export const WeeklyShortsPlayerRecordSchema = z.object({
  mapIndex: z.number().int().min(0).max(4).describe("地图索引（0-4）"),
  accountId: z.string().uuid().optional().describe("玩家 Account ID (UUID)，与 playerName 二选一"),
  playerName: z.string().optional().describe("玩家显示名，与 accountId 二选一"),
  zone: z.string().optional().describe("可选：想看该玩家在指定地区的排名"),
  maxRank: z.number().int().min(100).max(10000).default(100)
    .describe("全球榜深查上限（默认 100，最大 10000；越大越慢）"),
  weekOffset: z.number().int().min(0).max(200).default(0).describe("周偏移（0=本周，1=上周…）"),
  timezoneOffset: z.number().int().min(-12).max(14).default(8).describe("时区偏移小时数（默认 8=UTC+8）"),
});

// ============ Thin wrapper（转调统一实现，series="shorts"） ============

export async function getCurrentWeeklyShorts(args: z.infer<typeof WeeklyShortsCurrentSchema>) {
  return getWeeklyCurrent({ ...(args as any), series: "shorts" });
}

export async function getWeeklyShortsMaps(args: z.infer<typeof WeeklyShortsMapsSchema>) {
  // 【B2】保留 legacy offset 兼容
  return getWeeklyMaps({ series: "shorts", weekOffset: args.weekOffset ?? args.offset ?? 0, timezoneOffset: (args as any).timezoneOffset });
}

export async function getWeeklyShortsLeaderboard(args: z.infer<typeof WeeklyShortsLeaderboardSchema>) {
  return getWeeklyZoneLeaderboard({ ...(args as any), series: "shorts" });
}

export async function getWeeklyShortsPlayerRecord(args: z.infer<typeof WeeklyShortsPlayerRecordSchema>) {
  return getWeeklyPlayerRecord({ ...(args as any), series: "shorts" });
}
