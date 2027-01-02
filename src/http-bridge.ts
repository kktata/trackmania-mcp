#!/usr/bin/env node
// src/http-bridge.ts
// 通用 HTTP（Streamable HTTP）→ stdio 桥接器：把任意 stdio MCP 服务暴露为本机回环 HTTP 端点，
// 供只支持 HTTP 传输、不支持 stdio 的 Agent 平台（无论何种平台、本机或远程）接入。
//
// 设计约束：
//   1) 不改动 src/index.ts（stdio 主形态与 16 个工具契约零变化）；
//   2) 核心代码不绑定任何具体 Agent 平台（不写死任何进程名/平台特征）；
//   3) 只监听 127.0.0.1，非回环来源一律拒绝；
//   4) 凭证只经环境变量传递（缺失的 TM_* 变量从注册表 HKCU\Environment 兜底读取，不落盘、不进日志）。
//
// 通用生命周期与资源回收模型（三层信号，按接入平台能力自由组合）：
//
//   【子进程监督 ChildSupervisor：懒加载 + 闲置休眠 + 按需唤醒 + 崩溃自愈】
//   - 桥接启动时不必立即拉起 stdio 子进程；首个 HTTP 请求到达时才拉起（single-flight，并发请求共享同一次启动）。
//   - recycle（回收子进程）：关闭 stdio 子进程释放内存/句柄/外部连接，HTTP 服务继续待命；下次任意请求自动重新拉起子进程。
//   - exit（退出桥接）：停止 HTTP 监听，温和关闭子进程（stdin.end → SIGTERM → SIGKILL），兜底清理子进程树后退出。
//   - 子进程意外崩溃：非主动回收导致的 onclose 会清除旧引用，后续请求自动重连新子进程，不残留假死连接。
//
//   【触发信号 1：显式跟随指定宿主进程（适合本机平台）】
//   - --parent-pid / TM_BRIDGE_PARENT_PIDS：跟随指定 PID 列表（逗号分隔）。
//   - --parent-name / TM_BRIDGE_PARENT_NAMES：跟随指定进程名列表（逗号分隔，通用查询，不限任何特定软件）。
//   - --watch-ppid / TM_BRIDGE_WATCH_PPID=1：跟随拉起本桥接的父进程 PID（若桥接由宿主平台或其包装脚本作为子进程拉起时特别有效）。
//   - 连续 parentMissLimit 次探测全部消失后，执行 onParentExit（默认 exit，可配 recycle）。
//
//   【触发信号 2：MCP 协议层会话终止（适合实现标准 Streamable HTTP DELETE 的平台）】
//   - 客户端发送 DELETE /mcp 时返回 200 表示接受会话终止，并启动 disconnectGraceMs（默认 30s）宽限计时。
//   - 宽限期内若没有任何新 /mcp 请求到达，执行 onDisconnect（默认 recycle，可配 exit）。
//   - 纯短连接平台（不发 DELETE）永远不会触发本信号；断开后仍有其他客户端在用时也会被新请求自动取消。
//
//   【触发信号 3：滑动闲置超时（跨机器 / Docker / 远程 / 云端 SaaS 平台通用终极兜底）】
//   - 距最后一次任意 /mcp 请求超过 idleTimeoutMs（默认 30 分钟，设 0 关闭）且无进行中请求时，执行 idleAction：
//     - recycle（默认）：仅休眠回收 stdio 子进程，桥接保持在线，下次调用自动唤醒（平台侧零报错、无需人工重启桥接）；
//     - exit：整个桥接连同子进程一起退出。

import http from "node:http";
import { execFileSync, execFile } from "node:child_process";
import type { ExecFileOptionsWithStringEncoding } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// promisify 包装的 execFile：进程名探测改用异步子进程，避免同步阻塞事件循环（HTTP 请求与在途工具调用停摆）
const execFileAsync = promisify(execFile);
// 构建产物在 dist/http-bridge.js，默认 stdio 入口为同目录 index.js（可用 --stdio-entry 指定其他 stdio MCP 服务）
const DEFAULT_ENTRY = path.join(__dirname, "index.js");
const HOST = "127.0.0.1";
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const REQUIRED_VARS = [
  "TM_SERVICE_LOGIN",
  "TM_SERVICE_PASSWORD",
  "TM_USER_AGENT",
  "TM_OAUTH_CLIENT_ID",
  "TM_OAUTH_CLIENT_SECRET",
] as const;

