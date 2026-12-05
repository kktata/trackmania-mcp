// src/api/client.ts
// 统一 API 客户端：3 个 Axios 实例 + 拦截器 (自动注入 Token、限流、401 重试)

import axios, { AxiosInstance } from "axios";
import { config } from "../config/env.js";
import { tokenManager } from "../auth/token-manager.js";
import { rateLimiter } from "../utils/rate-limiter.js";

function createClient(baseURL: string, audience: "NadeoServices" | "NadeoLiveServices"): AxiosInstance {
  const client = axios.create({
    baseURL,
    timeout: config.httpTimeoutMs, // 【B1】default; per-request timeout can override 【B4】
    headers: { "User-Agent": config.userAgent },
  });

  // 请求拦截：限流 + 注入 Token
  client.interceptors.request.use(async (req) => {
    await rateLimiter.acquire();
    const token = await tokenManager.getToken(audience);
    req.headers.set("Authorization", `nadeo_v1 t=${token}`);
    return req;
  });

  // 响应拦截：401 清除缓存并重试一次
  client.interceptors.response.use(
    (res) => res,
    async (error) => {
      if (error.response?.status === 401) {
        tokenManager.clearCache(audience);
        const token = await tokenManager.getToken(audience);
        error.config.headers.set("Authorization", `nadeo_v1 t=${token}`);
        return axios.request(error.config);
      }
      throw error;
    }
  );

  return client;
}

export class ApiClient {
  public readonly core: AxiosInstance;
  public readonly live: AxiosInstance;
  public readonly meet: AxiosInstance;

  constructor() {
    this.core = createClient(config.coreBaseUrl, "NadeoServices");
    this.live = createClient(config.liveBaseUrl, "NadeoLiveServices");
    this.meet = createClient(config.meetBaseUrl, "NadeoLiveServices");
  }
}

export const apiClient = new ApiClient();
