# Trackmania MCP 手工测试清单

## 启动前准备

- [ ] 运行 `set-tm-env.ps1` 设置系统环境变量（需管理员权限）
- [ ] 重启终端 / Cursor / VS Code 使环境变量生效
- [ ] 验证环境变量：
  ```powershell
  $env:TM_SERVICE_LOGIN; $env:TM_SERVICE_PASSWORD; $env:TM_USER_AGENT; $env:TM_OAUTH_CLIENT_ID; $env:TM_OAUTH_CLIENT_SECRET
  ```
- [ ] 确认 `npm install` 已完成（`node_modules` 存在）

## 启动测试

```bash
cd C:\Users\<你的用户名>\Projects\mcp-trackmania
npm run dev
```
- [ ] 控制台输出：`Trackmania MCP Server running on stdio`
- [ ] 无报错信息

## Tool 功能测试（在 Continue 聊天中测试）

### 1. get_current_weekly_shorts（发现类）
```
输入: {}
预期: 返回当前 Weekly Shorts 活动名、seasonUid、5张图的 mapUid 和索引
```

### 2. get_weekly_shorts_zone_leaderboard（核心）
```
输入: { "mapIndex": 0, "zone": "China" }
预期: 返回该图在中国地区的前 5 名（rank 1-5，含 accountId、score、timeFormatted、zoneName、timestamp）
```

### 3. get_weekly_shorts_player_record（核心）
```
输入: { "mapIndex": 0, "accountId": "你的UUID", "zone": "China" }
预期: 返回该玩家全球排名 + 中国地区排名（若进前5）
```

### 4. get_seasonal_campaigns（发现类）
```
输入: { "length": 5 }
预期: 返回最近 5 个赛季活动（含 seasonUid、name、year、week、mapCount、时间范围）
```

### 5. get_seasonal_campaign_maps（发现类）
```
输入: { "seasonUid": "上一步获取的UUID" }
预期: 返回该赛季的所有地图列表（index、mapUid、position）
```

### 6. get_seasonal_zone_leaderboard（核心）
```
输入: { "seasonUid": "UUID", "mapIndex": 0, "zone": "China" }
预期: 返回该赛季第1张图在中国地区的前 5 名
```

### 7. get_seasonal_player_record（核心）
```
输入: { "seasonUid": "UUID", "mapIndex": 0, "accountId": "你的UUID", "zone": "China" }
预期: 返回该玩家全球排名 + 中国地区排名（若进前5）
```

### 8. get_club_map_zone_leaderboard（核心·俱乐部战役）
```
输入: { "club": "Arien", "campaign": "Miniverse", "mapIndex": 1, "zone": "China", "playerName": "reules1" }
预期: 返回该战役该图官方地区榜(默认China)前5 + 玩家地区/全球排名 + authorMedal(作者分数线) + beatAuthor
```

### 9. get_seasonal_zone_leaderboards（核心·批量 IMP-08）

```
get_seasonal_zone_leaderboards { seasonUid: "c61c3b42-f1ef-43a9-be77-ff0d8a8220a9", mapIndexes: [0,1,2], zone: "China" }
```
预期：一次返回 3 张图的地区前 5（含 mapName/authorTime/records/timestampLocal）。
整赛季模式：省略 mapIndexes 即查全部 25 图（内部 5 图/批）。
IMP-09：同会话重复查询同一玩家，第二次 pagesFetched 应显著下降（页缓存命中）。

### 10. get_server_stats（诊断）
```
输入: {}
预期: 返回服务器运行统计（启动时间、累计请求计数、缓存命中/未命中、限流等待等 stats 计数）
```

### 11. health_check（诊断）
```
输入: {}
预期: 返回健康判定：凭证有效且核心服务可达时 healthy: true；异常时 healthy: false 并附原因
```

## 边界情况测试

- [ ] mapIndex 越界（如 5、-1）→ 应返回错误信息
- [ ] 不存在的 zone 名称（如 "Mars"）→ 应返回 "未找到地区" 错误
- [ ] 不存在的 accountId → 应返回 "未在全球榜前100" 错误
- [ ] 当前无 Weekly Shorts 活动期 → 应返回相应错误

## 性能与限流验证

- [ ] 连续调用 3 次 Tool，间隔 < 1 秒 → 第 3 次应自动等待（1.5 req/s 限流生效）
- [ ] Token 过期后自动刷新 → 后续调用正常（无需重启）