type ActionKind = "recycle" | "exit";

interface BridgeOptions {
  port: number;
  entry: string;
  parentPids: number[];
  parentNames: string[];
  watchPpid: boolean;
  parentPollMs: number;
  parentMissLimit: number;
  onParentExit: ActionKind;
  idleTimeoutMs: number;
  idleAction: ActionKind;
  disconnectGraceMs: number;
  onDisconnect: ActionKind;
}

function readArgValue(argv: string[], flag: string): string | undefined {
  const found = argv.find((a) => a.startsWith(`${flag}=`));
  if (found) return found.slice(flag.length + 1);
  const idx = argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < argv.length) return argv[idx + 1];
  return undefined;
}

function hasFlag(argv: string[], flag: string): boolean {
  return argv.includes(flag) || argv.some((a) => a === `${flag}=true` || a === `${flag}=1`);
}

function parseList(raw: string | undefined, toNum: boolean): number[] | string[] {
  if (!raw) return [];
  const items = raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (!toNum) return items;
  return items.map((s) => Number(s)).filter((n) => Number.isInteger(n) && n > 0);
}

function readMsOption(
  argv: string[],
  flag: string,
  envName: string,
  defaultValue: number,
  minValue: number
): number {
  const raw = readArgValue(argv, flag) ?? process.env[envName];
  if (raw === undefined || raw === "") return defaultValue;
  const n = Number(raw);
  return Number.isFinite(n) && n >= minValue ? Math.floor(n) : defaultValue;
}

function readActionOption(
  argv: string[],
  flag: string,
  envName: string,
  defaultValue: ActionKind
): ActionKind {
  const raw = readArgValue(argv, flag) ?? process.env[envName];
  return raw === "recycle" || raw === "exit" ? raw : defaultValue;
}

function parseOptions(argv: string[]): BridgeOptions {
  const portRaw = readArgValue(argv, "--port") ?? process.env.TM_MCP_HTTP_PORT ?? "8767";
  const port = Number(portRaw);
  return {
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 8767,
    entry: path.resolve(readArgValue(argv, "--stdio-entry") ?? process.env.TM_BRIDGE_STDIO_ENTRY ?? DEFAULT_ENTRY),
    parentPids: parseList(readArgValue(argv, "--parent-pid") ?? process.env.TM_BRIDGE_PARENT_PIDS, true) as number[],
    parentNames: parseList(readArgValue(argv, "--parent-name") ?? process.env.TM_BRIDGE_PARENT_NAMES, false) as string[],
    watchPpid: hasFlag(argv, "--watch-ppid") || process.env.TM_BRIDGE_WATCH_PPID === "1" || process.env.TM_BRIDGE_WATCH_PPID === "true",
    parentPollMs: readMsOption(argv, "--parent-poll-ms", "TM_BRIDGE_PARENT_POLL_MS", 3000, 500),
    parentMissLimit: readMsOption(argv, "--parent-miss-limit", "TM_BRIDGE_PARENT_MISS_LIMIT", 3, 1),
    onParentExit: readActionOption(argv, "--on-parent-exit", "TM_BRIDGE_ON_PARENT_EXIT", "exit"),
    idleTimeoutMs: readMsOption(argv, "--idle-timeout-ms", "TM_BRIDGE_IDLE_TIMEOUT_MS", 30 * 60 * 1000, 0),
    idleAction: readActionOption(argv, "--idle-action", "TM_BRIDGE_IDLE_ACTION", "recycle"),
    disconnectGraceMs: readMsOption(argv, "--disconnect-grace-ms", "TM_BRIDGE_DISCONNECT_GRACE_MS", 30 * 1000, 0),
    onDisconnect: readActionOption(argv, "--on-disconnect", "TM_BRIDGE_ON_DISCONNECT", "recycle"),
  };
}

