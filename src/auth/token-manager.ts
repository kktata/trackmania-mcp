// src/auth/token-manager.ts
// Token 获取/缓存/刷新 (Service Account 单例)

import axios from "axios";
import { config } from "../config/env.js";

interface TokenData {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  audience: string;
}

export class TokenManager {
  private tokens = new Map<string, TokenData>();

  async getToken(audience: "NadeoServices" | "NadeoLiveServices"): Promise<string> {
    const cached = this.tokens.get(audience);
    const now = Date.now();

    // 缓存有效且未过期（提前 30 秒刷新）
    if (cached && cached.expiresAt - now > 30000) {
      return cached.accessToken;
    }

    // 尝试用 refresh token 刷新
    if (cached?.refreshToken) {
      try {
        return await this.refreshToken(cached.refreshToken, audience);
      } catch {
        // 刷新失败，重新获取
      }
    }

    // 全新获取
    return await this.fetchNewToken(audience);
  }

  private async fetchNewToken(audience: string): Promise<string> {
    const basicAuth = Buffer.from(
      `${config.serviceLogin}:${config.servicePassword}`
    ).toString("base64");

    const response = await axios.post(
      `${config.coreBaseUrl}/v2/authentication/token/basic`,
      { audience },
      {
        headers: {
          Authorization: `Basic ${basicAuth}`,
          "Content-Type": "application/json",
          "User-Agent": config.userAgent,
        },
        timeout: config.httpTimeoutAuthMs, // 【B2】auth path: 10s -> 30s
      }
    );

    const { accessToken, refreshToken, expiresIn } = response.data;
    const expiresAt = Date.now() + expiresIn * 1000;

    this.tokens.set(audience, { accessToken, refreshToken, expiresAt, audience });
    return accessToken;
  }

  private async refreshToken(refreshToken: string, audience: string): Promise<string> {
    const response = await axios.post(
      `${config.coreBaseUrl}/v2/authentication/token/refresh`,
      { refreshToken, audience },
      {
        headers: {
          "Content-Type": "application/json",
          "User-Agent": config.userAgent,
        },
        timeout: config.httpTimeoutAuthMs, // 【B2】auth path: 10s -> 30s
      }
    );

    const { accessToken, refreshToken: newRefreshToken, expiresIn } = response.data;
    const expiresAt = Date.now() + expiresIn * 1000;

    this.tokens.set(audience, {
      accessToken,
      refreshToken: newRefreshToken,
      expiresAt,
      audience,
    });
    return accessToken;
  }

  clearCache(audience?: string) {
    if (audience) {
      this.tokens.delete(audience);
    } else {
      this.tokens.clear();
    }
  }
}

export const tokenManager = new TokenManager();
