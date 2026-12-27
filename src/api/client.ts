// src/api/client.ts
// ͳһ API �ͻ��ˣ�3 �� Axios ʵ�� + ������ (�Զ�ע�� Token��������401 ����)

import axios, { AxiosInstance } from "axios";
import { config } from "../config/env.js";
import { tokenManager } from "../auth/token-manager.js";
import { rateLimiter } from "../utils/rate-limiter.js";
import { recordApiRequest } from "../utils/stats.js";

function createClient(baseURL: string, audience: "NadeoServices" | "NadeoLiveServices"): AxiosInstance {
  const client = axios.create({
    baseURL,
    timeout: config.httpTimeoutMs, // ��B1��default; per-request timeout can override ��B4��
    headers: { "User-Agent": config.userAgent },
  });

  // �������أ����� + ע�� Token
  client.interceptors.request.use(async (req) => {
    await rateLimiter.acquire();
    const token = await tokenManager.getToken(audience);
    req.headers.set("Authorization", `nadeo_v1 t=${token}`);
    recordApiRequest(); // 【方向5】API 请求计数
    return req;
  });

  // ��Ӧ���أ�401 ������沢����һ��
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
