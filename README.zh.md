[English](README.en.md) | [中文](README.zh.md) | [🏠 Home](README.md)

# trackmania-mcp

> Windows 本地 MCP 服务：通过 **Nadeo 官方 API** 查询 Trackmania 排行榜成绩
> （Weekly Shorts / 赛季 Campaign / 俱乐部战役），可接入任意支持 MCP 的 AI 客户端。

---

## 功能

| Tool | 说明 |
|------|------|
| `get_current_weekly_shorts` | 当前周 Weekly Shorts 信息（含 5 张图）（deprecated 别名） |
| `get_weekly_shorts_maps` | 指定周的 5 张图列表（支持往周）（deprecated 别名） |
| `get_weekly_shorts_zone_leaderboard` | 指定周 + 指定图 + 指定地区的排行榜（前 5）（deprecated 别名） |
| `get_weekly_shorts_player_record` | 指定周某玩家的成绩（全球排名 + 可选地区排名）（deprecated 别名） |
| `get_weekly_current` | 【统一】当前 Weekly Shorts/Grands 活动信息（series 切换） |
| `get_weekly_maps` | 【统一】指定偏移的地图列表（grands 恒 1 图） |
| `get_weekly_zone_leaderboard` | 【统一】Shorts/Grands 地区排行榜（前 5） |
| `get_weekly_player_record` | 【统一】Shorts/Grands 玩家成绩（全球 + 可选地区排名） |
| `get_seasonal_campaigns` | 赛季活动列表 |
| `get_seasonal_campaign_maps` | 指定赛季的地图列表 |
| `get_seasonal_zone_leaderboard` | 赛季图 + 指定地区排行榜（前 5） |
| `get_seasonal_player_record` | 赛季图某玩家成绩 |
| `get_club_map_zone_leaderboard` | 俱乐部活动（战役）指定图的官方地区榜 + 玩家定位 |
| `get_seasonal_zone_leaderboards` | 【批量】一次查赛季多张图/整赛季的地区榜（每图前 5） |
| `get_server_stats` | 运行统计（调用次数 / API 请求数 / 缓存命中率 / 运行时长） |
| `health_check` | 健康自检（探测 Core/Live/OAuth API 可达性 + Token 有效性） |

**特色**：所有 UUID 自动还原为可读信息（赛季名 / 地图名 / 玩家名 / 地区名）；
附带 `authorTime` / `goldTime` / `authorMedal` / `vsAuthor` / `beatAuthor`。

> 说明：往周成绩已解封（真实用时），当周成绩被 Nadeo 隐藏（返回 `-1`）。

---

### 统一 Weekly 工具（series 参数）

4 个 `get_weekly_*` 工具通过 `series: "shorts" | "grands"`（默认 `"shorts"`）合并 **Weekly Shorts** 与 **Weekly Grands**。

- **shorts**：每周 5 图；`mapIndex` 0-4 必填；`weekOffset` = 日历周偏移（0=本周）。
- **grands**：每期仅 1 图；`mapIndex` 省略（或 0）；`weekOffset` = 全局序号偏移（0=最新一期，如 Week Grand 107 对应日历周 53）。输出附 `series`，grands 另附 `grandName` 与 `calendarWeek` 消除命名歧义。
- 旧名 `get_weekly_shorts_*` / `get_current_weekly_shorts` 保留为 **deprecated 薄别名**（内部 `series="shorts"`），建议改用统一名。

---

## 前置条件

| 项 | 要求 |
|----|------|
| 操作系统 | **Windows 10 / 11** |
| Node.js | **≥ 20**（下载：https://nodejs.org/ ，或 `winget install OpenJS.NodeJS`） |
| 终端 | PowerShell（7 或自带 5.1） |
| 账号 | Trackmania 账号（用于创建 Service Account） |

---

## 快速开始

### 1) 获取代码

```powershell
git clone https://github.com/YOUR_GITHUB_USERNAME/trackmania-mcp.git
cd trackmania-mcp
```
（或下载仓库 ZIP 解压；若项目已在本地，直接跳过本步骤。）

### 2) 安装依赖并编译

```powershell
npm install
```
> `npm install` 会自动执行编译（`prepare` 钩子），产出 `dist/`。

