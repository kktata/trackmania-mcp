#!/usr/bin/env node
// src/index.ts
// MCP Server 入口 (stdio transport)
// 参数契约以本文件 inputSchema 为唯一对外来源

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";

import {
  getCurrentWeeklyShorts,
  getWeeklyShortsMaps,
  getWeeklyShortsLeaderboard,
  getWeeklyShortsPlayerRecord,
} from "./tools/weekly-shorts.js";
import { getWeeklyCurrent, getWeeklyMaps, getWeeklyZoneLeaderboard, getWeeklyPlayerRecord } from "./tools/weekly.js";
import {
  getSeasonalCampaigns,
  getSeasonalCampaignMaps,
  getSeasonalLeaderboard,
  getSeasonalPlayerRecord,
} from "./tools/seasonal-maps.js";
import { getClubMapZoneLeaderboard } from "./tools/club-maps.js";
import { getSeasonalZoneLeaderboards } from "./tools/seasonal-maps.js";
import { getServerStats, healthCheck } from "./tools/diagnostics.js";
import { validateArgs } from "./utils/validate-args.js";
import { recordToolCall } from "./utils/stats.js";

const tools = [
  {
    name: "get_current_weekly_shorts",
    description: "[兼容别名，建议改用 get_weekly_current] 获取当前 Weekly Shorts 活动信息（含 5 张图列表）。无需参数；如需指定周，请用 get_weekly_shorts_maps。",
    inputSchema: { type: "object", description: "无需参数（返回当前周信息；timezoneOffset 控制时间展示时区，默认 UTC+8）", properties: { timezoneOffset: { type: "integer", minimum: -12, maximum: 14, default: 8, description: "时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示" } }, additionalProperties: false },
    handler: async (args: any) => getCurrentWeeklyShorts(args ?? {})
  },
  {
    name: "get_weekly_shorts_maps",
    description: "[兼容别名，建议改用 get_weekly_maps] 获取指定周的 Weekly Shorts 地图列表",
    inputSchema: {
      type: "object",
      properties: {
        weekOffset: { type: "integer", minimum: 0, maximum: 200, default: 0, description: "周偏移：0=本周，1=上周，2=上上周…" },
        timezoneOffset: { type: "integer", minimum: -12, maximum: 14, default: 8, description: "时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示" },
        offset: { type: "integer", minimum: 0, maximum: 200, description: "[已废弃，请改用 weekOffset] 周偏移" }
      },
      additionalProperties: false
    },
    handler: async (args: any) => getWeeklyShortsMaps({ weekOffset: args?.weekOffset ?? args?.offset ?? 0 })
  },
  {
    name: "get_weekly_shorts_zone_leaderboard",
    description: "[兼容别名，建议改用 get_weekly_zone_leaderboard] 获取指定周 Weekly Shorts 指定图在指定地区的排行榜（前 5，API 限制）",
    inputSchema: {
      type: "object",
      properties: {
        mapIndex: { type: "integer", minimum: 0, maximum: 4, description: "地图索引（0-4，对应该周 5 张图）" },
        zone: { type: "string", description: "地区名（如 China、France）" },
        length: { type: "integer", minimum: 1, maximum: 5, default: 5, description: "返回条数（地区榜固定 5，兼容保留）" },
        timezoneOffset: { type: "integer", minimum: -12, maximum: 14, default: 8, description: "时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示" },
        weekOffset: { type: "integer", minimum: 0, maximum: 200, default: 0, description: "周偏移：0=本周，1=上周…（默认 0）" },
      },
      required: ["mapIndex", "zone"],
      additionalProperties: false
    },
    handler: async (args: any) => getWeeklyShortsLeaderboard(args ?? {})
  },
  {
    name: "get_weekly_shorts_player_record",
    description: "[兼容别名，建议改用 get_weekly_player_record] 获取指定周 Weekly Shorts 指定图上指定玩家的成绩（全球排名 + 可选地区排名）",
    inputSchema: {
      type: "object",
      properties: {
        mapIndex: { type: "integer", minimum: 0, maximum: 4, description: "地图索引（0-4）" },
        accountId: { type: "string", description: "玩家 Account ID (UUID)，与 playerName 二选一" },
        playerName: { type: "string", description: "玩家显示名，与 accountId 二选一" },
        zone: { type: "string", description: "可选：查看该玩家在此地区的排名" },
        maxRank: { type: "integer", minimum: 100, maximum: 10000, default: 100, description: "全球榜深查上限（100-10000，越大越慢）" },
        timezoneOffset: { type: "integer", minimum: -12, maximum: 14, default: 8, description: "时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示" },
        weekOffset: { type: "integer", minimum: 0, maximum: 200, default: 0, description: "周偏移：0=本周，1=上周…（默认 0）" },
      },
      required: ["mapIndex"],
      additionalProperties: false
    },
    handler: async (args: any) => getWeeklyShortsPlayerRecord(args ?? {})
  },
  {
    name: "get_weekly_current",
    description: "【统一】获取当前 Weekly Shorts 或 Grands 活动信息（series 切换，默认 shorts）。grands 每期仅 1 图；weekOffset 在 grands 下按全局序号偏移（0=最新一期）",
    inputSchema: {
      type: "object",
      properties: {
        series: { type: "string", enum: ["shorts", "grands"], default: "shorts", description: "系列：shorts（每周5图）或 grands（每周1图），默认 shorts" },
        weekOffset: { type: "integer", minimum: 0, maximum: 200, default: 0, description: "偏移：shorts=日历周偏移（0=本周）；grands=全局序号偏移（0=最新一期）" },
        timezoneOffset: { type: "integer", minimum: -12, maximum: 14, default: 8, description: "时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示" }
      },
      additionalProperties: false
    },
    handler: async (args: any) => getWeeklyCurrent(args ?? {})
  },
  {
    name: "get_weekly_maps",
    description: "【统一】获取指定偏移的 Weekly Shorts/Grands 地图列表（series 切换；grands 恒 1 图）",
    inputSchema: {
      type: "object",
      properties: {
        series: { type: "string", enum: ["shorts", "grands"], default: "shorts", description: "系列：shorts 或 grands，默认 shorts" },
        weekOffset: { type: "integer", minimum: 0, maximum: 200, default: 0, description: "偏移：shorts=日历周偏移；grands=全局序号偏移（0=最新一期）" },
        timezoneOffset: { type: "integer", minimum: -12, maximum: 14, default: 8, description: "时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示" }
      },
      additionalProperties: false
    },
    handler: async (args: any) => getWeeklyMaps(args ?? {})
  },
  {
    name: "get_weekly_zone_leaderboard",
    description: "【统一】获取 Weekly Shorts/Grands 指定图在指定地区的排行榜（前 5，API 限制）。shorts 需 mapIndex(0-4)；grands 省略 mapIndex（恒 0）。grands 的 weekOffset 按全局序号",
    inputSchema: {
      type: "object",
      properties: {
        series: { type: "string", enum: ["shorts", "grands"], default: "shorts", description: "系列：shorts 或 grands，默认 shorts" },
        weekOffset: { type: "integer", minimum: 0, maximum: 200, default: 0, description: "偏移：shorts=日历周偏移（0=本周）；grands=全局序号偏移（0=最新一期）" },
        mapIndex: { type: "integer", minimum: 0, maximum: 4, description: "地图索引：shorts 必填（0-4）；grands 省略或 0" },
        zone: { type: "string", description: "地区名（如 China、France）" },
        length: { type: "integer", minimum: 1, maximum: 5, default: 5, description: "返回条数（地区榜固定 5，兼容保留）" },
        timezoneOffset: { type: "integer", minimum: -12, maximum: 14, default: 8, description: "时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示" }
      },
      required: ["zone"],
      additionalProperties: false
    },
    handler: async (args: any) => getWeeklyZoneLeaderboard(args ?? {})
  },
  {
    name: "get_weekly_player_record",
    description: "【统一】获取 Weekly Shorts/Grands 指定图上指定玩家的成绩（全球排名 + 可选地区排名）。shorts 需 mapIndex；grands 省略。accountId 与 playerName 二选一",
    inputSchema: {
      type: "object",
      properties: {
        series: { type: "string", enum: ["shorts", "grands"], default: "shorts", description: "系列：shorts 或 grands，默认 shorts" },
        weekOffset: { type: "integer", minimum: 0, maximum: 200, default: 0, description: "偏移：shorts=日历周偏移；grands=全局序号偏移（0=最新一期）" },
        mapIndex: { type: "integer", minimum: 0, maximum: 4, description: "地图索引：shorts 必填（0-4）；grands 省略或 0" },
        accountId: { type: "string", description: "玩家 Account ID (UUID)，与 playerName 二选一" },
        playerName: { type: "string", description: "玩家显示名，与 accountId 二选一" },
        zone: { type: "string", description: "可选：查看该玩家在此地区的排名" },
        maxRank: { type: "integer", minimum: 100, maximum: 10000, default: 100, description: "全球榜深查上限（100-10000，越大越慢）" },
        timezoneOffset: { type: "integer", minimum: -12, maximum: 14, default: 8, description: "时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示" }
      },
      additionalProperties: false
    },
    handler: async (args: any) => getWeeklyPlayerRecord(args ?? {})
  },
  {
    name: "get_seasonal_campaigns",
    description: "获取赛季活动列表（含 seasonUid，用于后续查询）",
    inputSchema: {
      type: "object",
      properties: {
        length: { type: "integer", minimum: 1, maximum: 50, default: 10, description: "返回活动数量（1-50）" },
        timezoneOffset: { type: "integer", minimum: -12, maximum: 14, default: 8, description: "时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示" },
        offset: { type: "integer", minimum: 0, default: 0, description: "分页偏移（跳过前 N 个赛季）" }
      },
      additionalProperties: false
    },
    handler: async (args: any) => getSeasonalCampaigns({ length: args?.length ?? 10, offset: args?.offset ?? 0 })
  },
  {
    name: "get_seasonal_campaign_maps",
    description: "获取指定赛季的地图列表",
    inputSchema: {
      type: "object",
      properties: {
        seasonUid: { type: "string", description: "赛季 UID（来自 get_seasonal_campaigns）" }
      },
      required: ["seasonUid"],
      additionalProperties: false
    },
    handler: async (args: any) => getSeasonalCampaignMaps(args ?? {})
  },
  {
    name: "get_seasonal_zone_leaderboard",
    description: "获取赛季图指定图在指定地区的排行榜（前 5，API 限制）",
    inputSchema: {
      type: "object",
      properties: {
        seasonUid: { type: "string", description: "赛季 UID" },
        mapIndex: { type: "integer", minimum: 0, description: "地图索引（0 起）" },
        zone: { type: "string", description: "地区名（如 China）" },
        length: { type: "integer", minimum: 1, maximum: 5, default: 5, description: "返回条数（地区榜固定 5，兼容保留）" },
        timezoneOffset: { type: "integer", minimum: -12, maximum: 14, default: 8, description: "时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示" },
      },
      required: ["seasonUid", "mapIndex", "zone"],
      additionalProperties: false
    },
    handler: async (args: any) => getSeasonalLeaderboard(args ?? {})
  },
  {
    name: "get_seasonal_player_record",
    description: "获取赛季图指定图上指定玩家的成绩（全球排名 + 可选地区排名）",
    inputSchema: {
      type: "object",
      properties: {
        seasonUid: { type: "string", description: "赛季 UID" },
        mapIndex: { type: "integer", minimum: 0, description: "地图索引（0 起）" },
        accountId: { type: "string", description: "玩家 Account ID (UUID)，与 playerName 二选一" },
        playerName: { type: "string", description: "玩家显示名，与 accountId 二选一" },
        zone: { type: "string", description: "可选：查看该玩家在此地区的排名" },
        maxRank: { type: "integer", minimum: 100, maximum: 10000, default: 100, description: "全球榜深查上限（100-10000，越大越慢）" },
        timezoneOffset: { type: "integer", minimum: -12, maximum: 14, default: 8, description: "时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示" },
      },
      required: ["seasonUid", "mapIndex"],
      additionalProperties: false
    },
    handler: async (args: any) => getSeasonalPlayerRecord(args ?? {})
  },
  {
    name: "get_club_map_zone_leaderboard",
    description: "查询指定俱乐部活动(战役)指定地图的官方地区榜(默认 China)，并可定位某玩家的地区/全球排名",
    inputSchema: {
      type: "object",
      properties: {
        club: { type: "string", description: "俱乐部名 或 数字 clubId" },
        campaign: { type: "string", description: "俱乐部活动(战役)名 或 数字 campaignId" },
        mapIndex: { type: "integer", minimum: 0, description: "地图索引（从 0 开始）" },
        zone: { type: "string", description: "地区名，默认 China" },
        playerName: { type: "string", description: "玩家显示名（与 accountId 二选一）" },
        accountId: { type: "string", description: "玩家 accountId（与 playerName 二选一）" },
        maxRank: { type: "integer", minimum: 100, maximum: 10000, default: 100, description: "全球榜深查上限（100-10000）" },
        timezoneOffset: { type: "integer", minimum: -12, maximum: 14, default: 8, description: "时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示" },
      },
      required: ["club", "campaign", "mapIndex"],
      additionalProperties: false
    },
    handler: async (args: any) => getClubMapZoneLeaderboard(args ?? {})
  },
  {
    name: "get_seasonal_zone_leaderboards",
    description: "【批量】一次查询赛季多张图/整赛季的地区排行榜（每图前 5）。IMP-08: 整赛季 25 图从 25+ 次调用降至 5-7 次网络请求",
    inputSchema: {
      type: "object",
      properties: {
        seasonUid: { type: "string", description: "赛季 UID" },
        mapIndexes: { type: "array", items: { type: "integer", minimum: 0 }, description: "地图索引数组（如 [0,1,2]）；缺省=整赛季全部地图" },
        zone: { type: "string", description: "地区名（如 China、湖北省、Hubei；支持英文/拼音/中文简称）" },
        length: { type: "integer", minimum: 1, maximum: 5, default: 5, description: "每图返回条数（地区榜固定 5）" },
        timezoneOffset: { type: "integer", minimum: -12, maximum: 14, default: 8, description: "时区偏移小时数（默认 8=UTC+8 北京时间）；影响 *Local 后缀字段的展示" }
      },
      required: ["seasonUid", "zone"],
      additionalProperties: false
    },
    handler: async (args: any) => getSeasonalZoneLeaderboards(args ?? {})
  },
  {
    name: "get_server_stats",
    description: "获取 MCP 服务运行统计（各 Tool 调用次数/API 请求数/缓存命中率/运行时长）。进程级计数，重启清零。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    handler: async () => getServerStats()
  },
  {
    name: "health_check",
    description: "健康自检：并行探测 Nadeo Core/Live/OAuth API 可达性与 Service Account token 有效性（网络抖动时 5 秒定位故障域）。overall: healthy/degraded/down",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    handler: async () => healthCheck()
  }
] as const;

