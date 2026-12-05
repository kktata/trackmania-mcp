// src/config/env.ts
// 环境变量加载与校验（Windows 友好提示）
import os from "node:os";
import path from "node:path";
import dotenv from "dotenv";
dotenv.config();

const REQUIRED_KEYS = ["TM_SERVICE_LOGIN", "TM_SERVICE_PASSWORD"];

function failMissing(missing: string[]): never {
  const lines = [
    "",
    "==================================================",
    "  [trackmania-mcp] 缺少必需的环境变量:",
    "    " + missing.join(", "),
    "==================================================",
    "",
    "设置步骤（Windows）:",
    "  方式A: 编辑 set-tm-env.ps1 填入凭证 -> 右键用 PowerShell 运行 -> 重启 IDE/终端",
    "  方式B: 在本项目根目录创建 .env 并填写",
    "",
    "  TM_SERVICE_LOGIN / TM_SERVICE_PASSWORD",
    "    来源: https://www.trackmania.com/player/service-account",
    "  (可选) TM_OAUTH_CLIENT_ID / TM_OAUTH_CLIENT_SECRET",
    "    来源: https://api.trackmania.com",
    "==================================================",
    "",
  ];
  throw new Error(lines.join("\n"));
}

function checkRequired(): void {
  const missing = REQUIRED_KEYS.filter((k) => !process.env[k] || process.env[k] === "");
  if (missing.length > 0) failMissing(missing);
}

checkRequired();

function env(key: string, fallback: string): string {
  const v = process.env[key];
  return v === undefined || v === "" ? fallback : v;
}

function envInt(key: string, fallback: number): number {
  const v = parseInt(env(key, String(fallback)), 10);
  return Number.isNaN(v) ? fallback : v;
}

export const config = {
  serviceLogin: process.env.TM_SERVICE_LOGIN as string,
  servicePassword: process.env.TM_SERVICE_PASSWORD as string,
  userAgent: env("TM_USER_AGENT", "TrackmaniaMCP / yourname / you@example.com"),
  oauthClientId: env("TM_OAUTH_CLIENT_ID", ""),
  oauthClientSecret: env("TM_OAUTH_CLIENT_SECRET", ""),
  oauthBaseUrl: "https://api.trackmania.com",
  coreBaseUrl: "https://prod.trackmania.core.nadeo.online",
  liveBaseUrl: "https://live-services.trackmania.nadeo.live/api",
  meetBaseUrl: "https://meet.trackmania.nadeo.club/api",
  httpTimeoutMs: envInt("TM_HTTP_TIMEOUT_MS", 15000),
  httpTimeoutLongMs: envInt("TM_HTTP_TIMEOUT_LONG_MS", 30000),
  httpTimeoutAuthMs: envInt("TM_HTTP_TIMEOUT_AUTH_MS", 10000),
  tokenCacheTtl: envInt("TM_TOKEN_CACHE_TTL", 300000),
  cacheDir: env("TM_CACHE_DIR", path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "mcp-trackmania")),
} as const;

export function isOAuthConfigured(): boolean {
  return config.oauthClientId.length > 0 && config.oauthClientSecret.length > 0;
}