### 3) 设置环境变量

凭证获取方式见下方「获取凭证」。两种配置方式任选：

**方式一：系统环境变量（推荐，一劳永逸）**

```powershell
[Environment]::SetEnvironmentVariable('TM_SERVICE_LOGIN',     '你的login',     'User')
[Environment]::SetEnvironmentVariable('TM_SERVICE_PASSWORD',  '你的password',  'User')
[Environment]::SetEnvironmentVariable('TM_USER_AGENT',        'TrackmaniaMCP / yourname / you@example.com', 'User')
# 可选（玩家名解析）：
[Environment]::SetEnvironmentVariable('TM_OAUTH_CLIENT_ID',     '你的Identifier', 'User')
[Environment]::SetEnvironmentVariable('TM_OAUTH_CLIENT_SECRET', '你的Secret',     'User')
```

**方式二：.env 文件**

1. 复制项目根目录的 `.env.example` 为 `.env`
2. 编辑 `.env`，填入你的真实凭证（`.env` 已被 .gitignore 排除，不会入库）

> 无论哪种方式，设置后都需**重启终端 / IDE** 才能生效。

自检：
```powershell
$env:TM_SERVICE_LOGIN   # 应输出你的 login
```

### 4) 配置你的 MCP 客户端

见下方「客户端配置」章节。

### 5) 重启客户端（Cursor / VS Code / Claude Desktop 等）

---

## 获取凭证

### 环境变量总览（5 个）

