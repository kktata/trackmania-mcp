// src/tools/diagnostics.ts
// 【方向5】诊断类 Tool：运行统计 + 健康自检
// health_check 设计：网络抖动时 5 秒定位故障域（core/live/oauth/token），替代手工探针

import axios from "axios";
import { config } from "../config/env.js";
import { tokenManager } from "../auth/token-manager.js";
import { getStats } from "../utils/stats.js";

export async function getServerStats() {
  return { success: true, data: getStats() };
}

interface ProbeResult {
  reachable: boolean;
  status?: number;
  ms: number;
  error?: string;
}

async function probe(url: string, accept4xx = false): Promise<ProbeResult> {
  const t0 = Date.now();
  try {
    const r = await axios.get(url, {
      timeout: 5000,
      headers: { "User-Agent": config.userAgent },
      validateStatus: () => true, // 手动判定，4xx 不抛
    });
    const ok = r.status < 400 || (accept4xx && r.status < 500);
    return { reachable: ok, status: r.status, ms: Date.now() - t0 };
  } catch (err) {
    return {
      reachable: false,
      ms: Date.now() - t0,
      error: err instanceof Error ? err.message.slice(0, 120) : String(err),
    };
  }
}

export async function healthCheck() {
  const [core, live, oauth, tokenProbe] = await Promise.all([
    probe(`${config.coreBaseUrl}/api/routes`),
    probe(`${config.liveBaseUrl}/token/map/get-multiple?mapUidList=test`, true),
    probe("https://api.trackmania.com", true),
    (async (): Promise<{ ok: boolean; ms: number; error?: string }> => {
      const t0 = Date.now();
      try {
        await tokenManager.getToken("NadeoServices");
        return { ok: true, ms: Date.now() - t0 };
      } catch (err) {
        return {
          ok: false,
          ms: Date.now() - t0,
          error: err instanceof Error ? err.message.slice(0, 120) : String(err),
        };
      }
    })(),
  ]);

  const allReachable = core.reachable && live.reachable && oauth.reachable && tokenProbe.ok;
  const overall = !core.reachable ? "down" : allReachable ? "healthy" : "degraded";

  return {
    success: true,
    data: { core, live, oauth, token: tokenProbe, overall },
  };
}