## 常见错误排查

| 现象 | 原因 | 解决 |
|------|------|------|
| 401 Unauthorized | Service Account 凭证错误 | 核对 `.env` 或环境变量 |
| 403 Forbidden | User-Agent 不合规 / 权限不足 | 检查 TM_USER_AGENT 格式 |
| "未找到地区" | zone 名称拼写错误 | 用 `get_zones` 或官方列表核对 |
| 只有 5 条数据 | 地区榜 API 限制 | 属正常行为，全球榜可看 100 条 |

## 验收标准

- [ ] 16 个 Tool 全部在 Continue 中可见且可调用
- [ ] 16 个 Tool 均能返回有效数据（success: true）
- [ ] 错误输入返回友好错误信息（success: false, error: "..."）
- [ ] 限流生效，无 429 报错
- [ ] Token 自动刷新，长时间运行无需重启

---

## 调试技巧

```bash
# 查看详细日志（在 MCP 客户端日志中可见）
# 或临时在代码中添加 console.error 调试
```


---

## 自动化回归测试（regression.ts）

已提供可复用脚本 regression.ts，覆盖 11 个场景（含 T0 fixtures discovery），共 53 项断言。

### 运行
```powershell
cd C:\Users\<你的用户名>\Projects\mcp-trackmania
. .\load-env.ps1
npx tsx regression.ts
```

### 前置条件
环境变量已配置：TM_SERVICE_LOGIN / TM_SERVICE_PASSWORD / TM_USER_AGENT / TM_OAUTH_CLIENT_ID / TM_OAUTH_CLIENT_SECRET

### 覆盖范围
| 测试 | 断言项 |
|------|--------|
| T0 fixtures discovery | season / season player / weekly player discovered（3 断言：自动发现最新赛季、赛季榜测试玩家、Weekly Shorts 测试玩家） |
| T1 get_weekly_shorts_zone_leaderboard | success / seasonName / mapName / resolvedZoneName / records / playerName |
| T2 get_weekly_shorts_player_record | success / playerName / globalRank / zoneRank |
| T3 get_seasonal_zone_leaderboard | success / seasonName / mapName / authorTime / goldTime / mapType / playerName / vsAuthor |
| T4 get_seasonal_player_record (by accountId) | success / playerName / globalRank |
| T5 get_seasonal_player_record (by playerName) | success / accountId resolved / playerName echoed / accountId returned |
| T6 get_club_map_zone_leaderboard | success / campaignName / mapName / authorTime / authorMedal.time / zoneTop5 / player.* / 无 accountId 泄漏 |
| T7 get_weekly_shorts_zone_leaderboard (weekOffset=1) | success / seasonName / mapName / records / 往周 score 已解封(非 -1) |
| T8 get_weekly_zone_leaderboard (series=grands) | success / records / series=grands / grandName / calendarWeek / mapIndex=0 / playerName（7 断言，动态记录 grands top1） |
| T9 unified shorts == legacy alias | 统一工具与旧别名输出一致：top1 accountId / score / seasonUid（4 断言） |
| T10 get_weekly_player_record (series=grands) | success / globalRank / series=grands（3 断言，用 T8 动态发现的玩家） |

### 判定标准
- 成功输出：==== RESULT: N passed, 0 failed ====
- 存在失败时退出码为 1（可用于自动化流水线）

### 注意
- 动态发现模式：T0 自动从实时榜单发现测试玩家与最新赛季，无需手工维护常量；网络不可达时 T0 报 FATAL 并退出（区分网络问题与代码问题）
- T2 的 maxRank 已提升至 2000：隐藏分周 China top1 全球排名可能很深（实测 1607），500 不足以覆盖

---

## ID 还原能力速查（当前已实现）

