# 深查 10000 名 — 设计方案 (DEEP_SEARCH_DESIGN)

> 目标工具：`get_weekly_shorts_player_record`、`get_seasonal_player_record`
> 状态：设计定稿，待实现
> 日期：2026-09

---

## 1. 背景与目标

### 现状
两个「玩家成绩」工具目前只拉取全球榜**前 100**，用 `find(accountId)` 查找：

```ts
const globalTops = await leaderboardsApi.getWorldTopN(seasonUid, mapUid, 100);
const playerRecord = globalTops.find((r) => r.accountId === args.accountId);
if (!playerRecord) return { success: false, error: "该玩家未在全球榜前100名中" };
```

→ 排名 >100 的普通玩家查不到。

### 目标
让全球榜可深查到**第 10000 名**（官方 API 上限），同时：
- 默认行为保持只查前 100（快速返回，向后兼容）；
- 命中即停（提前退出），命中越浅越快；
- **不改动**地区榜行为（官方仅前 5，无法深查）。

---

## 2. 硬约束

| 约束 | 值 | 来源 |
|------|-----|------|
| 单页最大 | 100 条 | API：`length>100` 只返回 100 |
| 可读上限 | 前 10,000 名 | API：之后不提供 |
| 限流 | 1.5 请求/秒 | `utils/rate-limiter.ts` |
| 单请求超时 | 15s | `api/client.ts` |
| 地区榜 | 仅前 5 | API：带 zoneId 时固定 5 条 |

请求预算：`请求数 = ceil(maxRank / 100)`；耗时 ≈ `请求数 × (1/1.5)s`。

| maxRank | 请求数 | 预计耗时 |
|---------|--------|----------|
| 100（默认） | 1 | ~0.7s |
| 1,000 | ≤10 | ≤~7s |
| 10,000 | ≤100 | ≤~67s（仅当完全不命中） |

> 注：限流器实现 `length >= 1.5` 因整型等价于 `>= 2`，实际约 2 req/s；67s 为按标称 1.5 req/s 的保守上界。

---

## 3. 参数设计

新增可选参数 `maxRank`：

| 参数 | 类型 | 默认 | 范围 | 含义 |
|------|------|------|------|------|
| `maxRank` | integer | `100` | `100 ~ 10000` | 向下扫描到第几名 |

- `100`（默认）= 现有行为；
- `>10000` 时钳制为 `10000`；
- `<100` 时钳制为 `100`（至少一页）。

---

## 4. 架构

```
index.ts (MCP 注册)
  ▸ 2 个 player-record 工具的 JSON Schema 增加 maxRank
        │
tools/weekly-shorts.ts / tools/seasonal-maps.ts
  ▸ Zod Schema 增加 maxRank
  ▸ handler 改调用 leaderboardsApi.findByAccount()
        │
api/leaderboards.ts   ← 新增 findByAccount()（核心：分页+提前退出+钳制）
        │
api/client.ts（不动）  utils/rate-limiter.ts（不动）
  ▸ 请求拦截器已自动限流，逐页请求天然节流
```

**决策**：分页逻辑放 API 层，Weekly/Seasonal 复用；工具层保持薄。

---

## 5. 核心算法（api/leaderboards.ts 新增方法）

```ts
findByAccount(opts: {
  groupUid: string;
  mapUid: string;
  accountId: string;
  maxRank?: number;   // 默认 100
  pageSize?: number;  // 默认 100
}): Promise<{
  record: LeaderboardEntry | null;
  pagesFetched: number;
  searchedUpTo: number;
}>
```

伪代码：

```
pageSize = min(pageSize ?? 100, 100)
limit    = clamp(maxRank ?? 100, pageSize, 10000)
for offset = 0; offset < limit; offset += pageSize:
    top = GET .../top?onlyWorld=true&length={pageSize}&offset={offset}
    pagesFetched++
    searchedUpTo = offset + top.length
    hit = top.find(e => e.accountId === accountId)
    if hit: return { record: hit, pagesFetched, searchedUpTo }
    if top.length < pageSize: break      // 榜单到底
return { record: null, pagesFetched, searchedUpTo }
```

**提前退出三条路径**：命中 / 某页不足 100 条 / 达到 maxRank。

**顺序请求**而非并发：限流是全局令牌桶，并发无收益且丢失提前退出。

---

## 6. 改动清单

| 文件 | 改动 | 预估 |
|------|------|------|
| `src/api/leaderboards.ts` | 新增 `FindRecordOptions` / `FindRecordResult` 类型 + `findByAccount()` | ~45 行 |
| `src/tools/weekly-shorts.ts` | Schema 加 `maxRank`；handler 改用 `findByAccount`（顺带修复乱码注释） | ~15 行 |
| `src/tools/seasonal-maps.ts` | 同上 | ~15 行 |
| `src/index.ts` | 2 个 player-record 工具 JSON Schema 加 `maxRank` 字段 | ~2 行 |
| `DEEP_SEARCH_DESIGN.md` | 本文档 | — |

---

## 7. 返回结构（扩展，向后兼容）

命中时在原有字段追加：

```jsonc
{
  "success": true,
  "data": {
    // ... 原有字段 ...
    "globalRank": 3487,
    "globalScore": -1,           // Weekly Shorts 当周仍为 secret
    "searchedUpTo": 3500,        // 新增：实际扫描深度
    "pagesFetched": 35           // 新增：请求页数
  }
}
```

未命中：

```jsonc
{ "success": false, "error": "该玩家未在全球榜前 3500 名中（已扫描 35 页）" }
```

---

## 8. 边界与错误处理

| 场景 | 处理 |
|------|------|
| `maxRank` > 10000 | 钳制为 10000 |
| `maxRank` < 100 / 缺省 | 钳制/取默认 100 |
| 页返回不足 100 条 | 视为榜单末尾，提前退出 |
| 单页请求失败 | 退避重试（最多 2 次），仍失败则抛出 |
| 未命中 | `success:false` + "超过 N 名或未参与" |
| 地区排名 | 仍仅前 5（不改） |

---

## 9. 性能与超时风险

- 最坏 ~67s（保守），实际约 ~50s；可能超过 MCP 客户端调用超时。
- 缓解：默认 `maxRank=100`；文档标注 `>1000 会明显变慢`；未来可加整榜缓存（二期）。

---

## 10. 验证计划

| # | 用例 | 预期 |
|---|------|------|
| 1 | `maxRank=100` + 前 100 玩家 | 1 页命中 |
| 2 | `maxRank=10000` + 已知玩家 | 命中，`pagesFetched` 合理 |
| 3 | 不存在的 accountId + 默认 | 扫到 100 后报错 |
| 4 | `maxRank=99999` | 钳制为 10000 |
| 5 | 连续调用 | 稳定 ~2 req/s，无 429 |

---

## 11. 取舍

| 方案 | 评价 |
|------|------|
| **逐页扫描（采用）** | 简单、可提前退出、可预测 |
| 二分/跳跃 | 不可行（不知道玩家排名，无从定位） |
| 并发多页 | 无收益（限流令牌桶），丢失提前退出 |
| 整榜缓存 | 二期增强 |
