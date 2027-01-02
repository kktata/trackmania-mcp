# SPEC — HTTP→stdio 通用桥接器（http-bridge）

> 项目: mcp-trackmania
> 范围: 仅描述 `src/http-bridge.ts`（桥接核心）与 `start-http-bridge.ps1`（启停脚本）
> 不含: stdio 主形态（`src/index.ts`，16 工具契约）——**零改动**，见 SPEC.md

---

## 1. 背景与目标

1. **stdio 仍是主形态**：`src/index.ts` 与 16 个工具契约不做任何修改；桥接只是外挂壳。
2. **通用 HTTP 出口**：把任意 stdio MCP 服务暴露为本机回环 Streamable HTTP（**stateless**）端点，
   供只支持 HTTP 传输、不支持 stdio 的 Agent 平台接入（本机或远程均可）。
3. **核心无平台硬编码**：不写死任何进程名/平台特征；宿主跟随目标只由外部参数显式传入。
4. **生命周期自动回收**：stdio 子进程是唯一的长驻资源，三层触发信号（§4）按平台能力自由组合，
   保证无人使用时子进程被回收、需要时自动唤醒。

## 2. 请求路径（/mcp，stateless）

| 方法 | 行为 |
|------|------|
| `POST /mcp` | **每请求**新建 `Server` + `StreamableHTTPServerTransport({ sessionIdGenerator: undefined })`（无会话、无状态）。`ListToolsRequestSchema` → 转发子进程 `listTools()`；`CallToolRequestSchema` → 转发 `callTool(params, undefined, { timeout: 180000 })`。响应结束即销毁本请求的 Server/Transport |
| `GET /mcp` | `405`（`Allow: POST, DELETE`）。MCP Streamable HTTP 规范允许：不提供 GET SSE 流时返回 405，客户端自动降级为纯 POST |
| `DELETE /mcp` | `200` 接受会话终止 + 启动断连宽限计时（§4 信号②） |
| 其他方法 | `405`（`Allow: POST, DELETE`） |

每请求新建 Server/Transport 是 stateless 模式的代价（无会话保持、无跨请求状态），换来零清理负担与
崩溃隔离；典型工具调用频率下开销可忽略（见审查报告建议项）。

## 3. ChildSupervisor：子进程监督器

| 机制 | 行为 |
|------|------|
| 懒加载 | 桥接启动时**不**拉起 stdio 子进程；首个需要子进程的请求才拉起 |
| single-flight | 启动/回收/失效/关停全部经**串行 Promise 链互斥**排队；并发请求共享同一次启动，不产生孤儿或重复拉起 |
| 在途保护 | `activeCalls` 计数保护真实调用（锁外并发执行）；`activeCalls > 0` 时 `recycle()` 直接跳过（返回 false，下一轮再试），**绝不回收在用子进程** |
| 存活校验 | acquire 前用零信号探测（`process.kill(pid, 0)`，EPERM 视为存活）校验缓存子进程 PID；已死则清引用重新拉起 |
| 崩溃自愈 | 非主动回收导致的 `onclose`（仅当引用仍指向该 transport）清空旧引用；下次请求自动重连新子进程 |
| 瞬时失效重试 | 调用报 `Not connected / transport closed / Connection closed` 类错误且无其他在途调用时：`invalidate()` 旧实例（close 竞 2s + forceKillTree）后**重试一次**。全部工具为幂等只读查询，重试无副作用 |
| 失败清理 | `connect()` 失败即 `forceKillTree` 清理已孵化进程，不留半启动子进程 |

## 4. 三层生命周期触发信号

无任何生命周期 flag 时的默认形态 = **纯信号③**（懒加载 + 闲置回收），跨平台通用；
本机平台可叠加信号①，实现标准 DELETE 的平台可叠加信号②。

### 4.0 信号总表