function readUserEnv(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  if (process.platform !== "win32") return undefined;
  try {
    const out = execFileSync("reg.exe", ["query", "HKCU\\Environment", "/v", name], {
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const m = out.match(new RegExp(`${name}\\s+REG_(?:EXPAND_)?SZ\\s+(.+)`));
    return m ? m[1].trim() : undefined;
  } catch {
    return undefined;
  }
}

const LOG_FILE = process.env.TM_BRIDGE_LOG_FILE || "";

function appendLogLine(line: string): void {
  if (!LOG_FILE) return;
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.appendFileSync(LOG_FILE, line, "utf8");
  } catch {
    // 日志写入失败不影响桥接主流程
  }
}

function log(msg: string): void {
  const line = `[${new Date().toISOString()}] [http-bridge] ${msg}\n`;
  appendLogLine(line);
  try {
    if (process.stderr.writable) process.stderr.write(line);
  } catch {
    // 忽略句柄关闭异常
  }
}

/** 零信号探测 PID 是否存活（不发送任何信号，不杀进程） */
function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

/** 通用进程名存活探测（仅查询外部显式传入的进程名，不含任何平台默认值；排除桥接自身 PID）。
 *  异步实现：powershell/ps 同步执行会阻塞事件循环（典型数百 ms、最坏 10s），改用 execFile 异步等待，
 *  失败/超时/空输出仍返回 []，命令、参数、脚本内容与 timeout 语义与原同步版完全一致。 */
async function findPidsByNames(names: string[]): Promise<number[]> {
  if (names.length === 0) return [];
  if (process.platform !== "win32") {
    // 非 Windows 平台退化按命令行包含匹配（ps 输出），仍只使用用户显式传入的名字
    try {
      const { stdout } = await execFileAsync("ps", ["-eo", "pid,args"], {
        encoding: "utf8",
        timeout: 5000,
      });
      const pids: number[] = [];
      for (const line of stdout.split("\n")) {
        const m = line.trim().match(/^(\d+)\s+(.*)$/);
        if (!m) continue;
        const pid = Number(m[1]);
        if (pid === process.pid) continue;
        if (names.some((n) => m[2].includes(n))) pids.push(pid);
      }
      return pids;
    } catch {
      return [];
    }
  }
  const filters = names
    .map((n) => `Name='${n.replace(/'/g, "''")}'`)
    .join(" -or ");
  const psScript =
    `@(Get-CimInstance Win32_Process -Filter "${filters}" -ErrorAction SilentlyContinue | ` +
    `Where-Object { $_.ProcessId -ne ${process.pid} } | ForEach-Object { [int]$_.ProcessId }) | ConvertTo-Json -Compress`;
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", psScript],
      // @types/node 的 promisify(execFile) 重载未声明 stdio（运行时支持）：断言以保留与原同步版一致的
      // "ignore/pipe/ignore"（丢弃 stderr、不复用本进程标准句柄）语义
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 10000,
        stdio: ["ignore", "pipe", "ignore"],
      } as ExecFileOptionsWithStringEncoding
    );
    const out = stdout.trim();
    if (!out) return [];
    const parsed = JSON.parse(out);
    const arr: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
    return arr.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0);
  } catch (err) {
    log("按进程名探测失败：" + (err instanceof Error ? err.message : String(err)));
    return [];
  }
}

function forceKillTree(pid: number | undefined): void {
  if (!pid || !isPidAlive(pid)) return;
  try {
    if (process.platform === "win32") {
      execFileSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
        timeout: 5000,
      });
    } else {
      process.kill(pid, "SIGKILL");
    }
  } catch {
    // 已退出时忽略
  }
}

/**
 * 子进程监督器：管理唯一长驻 stdio 子进程。
 * - acquire() 与 recycle()/shutdown() 的状态切换通过串行 Promise 链互斥，避免并发请求与回收竞争产生孤儿或重复拉起。
 * - 真正的工具调用（callTool/listTools）在锁外并发执行，用 activeCalls 计数保护：有在途调用时绝不回收子进程。
 */
class ChildSupervisor {
  private client: Client | null = null;
  private transport: StdioClientTransport | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  public activeCalls = 0;
  public closedBySupervisor = false;