| 原始 UUID | 还原字段 | 数据源 |
|-----------|----------|--------|
| seasonUid | seasonName | Live /campaign/* |
| zoneId | resolvedZoneName | Core /zones/ |
| mapUid | mapName / mapType / collectionName | Live /token/map/get-multiple |
| accountId | playerName | OAuth /api/display-names |

附带：authorTime / goldTime / vsAuthor / beatAuthor（是否跑赢作者）；authorMedal {time, score}（作者勋章分数线，俱乐部 Tool）


---

## 排查：playerName 全为 null（两种病因，先判别再处置）

症状相同（playerName=null），但根因有两种，处置完全不同。**先按判别法定位病因**：

| 病因 | 根因 | 关键判别特征 | 处置 |
|------|------|-------------|------|
| **A：OAuth 变量未传子进程** | 配置问题 | **所有图恒 null**；本地 regression 通过 | 修 Continue env 块 + 重启 IDE |
| **B：OAuth 请求超时/失败降级** | 网络问题 | **同账号一图 null 另一图有名**；间歇性；nameResolved:false 标记 | 直接重试（失败 id 有 5 分钟负缓存） |

> ⚠️ 勿误判：2026-11-28 会话曾把病因 B 误判为 A（6 位玩家匿名实为超时降级），
> 详见 MCP_Trackmania_诊断与改进清单_v1.json E2/E5。新版已通过分批+重试+负缓存缓解。

### 病因 A 的排查步骤（配置问题）

按以下顺序排查：

| 检查项 | 说明 |
|--------|------|
| 1. Continue config.yaml 的 env 块 | 必须同时列出 TM_OAUTH_CLIENT_ID 与 TM_OAUTH_CLIENT_SECRET；只列 Service Account 的 3 个变量会导致子进程读不到 OAuth 变量 |
| 2. secrets 是否已定义 | TM_OAUTH_CLIENT_ID / TM_OAUTH_CLIENT_SECRET（与 TM_SERVICE_* 同样的定义方式） |
| 3. 是否重启 IDE | 改 config.yaml 后必须完全重启 Cursor / VS Code |
| 4. OAuth 应用是否选 Confidential | 注册时选错会导致取 token 失败 |
| 5. 缓存是否含错误数据 | 可删除 .cache/account-names.json 后重试 |

本地验证命令（手动设 5 个变量）：
```powershell
cd C:\Users\<你的用户名>\Projects\mcp-trackmania
npx tsx regression.ts
```
若本地通过但 Continue 中为 null，则 100% 是 Continue 未传 OAuth 变量。

### 病因 B 的判别与处置（网络问题）

出现以下任一特征即为病因 B（非配置问题，勿乱动 env）：

- **同账号一张图 null、另一张图有名**（关键特征：批次/时点不同，请求成败不同）
- 间歇性：重试同一查询，null 的条目可能变有名
- 新版输出带 nameResolved:false / 顶层 incomplete:true + incompleteDetail（名字解析失败但成绩数据完整）
- MCP stderr 有 [OAuth] 名字解析第N次失败/最终失败 日志（分批重试记录）
- 缓存时间戳佐证：%LOCALAPPDATA%\mcp-trackmania\account-names.json 写入时间与查询时刻对应

处置：直接重试即可（失败 id 已进 5 分钟负缓存，稍后重查会重新请求）；
持续失败检查网络可达性（api.trackmania.com）。


---

## player record 类 Tool 的入参（accountId / playerName 二选一）

get_weekly_shorts_player_record 与 get_seasonal_player_record 现已支持两种方式指定玩家：

| 入参 | 说明 |
|------|------|
| accountId | 玩家 UUID（原方式，兼容） |
| playerName | 玩家显示名（内部经 OAuth name 转 id 解析） |

规则：二者至少提供一个；同时提供时 accountId 优先。

示例（按名字查）：
```
get_seasonal_player_record { seasonUid: "c61c3b42-...", mapIndex: 24, playerName: "plixy999", zone: "China", maxRank: 1000 }
```
预期：accountId 被解析为 001c2583-...，playerName 回显 plixy999。

### 相关缓存
- 缓存目录（IMP-01 起固定锚定，与启动 cwd 无关）：%LOCALAPPDATA%/mcp-trackmania/
  - account-names.json（id 转 name，TTL 30 天——依据 Ubisoft 官方改名冷却）
  - account-ids.json（name 转 id，TTL 30 天）
  - zones.json（zoneId 转 name，TTL 7 天）
- 解析失败负缓存 5 分钟（内存级，不落盘）
- 过期条目 stale 返回旧名（stale-while-revalidate）
- 改名后旧名失效（30 天可改一次）；如需强制刷新可删除上述缓存文件
- 历史遗留：旧版缓存曾散落在项目 .cache/ 或 F 盘 ai_tool_path/.cache（E3 cwd 漂移产物），已合并迁移，可安全删除
