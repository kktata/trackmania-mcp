# Trackmania MCP Project Plan

## Project Structure
- F:\ai_tool_path\mcp-trackmania\
  - package.json (dependencies + scripts)
  - tsconfig.json (TypeScript config)
  - .env (Service Account credentials - NOT committed to git)
  - src/
    - index.ts (MCP server entry point)
    - config/env.ts (environment variable loading)
    - auth/token-manager.ts (Token acquisition & caching)
    - api/client.ts (Unified API client with rate limiting)
    - api/campaigns.ts (Weekly Shorts / Seasonal campaigns)
    - api/leaderboards.ts (Leaderboard queries with zone support)
    - api/zones.ts (Zone ID mapping)
    - index.ts (MCP Tool registration - 16 Tools)
    - types/index.ts (TypeScript interfaces)
    - utils/rate-limiter.ts (1.5 requests/second limiter)
    - utils/zone-helper.ts (Zone name to ID lookup)

## Core Features (4 核心 Tool，另有发现/批量/诊断/统一 Weekly 共 16 个)
1. get_weekly_shorts_zone_leaderboard - Weekly Shorts 指定图 + 指定地区排行榜 (前5)
2. get_weekly_shorts_player_record - Weekly Shorts 指定图 + 指定玩家成绩 (全球+可选地区)
3. get_seasonal_zone_leaderboard - 赛季图 指定赛季+图+地区排行榜 (前5)
4. get_seasonal_player_record - 赛季图 指定赛季+图+玩家成绩 (全球+可选地区)

## Authentication
- Service Account (NadeoServices / NadeoLiveServices audiences)
- Token caching with TTL
- Rate limiting: 1.5 requests/second max
- User-Agent header required: "TrackmaniaMCP / break / break@example.com"

## Discovery Tools (2)
5. get_current_weekly_shorts - 获取当前周期信息+5张图
6. get_seasonal_campaigns - 获取赛季活动列表

## Development
- Node.js 20+ with TypeScript
- tsx for direct execution (no build step)
- PowerShell env setup script: set-tm-env.ps1
- Continue config.yaml integration

## Usage
- npx tsx src/index.ts (dev)
- Continue MCP config with env vars
- Output: leaderboard data, player records, zone info


## Post-Development Migration
开发完成后执行 **方案 A：把项目移动/迁移到 C 盘（推荐，统一管理）**
目标路径: C:\Users\<你的用户名>\Projects\mcp-trackmania\


---

## Task Breakdown (按代码量拆分，单次输出 ≤30k Token)

### Batch 1: 基础设施层 (~800 行) ✅ COMPLETED
- [x] package.json / tsconfig.json (已完成)
- [x] src/config/env.ts - 环境变量加载与校验
- [x] src/auth/token-manager.ts - Token 获取/缓存/刷新 (Service Account)
- [x] src/utils/rate-limiter.ts - 1.5 req/s 令牌桶限流
- [x] src/api/client.ts - Axios 实例 + 拦截器 (自动注入 Token、限流、401 重试)

### Batch 2: 类型与 API 封装 (~1000 行) ✅ COMPLETED
- [x] src/types/index.ts - 所有接口响应 TypeScript 类型
- [x] src/api/campaigns.ts - Weekly Shorts / Seasonal / WeeklyGrands 获取
- [x] src/api/leaderboards.ts - 排行榜查询 (zoneId / onlyWorld / 分页)
- [x] src/api/zones.ts - /zones 缓存 + 名称→ID 映射
- [x] src/utils/zone-helper.ts - 通用地区名→zoneId 工具函数

### Batch 3: MCP Tool 注册与入口 (~600 行)
- [x] src/tools/weekly-shorts.ts - 2 个核心 Tool + 1 个发现 Tool
- [x] src/tools/seasonal-maps.ts - 2 个核心 Tool + 1 个发现 Tool
- [x] src/tools/index.ts - 统一注册 6 个 Tool (Zod schema + handler)
- [x] src/index.ts - MCP Server 启动入口 (stdio transport)

### Batch 4: 环境与验收 (~100 行) ✅ COMPLETED
- [x] .env.example / .env (手动填入凭证)
- [x] Continue config.yaml 示例
- [x] 手工测试清单 (4 核心 Tool 各跑一遍)


---

## Environment Variables (3 个系统环境变量)

| 变量名 | 必填 | 示例 | 说明 |
|--------|------|------|------|
| TM_SERVICE_LOGIN | ✅ | svc_abc123def456 | Service Account 登录名（从 trackmania.com/player/service-account 获取） |
| TM_SERVICE_PASSWORD | ✅ | xYz987... | Service Account 密码（只显示一次，需妥善保存） |
| TM_USER_AGENT | ✅ | TrackmaniaMCP / break / break@example.com | **官方强制要求**，格式：项目名/版本 / 昵称 / 邮箱 |

> 在 Continue config.yaml 中通过 ${env:VAR} 引用，无需写死在代码里.

---

## Node.js API 编排设计 (4 个核心 Tool 内部调用链)

