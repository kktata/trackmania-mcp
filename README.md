# trackmania-mcp

> A local Windows MCP service for Trackmania leaderboards via the official Nadeo API.
> 通过 Nadeo 官方 API 查询 Trackmania 排行榜的 Windows 本地 MCP 服务。

**[English](README.en.md)** ｜ **[中文](README.zh.md)**

---

## What is this? / 这是什么？

An [MCP](https://modelcontextprotocol.io) server that lets AI clients (Claude Desktop / Cursor / VS Code / Continue, etc.) query Trackmania (2020) leaderboards in natural language — Weekly Shorts, Seasonal Campaigns, and Club campaigns — with all UUIDs resolved to readable names.

一个 [MCP](https://modelcontextprotocol.io) 服务器，让 AI 客户端（Claude Desktop / Cursor / VS Code / Continue 等）用自然语言查询 Trackmania (2020) 排行榜——Weekly Shorts、赛季 Campaign、俱乐部战役——所有 UUID 自动还原为可读名称。

## Highlights / 特色

- 🏁 16 tools: unified Weekly (Shorts/Grands), leaderboards, player records, batch queries, diagnostics / 16 个工具：统一 Weekly（Shorts/Grands）、排行榜、玩家成绩、批量查询、诊断
- 🔤 UUID → readable names (season / map / player / zone) / UUID 还原为人话
- 🌏 Zone support incl. Chinese provinces (中文省市 / English / pinyin)
- 🕐 Timezone-aware output (default UTC+8) / 时区感知输出（默认 UTC+8）
- 🔒 Official Nadeo API only, credentials stay local / 仅官方 API，凭证本地存储
- 🌉 Optional HTTP bridge for HTTP-only agent platforms, with idle auto-recycle & auto-wake / 可选 HTTP 桥接：供仅支持 HTTP 的 Agent 平台接入，闲置自动回收、请求自动唤醒

## Quick links / 快速链接

| | English | 中文 |
|---|---------|------|
| Full documentation / 完整文档 | [README.en.md](README.en.md) | [README.zh.md](README.zh.md) |
| HTTP bridge / HTTP 桥接 | [SPEC_HTTP_BRIDGE.md](SPEC_HTTP_BRIDGE.md) | [SPEC_HTTP_BRIDGE.md](SPEC_HTTP_BRIDGE.md) |
| License / 许可证 | [CC0 1.0](LICENSE) | [CC0 1.0](LICENSE) |

> Requires Windows 10/11 + Node.js >= 20 + a Trackmania Service Account.
> 需要 Windows 10/11 + Node.js ≥ 20 + Trackmania Service Account。