| # | 信号 | flag | env | 默认值 | 动作 |
|---|------|------|-----|--------|------|
| ① | 宿主 PID 跟随 | `--parent-pid` | `TM_BRIDGE_PARENT_PIDS`（逗号分隔） | 空=不启用 | `--on-parent-exit`（默认 `exit`） |
| ① | 宿主进程名跟随 | `--parent-name` | `TM_BRIDGE_PARENT_NAMES`（逗号分隔；Win 走 CIM `Win32_Process`，非 Win 退化 `ps -eo pid,args`） | 空=不启用 | 同上 |
| ① | 跟随拉起者 | `--watch-ppid` | `TM_BRIDGE_WATCH_PPID=1`（或 `true`） | 关 | 同上 |
| ① | 探测节奏 | `--parent-poll-ms` | `TM_BRIDGE_PARENT_POLL_MS` | 3000（min 500） | — |
| ① | 消失容忍 | `--parent-miss-limit` | `TM_BRIDGE_PARENT_MISS_LIMIT` | 3（min 1） | 连续 N 次探测**全部消失**才触发 |
| ② | DELETE 宽限 | `--disconnect-grace-ms` | `TM_BRIDGE_DISCONNECT_GRACE_MS` | 30000（min 0） | `--on-disconnect`（默认 `recycle`） |
| ③ | 闲置超时 | `--idle-timeout-ms` | `TM_BRIDGE_IDLE_TIMEOUT_MS` | 1800000（30 分钟；0=关闭） | `--idle-action`（默认 `recycle`） |

### 4.1 信号① 宿主进程跟随（本机平台）

- 三种跟随源（PID 列表 / 进程名列表 / 拉起者 PPID）任一判定存活即算存活；连续 `parentMissLimit`
  次探测**全部消失**才触发，避免单次抖动误杀。
- **parentExitFired 一次性锁存**：触发过一次动作后不再重复触发，防止 recycle 后新请求拉起的子进程
  被下一轮探测反复杀掉；任一被监控宿主**重新上线**时自动解锁并复位 missCount，恢复监控能力。
- `--watch-ppid` 以启动时的 `process.ppid` 为基准，要求 PPID 未变且该 PID 仍存活（其时效性局限见审查报告）。

### 4.2 信号② MCP 会话终止（实现标准 DELETE 的平台）

- 收到 `DELETE /mcp` → 回 200 并记 `lastExplicitDisconnectAt`，启动宽限计时（扫描间隔
  `max(100, min(grace/4, 2000))ms`）。
- **宽限内任何新 `POST /mcp` 取消计划**（回 0），适配多客户端共存：一个客户端断开，其他客户端仍
  在用则不回收。
- 纯短连接平台（从不发 DELETE）永远不会触发本信号。

### 4.3 信号③ 滑动闲置超时（跨机器 / Docker / 远程 / 云端通用兜底）★重点

- 条件：距最后一次任意 `/mcp` 活动 ≥ `idleTimeoutMs` **且** `activeCalls === 0`（在途调用期间绝不触发）；
  扫描精度 `max(250, min(timeout/4, 5000))ms`。设 `0` 关闭。
- 适用场景：平台与桥接**不在同一台机器**（远程/云端 SaaS）时，信号①（本机进程探测）与信号②
  （需平台实现 DELETE）都不可用，闲置超时是唯一不依赖平台配合的可靠兜底。
- **recycle 语义（必须写透）**：
  - 只回收 **stdio 子进程**（`node dist/index.js`），释放其内存、句柄与到上游 Nadeo 服务的连接；
  - **HTTP 壳保持在线**：端口仍处于监听，桥接进程不退出；
  - 下次**任意** `/mcp` 请求经懒加载自动重新拉起子进程，工具结果不受影响；
  - 平台侧**零报错**、无需人工重启桥接——对只支持 HTTP 的平台表现为"无感休眠/自动唤醒"；
  - 闲置条件持续为真且子进程已回收时，后续每轮检查直接跳过（无可回收对象），不会反复误杀
    新拉起的子进程；新请求到达会刷新活动时间戳，闲置计时重新开始。
- `exit` 则整个桥接连同子进程一起退出，需外部脚本/守护再次拉起。

### 4.4 两级动作对照

| 动作 | 范围 | 之后 | 适用 |
|------|------|------|------|
| `recycle` | 仅 stdio 子进程（close 竞 6500ms + forceKillTree 兜底） | HTTP 壳在线待命，下次请求自动唤醒 | 闲置/断连默认值；服务连续性优先 |
| `exit` | 整个桥接 + 子进程（见 §7 退出序列） | 端口关闭，需外部重启 | 宿主退出默认值；彻底退场 |

## 5. 参数总表