### 共享基础设施
TokenManager (单例)
  ├─ getToken(NadeoServices)    → 用于 /zones 等 Core API
  └─ getToken(NadeoLiveServices) → 用于 Weekly Shorts / Leaderboards / Seasonal

RateLimiter (单例, 1.5 req/s)
  └─ acquire() 在每次 HTTP 请求前 await

ApiClient (单例, 3 个 Axios 实例)
  ├─ core   → prod.trackmania.core.nadeo.online (NadeoServices)
  ├─ live   → live-services.trackmania.nadeo.live/api (NadeoLiveServices)
  └─ meet   → meet.trackmania.nadeo.club/api (NadeoLiveServices)

### Tool 1: get_weekly_shorts_zone_leaderboard
输入: { mapIndex: 0..4, zone: string, length?: 5 }
流程:
  1. live.getWeeklyShorts() → 拿当前 campaign { seasonUid, playlist[5] }
  2. playlist[mapIndex] → mapUid
  3. zonesApi.findZoneIdByName(zone) → zoneId
  4. leaderboards.getLeaderboard({ groupUid: seasonUid, mapUid, zoneId, onlyWorld: false })
     → 返回前 5 条 (API 限制)
  5. 格式化输出 { rank, accountId, score, timeFormatted, zoneName, timestamp }

### Tool 2: get_weekly_shorts_player_record
输入: { mapIndex: 0..4, accountId: UUID, zone?: string }
流程:
  1-3. 同 Tool 1 拿到 seasonUid, mapUid, zoneId(可选)
  4. leaderboards.getLeaderboard({ groupUid: seasonUid, mapUid, onlyWorld: true, length: 100 })
     → 全球榜前 100，找 accountId 匹配项 → globalRank, globalScore
  5. 若提供 zone:
       leaderboards.getLeaderboard({ groupUid: seasonUid, mapUid, zoneId, onlyWorld: false })
       → 地区榜前 5，找 accountId → zoneRank, zoneName (未进前5 则 null)
  6. 合并输出 { globalRank, globalScore, zoneRank, zoneName, timestamp }

### Tool 3: get_seasonal_zone_leaderboard
输入: { seasonUid: UUID, mapIndex: number, zone: string, length?: 5 }
流程:
  1. campaigns.getCampaignMaps(seasonUid) → playlist[]
  2. playlist[mapIndex] → mapUid
  3. zonesApi.findZoneIdByName(zone) → zoneId
  4. leaderboards.getLeaderboard({ groupUid: seasonUid, mapUid, zoneId, onlyWorld: false })
     → 前 5 条
  5. 格式化输出 (同 Tool 1)

### Tool 4: get_seasonal_player_record
输入: { seasonUid: UUID, mapIndex: number, accountId: UUID, zone?: string }
流程:
  1-2. 同 Tool 3 拿到 mapUid
  3-5. 同 Tool 2：全球榜前100找玩家 → 可选地区榜前5补区排名
  6. 合并输出 (同 Tool 2)

### 发现类 Tool (内部复用相同编排)
- get_current_weekly_shorts → 仅步骤 1
- get_seasonal_campaigns → campaigns.getSeasonalCampaigns()


---

## 回归测试（已实现）

- 脚本：regression.ts（npx tsx regression.ts）
- 覆盖 11 个场景（含 T0 fixtures discovery），53 项断言，当前 53 passed / 0 failed（每个测试独立 try/catch，单点失败不中断整体）
- 动态发现模式：T0 自动从实时榜单发现测试玩家与最新赛季，无需手工维护常量；网络不可达时 T0 报 FATAL 并退出（区分网络问题与代码问题）
- 详见 TESTING.md 的「自动化回归测试」与「ID 还原能力速查」章节

## 已实现能力（C / C+ / OAuth）