  constructor(
    private readonly entry: string,
    private readonly childEnv: Record<string, string>
  ) {}

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(task, task);
    // 防止单次任务抛错导致后续链全部 reject
    this.chain = next.catch(() => undefined);
    return next;
  }

  private attach(childTransport: StdioClientTransport): void {
    childTransport.stderr?.on("data", (chunk: Buffer | string) => {
      const text = chunk.toString().replace(/\s+$/, "");
      if (text) appendLogLine(`[stdio ${new Date().toISOString()}] ${text}\n`);
    });
  }

  /** 原子获取 client 并登记在途计数，保证随后的 recycle 不会在该调用开始前关闭子进程 */
  async acquireWithRef(): Promise<Client> {
    return this.enqueue(async () => {
      const client = await this.acquireInternal();
      this.activeCalls += 1;
      return client;
    });
  }

  async acquire(): Promise<Client> {
    return this.enqueue(() => this.acquireInternal());
  }

  private async acquireInternal(): Promise<Client> {
    if (this.closedBySupervisor) throw new Error("Bridge is shutting down");
      // 只有当缓存的 client 对应子进程确实仍存活时才复用；防止持有已被关闭但回调尚未清理的实例
      if (this.client && this.transport) {
        const pid = this.transport.pid;
        if (pid && isPidAlive(pid)) return this.client;
        log("检测到缓存的 stdio 子进程已不存活，清理残留引用并重新拉起");
        try {
          await this.client.close();
        } catch {
          // ignore
        }
        this.client = null;
        this.transport = null;
      }

      const stdioTransport = new StdioClientTransport({
        command: process.execPath,
        args: [this.entry],
        env: this.childEnv,
        cwd: path.dirname(path.dirname(this.entry)),
        stderr: "pipe",
      });
      this.attach(stdioTransport);

      stdioTransport.onclose = () => {
        // 仅当当前引用仍指向该 transport 且非主动回收时，视为意外断开并自动失效（下次请求重连）
        if (this.transport === stdioTransport) {
          this.client = null;
          this.transport = null;
          log("stdio 子进程连接意外断开，已清除旧实例；下次请求将自动拉起新子进程");
        }
      };

      const client = new Client({ name: "http-stdio-bridge", version: "1.0.0" }, { capabilities: {} });
      try {
        await client.connect(stdioTransport);
      } catch (err) {
        forceKillTree(stdioTransport.pid ?? undefined);
        throw err;
      }
      this.client = client;
      this.transport = stdioTransport;
      log(`已拉起并连接 stdio 子进程：${this.entry}（childPid=${stdioTransport.pid ?? "unknown"}）`);
      return client;
  }

  async invalidate(expected: Client): Promise<void> {    return this.enqueue(async () => {
      if (this.client !== expected || !this.transport) return;
      const oldClient = this.client;
      const oldPid = this.transport.pid ?? undefined;
      this.client = null;
      this.transport = null;
      try {
        await Promise.race([
          oldClient.close(),
          new Promise<void>((resolve) => setTimeout(resolve, 2000)),
        ]);
      } catch {
        // ignore
      }
      forceKillTree(oldPid);
    });
  }

  get status(): { childRunning: boolean; childPid: number | null; activeCalls: number } {
    return {
      childRunning: this.client !== null,
      childPid: this.transport?.pid ?? null,
      activeCalls: this.activeCalls,
    };
  }

  /** 回收子进程但保留桥接待命（若当前有在途请求则跳过，由下一轮检查再试） */
  async recycle(reason: string): Promise<boolean> {
    return this.enqueue(async () => {
      if (this.closedBySupervisor || !this.client || !this.transport) return true;
      if (this.activeCalls > 0) return false;
      const oldClient = this.client;
      const oldPid = this.transport.pid ?? undefined;
      // 先摘除引用，避免 close 触发的 onclose 被当成意外断开
      this.client = null;
      this.transport = null;
      try {
        await Promise.race([
          oldClient.close(),
          new Promise<void>((resolve) => setTimeout(resolve, 6500)),
        ]);
      } catch {
        // ignore
      }
      forceKillTree(oldPid);
      log(`已回收 stdio 子进程（原因：${reason}，原 childPid=${oldPid ?? "unknown"}）。桥接 HTTP 保持在线，下次请求自动唤醒`);
      return true;
    });
  }

  /** 停止监督器并彻底关闭子进程（用于桥接整体退出） */
  async shutdown(): Promise<void> {
    this.closedBySupervisor = true;
    // 不排队的危险：已有 acquire 任务可能正在 connect。排进队尾并标记 closed 后可阻止后续新 acquire
    await this.enqueue(async () => {
      const oldClient = this.client;
      const oldPid = this.transport?.pid ?? undefined;
      this.client = null;
      this.transport = null;
      if (oldClient) {
        try {
          await Promise.race([
            oldClient.close(),
            new Promise<void>((resolve) => setTimeout(resolve, 6500)),
          ]);
        } catch {
          // ignore
        }
      }
      forceKillTree(oldPid);
    });
  }

  /** 同步兜底清理当前已知子进程（process exit 钩子使用） */
  killSyncFallback(): void {
    forceKillTree(this.transport?.pid ?? undefined);
  }
}