| flag | env | 默认 | 约束 / 说明 |
|------|-----|------|-------------|
| `--port` | `TM_MCP_HTTP_PORT` | 8767 | 整数 1..65535；**非法值静默回退 8767**（无告警，见审查报告） |
| `--stdio-entry` | `TM_BRIDGE_STDIO_ENTRY` | `dist/index.js`（构建产物同目录 index.js） | 不存在则启动即抛错；子进程 `cwd` = 入口**上上级目录**（默认即项目根） |
| `--parent-pid` | `TM_BRIDGE_PARENT_PIDS` | 空 | 逗号分隔 PID；非法项静默过滤 |
| `--parent-name` | `TM_BRIDGE_PARENT_NAMES` | 空 | 逗号分隔进程名；不排除任何特定软件（-ForQianwen 只是脚本层预设） |
| `--watch-ppid` | `TM_BRIDGE_WATCH_PPID` | 关 | 值为 `1`/`true` 时启用 |
| `--parent-poll-ms` | `TM_BRIDGE_PARENT_POLL_MS` | 3000 | min 500；非法/低于下限回退默认 |
| `--parent-miss-limit` | `TM_BRIDGE_PARENT_MISS_LIMIT` | 3 | min 1 |
| `--on-parent-exit` | `TM_BRIDGE_ON_PARENT_EXIT` | exit | 枚举 `recycle\|exit`，非法回退默认 |
| `--disconnect-grace-ms` | `TM_BRIDGE_DISCONNECT_GRACE_MS` | 30000 | min 0 |
| `--on-disconnect` | `TM_BRIDGE_ON_DISCONNECT` | recycle | 枚举同上 |
| `--idle-timeout-ms` | `TM_BRIDGE_IDLE_TIMEOUT_MS` | 1800000 | min 0；0=关闭 |
| `--idle-action` | `TM_BRIDGE_IDLE_ACTION` | recycle | 枚举同上 |

flag 支持 `--flag value` 与 `--flag=value` 两种写法；env 仅在对应 flag 缺省时生效。
子进程环境 = 桥接进程环境全量复制 + 5 个 TM_* 凭证兜底注入（§6）。

## 6. 运维端点（仅回环）

### GET /__bridge/status

| 字段 | 含义 |
|------|------|
| ok / pid / ppid | 固定 true / 桥接进程 PID / 父进程 PID |
| port | 生效端口 |
| stopping | 是否处于退出流程 |
| childRunning / childPid | stdio 子进程是否在 / 其 PID |
| activeCalls | 在途工具调用数 |
| lastActivityAgeMs | 距最后一次 /mcp 活动的毫秒数 |
| pendingDisconnect | 是否有未到期的 DELETE 宽限计划 |
| config | parentPids / parentNames / watchPpid / onParentExit / idleTimeoutMs / idleAction / disconnectGraceMs / onDisconnect |

### POST /__bridge/shutdown

先回 `200 {"ok":true,"stopping":true}`，延迟 50ms 后走 exit 序列（§7）；非 POST 返回 405。

## 7. 退出序列（exit 动作 / shutdown / 信号）

```
置 stopping → 清定时器 → httpServer.close() + closeAllConnections()
→ supervisor.shutdown()（与 8000ms 定时竞速）→ forceKillTree → exit(0)
```

- `forceKillTree`：Win 用 `taskkill /PID <pid> /T /F`（杀整树）；非 Win `SIGKILL`（仅单 PID，局限见审查报告）。
- `process.on("exit")` 同步兜底：按当前已知 childPid 直接强杀，防止异步路径未跑完留下孤儿。
- `SIGINT` / `SIGTERM` / `SIGHUP` 均触发 exit 动作；performAction 以 `stopping` 幂等，重复触发无害。

## 8. 安全边界

| 项 | 行为 |
|----|------|
| 监听地址 | 仅 `127.0.0.1`；来源校验白名单 `127.0.0.1` / `::1` / `::ffff:127.0.0.1`，其余一律 `403` |
| 请求体 | 累计 > 16MB → `413` |
| 坏 JSON | `400`，JSON-RPC `-32700 Parse error` |
| stopping 中 | `/mcp` 一律 `503`（`-32000`） |
| 其他路径 | `404` |
| 凭证 | `TM_SERVICE_LOGIN` / `TM_SERVICE_PASSWORD` / `TM_USER_AGENT` / `TM_OAUTH_CLIENT_ID` / `TM_OAUTH_CLIENT_SECRET` 只经环境变量传递；Windows 下缺失项从注册表 `HKCU\Environment` 兜底读取（`reg.exe query`，兼容 REG_EXPAND_SZ）；**前 3 项缺失仅告警不拒启**；不落盘、不进日志 |
| 日志 | `TM_BRIDGE_LOG_FILE` 指定时自写日志（同时写 stderr）：时间戳/状态/PID/入口路径等，无凭证内容；子进程 stderr 以 pipe 逐行转写日志（`[stdio 时间] …`） |