- seasonUid 转 seasonName（Live /campaign/*）
- zoneId 转 resolvedZoneName（Core /zones/）
- mapUid 转 mapName/mapType/collectionName（Live /token/map/get-multiple）
- accountId 转 playerName（OAuth /api/display-names，Client Credentials）
- authorTime / goldTime / vsAuthor / beatAuthor
- 缓存：.cache/zones.json（7 天）、.cache/account-names.json（24h）
- 限流：1.5 req/s；OAuth Token 缓存 1h


## playerName 入参支持（已实现）

- get_weekly_shorts_player_record / get_seasonal_player_record 支持 accountId 或 playerName 二选一
- 新增 oauthAccountsApi.resolveIdByName(name)（OAuth display-names/account-ids）
- 新增缓存 .cache/account-ids.json
- regression.ts 覆盖 T0-T10（当前 53 passed / 0 failed）


---

## 俱乐部地图地区榜 Tool（已实现）

- Tool: get_club_map_zone_leaderboard
- 参数: club / campaign / mapIndex / zone(默认 China) / playerName 或 accountId（二选一）/ maxRank
- 数据源（均已真机验证）:
  - Live /token/club?name={名}                   -> clubId
  - Live /token/club/{clubId}/activity?active=true -> campaignId
  - Live /token/club/{clubId}/campaign/{campaignId} -> playlist[].mapUid
  - Live /token/leaderboard/group/Personal_Best/map/{mapUid}/top?zoneId={zoneId} -> 地区前5
  - 全球榜 onlyWorld=true 翻页 -> 玩家全球排名（受 maxRank 控制）
- 输出: campaignName / mapName / authorTime / authorMedal{time,score} / goldTime / zoneTop5 / player{playerName,zoneRank,globalRank,vsAuthor,beatAuthor}
- 规则: 以 playerName 输入时，输出不含 accountId
- 限制: 地区榜 API 仅返回前 5；前 5 之外只能给全球排名
- 验证样例: Arien Collections(121289) / Miniverse(149103) / map1 -> reules1 中国区第1、全球62、跑赢作者(vsAuthor=-0:00.026)
- 已删除的探索脚本: club-query.ts（功能已被本 Tool 覆盖）


## Weekly Shorts 往周支持（已实现）

- 新增 `campaignsApi.getWeeklyShortsAt(weekOffset)`（1 周 1 条，替代低效的 getAllWeeklyShorts(offset+1,offset)）
- `get_weekly_shorts_zone_leaderboard` / `get_weekly_shorts_player_record` 新增参数 `weekOffset`（0=本周，1=上周…）
- `get_weekly_shorts_maps` 改用 getWeeklyShortsAt（修复低效）
- 错误处理：超出历史 -> "未找到第 N 周前的 Weekly Shorts（可能超出历史）"
- **实测结论：往周成绩已解封**（当前周 score=-1；往周为真实用时，如 Week 91 map0 reules1 = 0:15.474）
- MCP 参数契约补齐：所有 property 均有 description；6 个 Tool 声明 required


---

## IMP-08/09（第四批·性能，2026-12-17 完成）

| IMP | 内容 | 效果 |
|-----|------|------|
| IMP-08① | seasonUid->Campaign 10 分钟缓存 | 不再每次拉 50 条列表 |
| IMP-08② | getSeasonalCampaignMaps 附 mapName/authorTime/goldTime（批量 1 次请求） | 地图列表直接含图名 |
| IMP-08③ | 新增 get_seasonal_zone_leaderboards（批量 Tool，5 图/批） | 整赛季 25+ 次调用 -> 1 次调用（内部 5-7 次网络请求） |
| IMP-09① | 全球榜页级缓存（map+offset，TTL 10 分钟） | 同会话重查/多玩家反查共享已扫页（实测 7 页/15.9s -> 0 页/0.88s） |
| IMP-09② | 未命中错误附 suggestionMaxRank 建议值 | 不再瞎试 maxRank 档位 |

验证：回归 37/37；批量 3 图实测 35.9s（3 次 O(1) 元数据批量 + 15 次榜单请求，限流 1.5 req/s 主导耗时）。

## 版本记录
- 2026-12-05 v1.0.1（tag mcp_trackmania_V1.0.1）：9 Tools + 时区输出 + zone 回退
- 2026-12-17 第四批完成后：10 Tools（含批量榜单）
- 2026-12-27 direction-5（12 Tools：+health_check +get_server_stats；regression 动态化 39 断言）
- 2026-12-30 SPEC_UNIFIED_WEEKLY 方案A（16 Tools：+get_weekly_current/maps/zone_leaderboard/player_record，series 参数统一 Shorts/Grands；旧 4 名保留为 deprecated 薄别名；regression T8-T10，53 断言全绿）

## 统一 Weekly（SPEC_UNIFIED_WEEKLY 方案A，已实现）

- `src/tools/weekly.ts`：4 个统一 handler，`series: "shorts"|"grands"`（默认 shorts）分发；`getWeeklyCampaignAt` + `pickWeeklyMap` 吸收两系列差异
- `campaignsApi.getWeeklyGrandsAt(grandOffset)`：length=1 高效取单期
- grands：每期 1 图（mapIndex 省略或 0）；weekOffset=全局序号偏移（0=最新一期）；输出附 series/grandName/calendarWeek
- `weekly-shorts.ts` 改为 thin wrapper（series="shorts"），旧 Tool 名不破坏；index.ts 旧 4 名 description 标 deprecated
- 回归：T8 grands 中国区榜 / T9 统一与别名一致性 / T10 grands 玩家成绩；T2 maxRank 提至 2000（隐藏分周 China top1 全球排名实测 1607）
- 实施方式：glm-subagent 契约绑定（禁 Bash）串行小任务 A1/A2a/A2b/B1/B2/C/D，主会话负责 build 与回归验证


## 已知技术债（迁自已完成的 SPEC.md）

- **双份参数定义**：src/index.ts 的 inputSchema（JSON Schema，对外契约）与 src/tools/*.ts 的 zod schema（运行时校验）是两套独立定义。zod 的 describe() 不对外暴露。两边不一致时对外说明与实际校验会脱节。当前以 index.ts 为唯一对外契约。后续可选优化：统一为单一来源（如 zod-to-json-schema 自动生成，注意它是 MCP SDK 传递依赖须保留）。