async function main(): Promise<void> {
  const opts = parseOptions(process.argv.slice(2));
  if (!fs.existsSync(opts.entry)) {
    throw new Error(`未找到 stdio 服务入口 ${opts.entry}，请先构建（如 npm run build）`);
  }

  const childEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === "string") childEnv[k] = v;
  }
  for (const name of REQUIRED_VARS) {
    const v = readUserEnv(name);
    if (v) childEnv[name] = v;
  }
  const missing = REQUIRED_VARS.slice(0, 3).filter((n) => !childEnv[n]);
  if (missing.length > 0) {
    log(`警告：以下环境变量缺失，调用上游服务可能失败：${missing.join(", ")}`);
  }

  const supervisor = new ChildSupervisor(opts.entry, childEnv);
  process.on("exit", () => supervisor.killSyncFallback());

  let stopping = false;
  let lastActivityAt = Date.now();
  let lastExplicitDisconnectAt = 0; // 最近一次收到 DELETE /mcp 的时间（0 表示无待处理断连）
  const timers: NodeJS.Timeout[] = [];
  let httpServer: http.Server | undefined;

  const performAction = async (action: ActionKind, reason: string): Promise<void> => {
    if (stopping) return;
    if (action === "recycle") {
      await supervisor.recycle(reason);
      return;
    }
    // action === "exit"
    stopping = true;
    log(`桥接即将整体退出（原因：${reason}）…`);
    for (const t of timers) clearInterval(t);
    if (httpServer) {
      try {
        httpServer.close();
        (httpServer as http.Server & { closeAllConnections?: () => void }).closeAllConnections?.();
      } catch {
        // ignore
      }
    }
    try {
      await Promise.race([
        supervisor.shutdown(),
        new Promise<void>((resolve) => setTimeout(resolve, 8000)),
      ]);
    } catch {
      // ignore
    }
    supervisor.killSyncFallback();
    log(`桥接与子进程已全部回收，进程退出（原因：${reason}）`);
    process.exit(0);
  };

  httpServer = http.createServer(async (req, res) => {
    const remote = req.socket.remoteAddress ?? "";
    if (remote !== "127.0.0.1" && remote !== "::1" && remote !== "::ffff:127.0.0.1") {
      res.writeHead(403, { "Content-Type": "text/plain" }).end("Forbidden");
      return;
    }

    const url = new URL(req.url ?? "/", `http://${HOST}`);

    // 私有运维端点（仅本机回环）
    if (url.pathname === "/__bridge/shutdown") {
      if (req.method !== "POST") {
        res.writeHead(405, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Use POST" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, stopping: true }), () => {
        setTimeout(() => void performAction("exit", "stopped via /__bridge/shutdown"), 50);
      });
      return;
    }
    if (url.pathname === "/__bridge/status") {
      if (req.method !== "GET") {
        res.writeHead(405, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Use GET" }));
        return;
      }
      const s = supervisor.status;
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          ok: true,
          pid: process.pid,
          ppid: process.ppid,
          port: opts.port,
          stopping,
          ...s,
          lastActivityAgeMs: Date.now() - lastActivityAt,
          pendingDisconnect: lastExplicitDisconnectAt > 0,
          config: {
            parentPids: opts.parentPids,
            parentNames: opts.parentNames,
            watchPpid: opts.watchPpid,
            onParentExit: opts.onParentExit,
            idleTimeoutMs: opts.idleTimeoutMs,
            idleAction: opts.idleAction,
            disconnectGraceMs: opts.disconnectGraceMs,
            onDisconnect: opts.onDisconnect,
          },
        })
      );
      return;
    }

    if (url.pathname !== "/mcp") {
      res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Not Found" }));
      return;
    }

    if (stopping) {
      res.writeHead(503, { "Content-Type": "application/json" }).end(
        JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Bridge is shutting down" }, id: null })
      );
      return;
    }

    // 触发信号 2：MCP Streamable HTTP 会话终止（DELETE /mcp）
    if (req.method === "DELETE") {
      lastExplicitDisconnectAt = Date.now();
      lastActivityAt = Date.now();
      log("收到客户端 DELETE /mcp 会话终止请求（返回 200 接受终止）");
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true }));
      return;
    }

    // 无状态（stateless）模式：不提供 GET SSE 长连接流，客户端按规范自动降级纯 POST（405 为规范允许的响应）
    if (req.method !== "POST") {
      res
        .writeHead(405, { "Content-Type": "application/json", Allow: "POST, DELETE" })
        .end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: { code: -32000, message: "Method not allowed. Use POST (stateless mode)." },
            id: null,
          })
        );
      return;
    }

    lastActivityAt = Date.now();
    // 任何新的 MCP 活动都使此前的 DELETE 断连回收计划失效（说明还有其他会话/客户端在活跃使用）
    lastExplicitDisconnectAt = 0;

    let body: unknown;
    try {
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const c of req) {
        const buf = c as Buffer;
        total += buf.length;
        if (total > MAX_BODY_BYTES) {
          res.writeHead(413, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Payload too large" }));
          return;
        }
        chunks.push(buf);
      }
      const raw = Buffer.concat(chunks).toString("utf8");
      body = raw ? JSON.parse(raw) : undefined;
    } catch {
      lastActivityAt = Date.now();
      res.writeHead(400, { "Content-Type": "application/json" }).end(
        JSON.stringify({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null })
      );
      return;
    }

    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    const mcpServer = new Server({ name: "trackmania-mcp", version: "1.0.0" }, { capabilities: { tools: {} } });

    // 在每次具体 MCP 请求时才 acquire 子进程（懒加载/休眠唤醒），并用 activeCalls 保护在途请求不被回收
    const withChild = async <T>(fn: (client: Client) => Promise<T>): Promise<T> => {
      // 第一次尝试：若恰好撞上子进程刚崩溃/被后台回收导致 "Not connected"，且当前无其他在途请求，
      // 则丢弃旧引用重连一次（本服务全部为幂等只读查询工具，重连重试无副作用）
      for (let attempt = 0; attempt < 2; attempt++) {
        const client = await supervisor.acquireWithRef();
        lastActivityAt = Date.now();
        try {
          return await fn(client);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (attempt === 0 && /Not connected|transport.*closed|Connection closed/i.test(msg) && supervisor.activeCalls <= 1) {
            log(`检测到子进程连接瞬时失效（${msg}），正在重建连接并重试本次调用…`);
            // 强制下一次 acquire 不走缓存（若引用仍是刚才失败的 client，先清理）
            await supervisor.invalidate(client);
            continue;
          }
          throw err;
        } finally {
          supervisor.activeCalls -= 1;
          lastActivityAt = Date.now();
        }
      }
      throw new Error("unreachable");
    };

    mcpServer.setRequestHandler(ListToolsRequestSchema, async () =>
      withChild(async (client) => await client.listTools())
    );
    mcpServer.setRequestHandler(CallToolRequestSchema, async (request) =>
      withChild(async (client) => await client.callTool(request.params, undefined, { timeout: 180000 }))
    );

    res.on("close", () => {
      lastActivityAt = Date.now();
      void mcpServer.close().catch(() => undefined);
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      log("请求处理异常：" + (err instanceof Error ? err.message : String(err)));
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" }).end(
          JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null })
        );
      } else if (!res.writableEnded) {
        res.end();
      }
    } finally {
      lastActivityAt = Date.now();
    }
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => reject(err);
    httpServer!.on("error", onError);
    httpServer!.listen(opts.port, HOST, () => {
      // 监听成功：摘除 error 监听，避免残留一个只对已 settle 的 Promise 调 reject 的处理器；
      // 启动失败（如 EADDRINUSE/EACCES）时 reject，交由 main().catch 输出 Fatal error 并 exit(1)
      httpServer!.removeListener("error", onError);
      resolve();
    });
  });
  log(`HTTP→stdio 桥接已启动：http://${HOST}:${opts.port}/mcp （仅本机回环，PID=${process.pid}，stdio=${opts.entry}）`);

  // —— 触发信号 1：显式宿主进程跟随（支持 PID 列表、进程名列表、父进程 PPID） ——
  // parentExitFired: 宿主退出动作只做一次的锁存（避免 recycle 后新请求拉起子进程又被下一轮探测反复杀掉）；
  //                  锁存解除条件：任一被监控宿主重新存活（例如用户在宽限/回收后又重启了宿主），桥接自动恢复监控能力。
  let parentExitFired = false;
  const initialPpid = process.ppid;
  const hasParentRule = opts.parentPids.length > 0 || opts.parentNames.length > 0 || opts.watchPpid;
  if (hasParentRule) {
    const effectivePids = opts.parentPids.filter((pid) => isPidAlive(pid));
    log(
      `已启用宿主进程跟随：parentPids=[${opts.parentPids.join(",")}]（当前存活 [${effectivePids.join(",")}]），` +
        `parentNames=[${opts.parentNames.join(",")}]，watchPpid=${opts.watchPpid}${opts.watchPpid ? `(初始 ppid=${initialPpid})` : ""}，` +
        `poll=${opts.parentPollMs}ms，missLimit=${opts.parentMissLimit}，动作=${opts.onParentExit}`
    );

    let missCount = 0;
    let checking = false;
    const parentTimer = setInterval(async () => {
      if (stopping || checking) return;
      checking = true;
      try {
        let alive = false;
        if (opts.parentPids.some((pid) => isPidAlive(pid))) alive = true;
        if (!alive && opts.parentNames.length > 0) {
          // 异步名字探测：等待期间事件循环不被阻塞；等待期间可能已进入退出流程
          const found = await findPidsByNames(opts.parentNames);
          if (stopping) return; // 异步等待期间已开始退出：放弃本轮判断，绝不触发动作
          if (found.length > 0) alive = true;
        }
        if (!alive && opts.watchPpid) {
          if (process.ppid === initialPpid && isPidAlive(initialPpid)) alive = true;
        }

        if (alive) {
          if (parentExitFired) {
            parentExitFired = false;
            log("检测到宿主进程重新上线，已解除父进程退出锁存，恢复正常生命周期监控");
          }
          missCount = 0;
          return;
        }
        if (parentExitFired) return; // 已执行过退出/回收动作，幂等等待，绝不反复误杀新拉起的子进程

        missCount += 1;
        log(`宿主进程未存活（第 ${missCount}/${opts.parentMissLimit} 次探测）`);
        if (missCount >= opts.parentMissLimit) {
          parentExitFired = true;
          void performAction(opts.onParentExit, "watched host process(es) exited");
        }
      } finally {
        checking = false;
      }
    }, opts.parentPollMs);
    timers.push(parentTimer);
  }

  // —— 触发信号 3：滑动闲置超时（通用跨平台兜底） ——
  if (opts.idleTimeoutMs > 0) {
    log(`已启用闲置超时回收：${opts.idleTimeoutMs}ms 无 MCP 请求且无在途调用时执行 ${opts.idleAction}`);
    const checkEvery = Math.max(250, Math.min(Math.floor(opts.idleTimeoutMs / 4), 5000));
    const idleTimer = setInterval(() => {
      if (stopping) return;
      if (supervisor.activeCalls === 0 && Date.now() - lastActivityAt >= opts.idleTimeoutMs) {
        void performAction(opts.idleAction, "idle timeout exceeded");
      }
    }, checkEvery);
    timers.push(idleTimer);
  }

  // —— 触发信号 2 的宽限期检查：收到 DELETE 后 grace 期内无任何新请求才执行 ——
  if (opts.disconnectGraceMs > 0) {
    const discTimer = setInterval(() => {
      if (stopping || lastExplicitDisconnectAt === 0) return;
      if (Date.now() - lastExplicitDisconnectAt >= opts.disconnectGraceMs) {
        lastExplicitDisconnectAt = 0;
        void performAction(opts.onDisconnect, "session terminated via DELETE and grace period elapsed");
      }
    }, Math.max(100, Math.min(Math.floor(opts.disconnectGraceMs / 4), 2000)));
    timers.push(discTimer);
  }

  process.on("SIGINT", () => void performAction("exit", "SIGINT"));
  process.on("SIGTERM", () => void performAction("exit", "SIGTERM"));
  process.on("SIGHUP", () => void performAction("exit", "SIGHUP"));
}

main().catch((error) => {
  log("Fatal error: " + (error instanceof Error ? error.message : String(error)));
  process.exit(1);
});