## 9. start-http-bridge.ps1 用法（Windows）

纯 ASCII 编写：PowerShell 5.1 读取**无 BOM 的 UTF-8** 脚本时，中文等非 ASCII 字符会导致
ParserError，故脚本注释与输出全部英文。

### 9.1 参数表

| 参数 | 默认 | 说明 |
|------|------|------|
| `-Check` | — | 只探测：端口监听 + PID 列表 + `/__bridge/status` 摘要 |
| `-Stop` | — | 停止流程（见 9.3） |
| `-Restart` | — | 先 Stop 再启动 |
| `-ForQianwen` | — | **仅便利预设**（非核心硬编码）：探测 `qianwen.exe` 主进程（CommandLine 排除 `--type=`）→ 有存活主进程则传 `--parent-pid <pids>`，否则回退 `--parent-name qianwen.exe` |
| `-ParentPids` / `-ParentNames` | 空 | 透传 `--parent-pid` / `--parent-name` |
| `-IdleTimeoutMin` | 30 | 换算为 `--idle-timeout-ms` |
| `-IdleAction` | recycle | `ValidateSet(recycle, exit)` |
| `-OnParentExit` | exit | `ValidateSet(exit, recycle)`；仅显式给了 parent 参数时才传 |
| `-Port` | 8767 | 同步传 `--port` 与 `TM_MCP_HTTP_PORT` |

### 9.2 运行时文件（`%LOCALAPPDATA%\mcp-trackmania\`）

| 端口 | PID 文件 | 日志文件 |
|------|----------|----------|
| 8767（默认） | `http-bridge.pid` | `http-bridge.err.log` |
| 其他端口 | `http-bridge-<port>.pid` | `http-bridge-<port>.log` |

日志路径经 `TM_BRIDGE_LOG_FILE` 传入，由桥接自写；`Start-Process` **不带**重定向参数——调用方
持有管道句柄会令父 shell 的 stdout 永不关闭（假超时），故刻意不重定向。

### 9.3 停止流程（-Stop / -Restart）

1. TCP 探测端口；若在监听：读 `/__bridge/status` 取 `childPid` → POST `/__bridge/shutdown`；
2. 10 秒内每 300ms 轮询端口关闭（温和退出）；
3. 兜底 `taskkill /PID /T /F` 残留树（命令行含入口的 node.exe + PID 文件中的存活 node + childPid）；
4. 删除 PID 文件；
5. 核验：端口不再监听且目标进程清零，否则 `exit 1`。

启动侧：补齐 **User 级 5 个 TM_*** 环境变量到当前会话 → `Start-Process node dist\http-bridge.js …`
（Hidden）→ 写 PID 文件 → 25 秒内每 500ms 探测就绪；node 进程先死则 `[FAIL]`，`exit 1`。

## 10. 实测结论（10 项生命周期场景全部通过）

1. **千问Go 为 HTTP 短连接**：空闲时无 Established TCP 连接 → 无法靠 socket close 感知宿主退出，
   必须依赖三层信号（尤其信号①/③）做生命周期管理。
2. **无孤儿进程**：子进程无常驻定时器，父进程被强杀后 stdin EOF 约 0.1s 自行退出。
3. 崩溃自愈、并发 single-flight、在途保护、DELETE 宽限取消、闲置回收后自动唤醒、shutdown 后
   503、双端点核验等 10 项场景实测通过。

## 11. 已知局限

- `--watch-ppid` 为尽力而为：依赖启动期父进程 PID 快照，Windows 下父进程退出后 PID 可能被重用，
  导致漏触发（失败方向安全：不会误杀，仅退化为闲置兜底）。需要精确跟随时请显式传 `--parent-pid`
  （启停脚本即按此方式传精确 PID）。
- 进程名探测按名字匹配：Windows 端名称含引号等特殊字符时过滤器构造失败会静默返回空；
  非 Windows 端为命令行子串匹配，可能把他进程误判为宿主存活（同为漏触发的安全方向）。
- 运维端点（`/__bridge/status`、`/__bridge/shutdown`）无鉴权：仅限回环访问，
  本机信任域内任意本地进程可查询状态或关停桥接。
- 连接失效后的重试判据基于 SDK 英文错误消息匹配，SDK 升级改动文案时该自愈路径可能失效。