const server = new Server(
  { name: "trackmania-mcp", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
  })),
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const tool = tools.find((t) => t.name === name);
  if (!tool) {
    throw new Error("Unknown tool: " + name);
  }
  try {
    // 【B4】先校验参数名，避免静默丢弃导致的误配置
    const argError = validateArgs(name, tool.inputSchema as any, args);
    if (argError) {
      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            success: false,
            error: { category: "VALIDATION", message: argError, retryable: false, hint: "请改用上面列出的合法参数名" }
          }, null, 2)
        }],
        isError: true,
      };
    }
    const result = await tool.handler(args);
    recordToolCall(name); // 【方向5】运行统计埋点
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  } catch (error: any) {
    // IMP-03: 结构化错误——区分 OAuth/超时/网络/限流，带 retryable 供调用方决策
    const message = error instanceof Error ? error.message : String(error);
    const code = error?.code ?? error?.response?.status ?? null;
    let category = "unknown";
    let retryable = true;
    let hint = "稍后重试；若持续失败请检查网络（需能访问 *.nadeo.online / api.trackmania.com）";
    if (code === "ETIMEDOUT" || /timeout/i.test(message)) {
      category = "timeout";
      hint = "请求超时（Nadeo API 或网络抖动）。可直接重试；重试不会产生重复扣费/副作用";
    } else if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
      category = "network";
      hint = "DNS 解析失败。检查网络连接或代理设置";
    } else if (code === 429) {
      category = "rate_limit";
      retryable = false;
      hint = "触发限流。本服务已限 1.5 req/s，请勿并发高频调用；等待 1-2 分钟";
    } else if (typeof code === "number" && code >= 500) {
      category = "server_error";
      hint = "Nadeo 服务端错误。稍后重试";
    } else if (code === 401) {
      category = "auth";
      retryable = false;
      hint = "认证失败。检查 TM_SERVICE_LOGIN/PASSWORD（或 OAuth）环境变量是否有效";
    }
    return {
      content: [{
        type: "text",
        text: JSON.stringify({
          success: false,
          error: { category, message, code, retryable, hint },
        }, null, 2),
      }],
      isError: true,
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Trackmania MCP Server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});