// src/auth/oauth-token-manager.ts
// 【OAuth API】Client Credentials 流获取 Token
// 速率考量：Token 有效期约 1 小时，缓存并在到期前 60s 才刷新

import axios from "axios";
import { config } from "../config/env.js";

interface OAuthToken {
  accessToken: string;
  expiresAt: number;
}

export class OAuthTokenManager {
  private token: OAuthToken | null = null;
  private inFlight: Promise<string> | null = null;

  async getToken(): Promise<string> {
    const now = Date.now();
    // 缓存有效（提前 60s 刷新）
    if (this.token && this.token.expiresAt - now > 60000) {
      return this.token.accessToken;
    }
    // 防止并发重复获取
    if (this.inFlight) return this.inFlight;

    this.inFlight = this.fetchToken().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async fetchToken(): Promise<string> {
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: config.oauthClientId,
      client_secret: config.oauthClientSecret,
    });

    const response = await axios.post(
      `${config.oauthBaseUrl}/api/access_token`,
      body.toString(),
      {
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": config.userAgent,
        },
        timeout: config.httpTimeoutAuthMs, // 【B2】auth path
      }
    );

    const { access_token, expires_in } = response.data;
    const expiresAt = Date.now() + (Number(expires_in) || 3600) * 1000;
    this.token = { accessToken: access_token, expiresAt };
    return access_token;
  }

  clearCache() {
    this.token = null;
  }
}

export const oauthTokenManager = new OAuthTokenManager();