| 变量名 | 必填 | 来源 | 示例 |
|--------|:---:|------|------|
| `TM_SERVICE_LOGIN` | 是 | [Service Account](https://www.trackmania.com/player/service-account) 创建后生成的 login | `svc_abc123...` |
| `TM_SERVICE_PASSWORD` | 是 | 同上，创建时生成的 password（**只显示一次**） | `xYz987...` |
| `TM_USER_AGENT` | 是 | 自定义，格式 `项目名 / 昵称 / 邮箱`（Nadeo 官方强制要求） | `TrackmaniaMCP / yourname / you@example.com` |
| `TM_OAUTH_CLIENT_ID` | 可选 | [OAuth 应用](https://api.trackmania.com) 的 Identifier | `a1b2c3...` |
| `TM_OAUTH_CLIENT_SECRET` | 可选 | 同上，OAuth 应用的 Secret | `d4e5f6...` |

> 必填 3 个（Service Account 2 + User-Agent 1）；OAuth 2 个可选——不填则玩家名显示为 `null`，其余功能不受影响。

### A. Service Account（必需）

1. 打开 https://www.trackmania.com/player/service-account
2. 用**育碧账号**登录
3. 点击 **Create service account**
4. **立即保存**生成的 `login` 与 `password`（**只显示一次**）

### B. OAuth 应用（可选，用于把 accountId 解析为玩家名）

1. 打开 https://api.trackmania.com ，用育碧账号登录
2. 点击 **Create an OAuth2 Application**
3. **Confidential 必须选 Confidential**（创建后不可改）
4. 保存 **Identifier** 与 **Secret**

### C. User-Agent（必填，Nadeo 官方强制要求）

格式：`项目名 / 昵称 / 邮箱`，例如 `TrackmaniaMCP / yourname / you@example.com`

---

## 客户端配置

> 适用于使用 `mcpServers` 的客户端（Claude Desktop / Cursor / Cline / Windsurf）。

### 方式 A：npx（推荐，需已发布到 npm）

```json
{
  "mcpServers": {
    "trackmania-mcp": {
      "command": "npx",
      "args": ["-y", "trackmania-mcp@latest"],
      "env": {
        "TM_SERVICE_LOGIN": "<你的 Service Account 登录名>",
        "TM_SERVICE_PASSWORD": "<你的 Service Account 密码>",
        "TM_USER_AGENT": "TrackmaniaMCP / <你的昵称> / <你的邮箱>",
        "TM_OAUTH_CLIENT_ID": "<可选>",
        "TM_OAUTH_CLIENT_SECRET": "<可选>"
      }
    }
  }
}
```

| 客户端 | 配置文件 | 顶层键 |
|--------|----------|--------|
| Claude Desktop | `%APPDATA%\Claude\claude_desktop_config.json` | `mcpServers` |
| Cursor | `%USERPROFILE%\.cursor\mcp.json` | `mcpServers` |
| VS Code（推荐） | `<工作区>\.mcp.json` | `mcpServers` |
| VS Code（专用） | `<工作区>\.vscode\mcp.json` | `servers` |
| Cline | 扩展设置 / `cline_mcp_settings.json` | `mcpServers` |
| Windsurf | `%USERPROFILE%\.codeium\windsurf\mcp_config.json` | `mcpServers` |

> Continue 使用**列表格式**，完整示例见 `continue-config.yaml.example`。Continue 只传递 `env` 块中显式列出的变量，故 5 个变量必须全部写上。

### 方式 B：本地编译产物（未发布 npm 时使用）

```json
{
  "mcpServers": {
    "trackmania-mcp": {
      "command": "node",
      "args": ["C:/Users/YOUR_USERNAME/trackmania-mcp/dist/index.js"],
      "env": { "...": "同上 5 个变量" }
    }
  }
}
```
> 路径用正斜杠 `/`，Windows 也认。若已在系统环境变量配好这 5 个变量，`env` 块可整体省略。

---

## HTTP 桥接（可选）

只支持 HTTP 传输、不支持 stdio 的 Agent 平台（本机或远程均可）可通过桥接接入本服务；
**stdio 仍是主形态**（`src/index.ts`），16 个工具契约零变化，桥接只是外挂壳。
本机 stdio 客户端（Claude Desktop / Cursor 等）无需桥接，仍按上方「客户端配置」接入。

### 端点

| 项 | 值 |
|----|----|
| URL | `http://127.0.0.1:8767/mcp` |
| 传输 | stateless Streamable HTTP（每请求独立，无会话保持） |
| 监听 | 仅本机回环 `127.0.0.1`，非回环来源一律 `403` |

> `GET /mcp` 返回 `405`，客户端自动降级为纯 POST；stdio 子进程懒加载——桥接启动时不拉起子进程，首个请求才拉起。

### 启动 / 停止 / 状态

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-bridge.ps1            # 启动（默认闲置回收）
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-bridge.ps1 -Check     # 状态
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-bridge.ps1 -Stop      # 停止
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-bridge.ps1 -Restart   # 重启
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-bridge.ps1 -ForQianwen # 千问Go 便利预设：跟随宿主进程，宿主退出桥接自动退出
```

### 闲置自动回收（默认行为）

- 默认 **30 分钟**无任何 `/mcp` 请求**且无在途调用**时，自动回收 stdio 子进程，释放其内存、句柄与到上游 Nadeo 服务的连接；
- **HTTP 壳保持在线**：端口继续监听，桥接进程不退出；下次任意请求自动唤醒（懒加载重新拉起）子进程，工具结果不受影响；
- 平台侧**零报错**、无需人工重启——对只支持 HTTP 的平台表现为「无感休眠 / 自动唤醒」；
- 在途调用期间绝不回收；任何新请求都会刷新闲置计时；
- `-IdleTimeoutMin 0` 关闭闲置回收；`-IdleAction exit` 可改为整体退出（端口关闭，需外部脚本再次拉起）。

### 三层生命周期信号

三层信号按平台能力自由组合：不带任何参数时默认只启用信号③（跨机器 / Docker / 远程通用兜底）；本机平台可叠加信号①。

| 信号 | 触发 | 默认动作 |
|------|------|----------|
| ① 宿主进程跟随 | `-ParentPids` / `-ParentNames` / `-ForQianwen`；连续 **3 次**探测宿主全部消失才触发 | `exit` |
| ② DELETE /mcp 会话终止 | 平台实现标准 DELETE；**30s** 宽限期内任何新请求取消回收 | `recycle` |
| ③ 滑动闲置超时 | 默认 **30 分钟**无活动且无在途调用；唯一不依赖平台配合的兜底 | `recycle` |

> 动作说明：`recycle` 只回收 stdio 子进程，HTTP 壳在线待命、下次请求自动唤醒；`exit` 整个桥接连同子进程一起退出。

### 关键参数（start-http-bridge.ps1）

| 参数 | 默认 | 说明 |
|------|------|------|
| `-Port` | `8767` | HTTP 监听端口 |
| `-IdleTimeoutMin` | `30` | 闲置回收阈值（分钟）；`0` 关闭 |
| `-IdleAction` | `recycle` | 闲置动作：`recycle`（仅回收子进程）/ `exit`（整体退出） |
| `-OnParentExit` | `exit` | 宿主消失时的动作 |
| `-ParentPids` / `-ParentNames` | 空 | 跟随的宿主进程 PID / 进程名（逗号分隔） |

> `-ForQianwen` 只是脚本层便利预设：探测千问Go 主进程并跟随，宿主退出桥接自动退出。

> 运维端点（仅回环）：`GET /__bridge/status` 查看运行状态；`POST /__bridge/shutdown` 温和停止。

凭证仍只经环境变量传递，不落盘、不进日志；Windows 下缺失项自动从注册表 `HKCU\Environment` 兜底读取（前 3 项缺失仅告警不拒启）。

详细设计与参数总表见 [SPEC_HTTP_BRIDGE.md](SPEC_HTTP_BRIDGE.md)。

---

## 使用示例（自然语言即可）

```
查询当前 Weekly Shorts 的信息
查询中国区第 2 张图的排行榜前 5
查询玩家 plixy999 在 Weekly Shorts 第 1 张图的成绩
查询上周（weekOffset=1）中国区的排行榜
查询赛季 Summer 2026 第 24 张图中国区前 5
查询俱乐部 Arien 的 Miniverse 活动第 1 张图的中国区榜单，并定位玩家 reules1
一次查询 Summer 2026 整赛季 25 张图的中国区榜单
检查一下服务健康状态
看看各工具的调用统计
```

---

## 工作原理

```
你的 AI 客户端  ──MCP(stdio)──▶  trackmania-mcp
                                   │
                                   ├─ Service Account ─▶ Nadeo 官方 API（排行榜/地图/记录）
                                   └─ OAuth 应用      ─▶ api.trackmania.com（accountId ↔ 玩家名）
```

| 机制 | 说明 |
|------|------|
| 认证 | Service Account（Basic Auth → Token）；OAuth Client Credentials（仅解析名字） |
| 限流 | 全局 **1.5 req/s**（遵守 Nadeo 的 ≤2 req/s 建议） |
| 缓存 | `%LOCALAPPDATA%/mcp-trackmania/`：zones（7 天）、account-names/ids（30 天，依据 Ubisoft 改名冷却）、全球榜页缓存（10 分钟）、失败负缓存（5 分钟） |
| 降级 | 未配 OAuth → 玩家名显示 `null`，其余功能不受影响 |

---

## 安全与合规

- 凭证只存在**本机**环境变量 / `.env`，不上传任何第三方
- 数据全部来自 **Nadeo 官方 API**（无第三方社区服务）
- 遵守官方速率建议（≤2 req/s），内置 1.5 req/s 限流
- 请使用合规的 `User-Agent`；禁止自动化刷榜等滥用
- 若 `.env` 泄露，请到 Service Account 页面**重置密码**

---

## 常见问题

| 现象 | 原因 / 解决 |
|------|------------|
| `缺少必需的环境变量` | 未配置或未重启终端/IDE；按「设置环境变量」配置后**重启** |
| `playerName` 全是 `null` | 未配置 `TM_OAUTH_CLIENT_ID/SECRET`（可选功能） |
| `MCP error -32000 Connection closed` | 服务启动失败；用 `node dist/index.js` 手动跑一次看报错 |
| 请求超时 | 网络需能访问 `prod.trackmania.core.nadeo.online` / `api.trackmania.com` |
| 当周成绩为 `-1` | **正常**——Nadeo 在当前周隐藏成绩；用 `weekOffset` 查往周可见真实用时 |
| 地区榜只有 5 条 | **正常**——API 限制；全球排名靠 `maxRank` 深查 |

---

## 开发

```powershell
npm run dev          # tsx 直跑
npm run check        # 类型检查（tsc --noEmit）
npm run build        # 编译到 dist/
npm run regression   # 回归测试（需先配置环境变量）
```

---

## 许可证

[CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/) — 公有领域奉献，无任何限制。
详见仓库 [LICENSE](LICENSE) 文件。