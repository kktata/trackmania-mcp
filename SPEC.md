# SPEC — Weekly Shorts 往周支持 & MCP Tool 参数说明补齐

> 项目: mcp-trackmania
> 范围: 仅改 Tool 层（`src/index.ts` / `src/tools/*.ts` / `src/api/campaigns.ts`）
> 不含: 数据层重构（保持自定义直连 Nadeo 官方 API）

---

## 背景（已核实）

1. `src/index.ts` 中 **0 处 `required` 声明** → 所有参数在 JSON Schema 层面都是"可选"
2. `get_weekly_shorts_zone_leaderboard` / `get_weekly_shorts_player_record` 内部固定调用
   `getCurrentCampaign()`（`weekly-shorts.ts` 第 115 / 175 行）→ **只能查当前周**
3. `get_weekly_shorts_maps` 已支持 offset，但实现是
   `getAllWeeklyShorts(offset + 1, offset)` → **低效**（拉 offset+1 条只用 1 条）
4. 多个 Tool 的参数缺 `description`（weekly / seasonal 系列）

---

# Part 1 — `get_weekly_shorts_zone_leaderboard` 获取往周地图的策略

## 1.1 目标

- 支持查询**任意往周**（不只是当前周）的地区排行榜与玩家成绩
- 取数**高效**（1 次请求取 1 周）
- 与 `get_weekly_shorts_player_record` 行为一致

## 1.2 参数设计（新增 weekOffset）

| 参数 | 类型 | 必填 | 默认 | 说明 |
|------|------|:---:|:---:|------|
| mapIndex | integer | ✅ | — | 地图索引（0-4） |
| zone | string | ✅ | — | 地区名（如 China） |
| length | integer | ❌ | 5 | 兼容保留（地区榜固定返回 5） |
| **weekOffset** | integer | ❌ | **0** | 0=本周，1=上周，2=上上周… |

`get_weekly_shorts_player_record` 同步增加 `weekOffset`。

## 1.3 取数策略（核心）

现取数方式（低效）：
```
getAllWeeklyShorts(offset + 1, offset)   // 拉 offset+1 条，只用 1 条
```

**改用**（高效，1 周 1 条）：
```
GET https://live-services.trackmania.nadeo.live/api/campaign/weekly-shorts?length=1&offset={weekOffset}
```
- API 的 `offset` 语义 = **从当前周向前跳过的周数**
- `length=1` → 只返回目标那一周
- 取 `campaignList[0]` → `seasonUid` + `playlist[].mapUid` → 后续排行榜逻辑不变

## 1.4 代码改动点

**(a) `src/api/campaigns.ts` 新增：**
```ts
// 取指定偏移的 Weekly Shorts（0=本周）
async getWeeklyShortsAt(weekOffset = 0): Promise<Campaign | null> {
  const r = await apiClient.live.get("/campaign/weekly-shorts", {
    params: { length: 1, offset: weekOffset },
  });
  return r.data.campaignList[0] || null;
}
```

**(b) `src/tools/weekly-shorts.ts`：**
- `getCurrentCampaign()` → 改为 `getCampaignAt(weekOffset)`
  ```ts
  async function getCampaignAt(weekOffset: number) {
    const c = await campaignsApi.getWeeklyShortsAt(weekOffset);
    if (!c) throw new Error("未找到第 " + weekOffset + " 周前的 Weekly Shorts（可能超出历史）");
    return c;
  }
  ```
- `getWeeklyShortsLeaderboard` / `getWeeklyShortsPlayerRecord` 增加 `weekOffset`（默认 0）
- `getWeeklyShortsMaps` 改用 `getWeeklyShortsAt`（顺带修掉低效）

**(c) `src/index.ts`：** 为上述 2 个 Tool 的 inputSchema 增加
```json
"weekOffset": { "type": "integer", "minimum": 0, "maximum": 200, "default": 0,
                "description": "周偏移：0=本周，1=上周…（默认 0）" }
```

## 1.5 边界与错误处理

| 情况 | 处理 |
|------|------|
| `weekOffset = 0` | 与改动前行为完全一致（回归保证） |
| `weekOffset` 超出历史 | campaignList 为空 → `success:false, error:"未找到第 N 周前的 Weekly Shorts（可能超出历史）"` |
| `weekOffset` 负数/非整数 | JSON Schema（integer, minimum 0）拦截 |
| 目标周无该 mapIndex | 沿用现有"地图索引超出范围"错误 |

## 1.6 预期行为（需实测确认）

| 周 | score 表现 |
|----|-----------|
| 当前周 | `-1`（Nadeo 隐藏成绩，比分进行中） |
| **往周** | **应为真实毫秒值**（已解封） |

> 这是"往周支持"的核心价值：**往周能看到真实成绩与用时**。
> 验收时必须确认这一点（若往周仍为 -1，需重新评估）。

## 1.7 验收标准

- [ ] `weekOffset=0` 结果与改动前**逐字段一致**
- [ ] `weekOffset=1` 返回上周（seasonName 形如 "Week 90"）
- [ ] 超出历史 → 友好错误，不崩溃
- [ ] 往周 `score` 非 -1（若成立）
- [ ] `regression.ts` 新增 **T7**：`weekOffset=1` 断言 seasonName / mapName / authorTime / records

---

# Part 2 — MCP Tool argument 说明字段补齐方案

## 2.1 现状

- 9 个 Tool，参数 `description` **大量缺失**（weekly / seasonal 系列）
- **全部 Tool 均未声明 `required`**（已核实 index.ts 中 required 出现 0 次）
- `get_club_map_zone_leaderboard` 的 description **已完整**（可作模板）

### 缺失清单

| Tool | 缺 description 的参数 | 缺 required |
|------|----------------------|:---:|
| get_weekly_shorts_maps | offset | — |
| get_weekly_shorts_zone_leaderboard | mapIndex, zone, length | ✅ |
| get_weekly_shorts_player_record | mapIndex | ✅ |
| get_seasonal_campaigns | length, offset | — |
| get_seasonal_campaign_maps | seasonUid | ✅ |
| get_seasonal_zone_leaderboard | seasonUid, mapIndex, zone, length | ✅ |
| get_seasonal_player_record | seasonUid, mapIndex | ✅ |
| get_club_map_zone_leaderboard | （已完整） | ✅ |

## 2.2 补齐规则（统一约定）

1. **每个 property 必须有 `description`**：中文、一句话、含取值范围/默认值
2. 数值参数补 `minimum` / `maximum` / `default`
3. 每个 Tool 增加 `required: [...]` 数组（无必填则省略）
4. "二选一"参数在 description 中写明（如 playerName / accountId）
5. 参数命名统一：周偏移用 `weekOffset`（不再混用 `offset`）

## 2.3 逐 Tool 目标态（参数说明）

### T2 get_weekly_shorts_maps
| 参数 | 类型 | required | 默认 | description |
|------|------|:---:|:---:|------|
| offset | integer | ❌ | 0 | 周偏移：0=本周，1=上周…（最大 52） |

### T3 get_weekly_shorts_zone_leaderboard
| 参数 | 类型 | required | 默认 | description |
|------|------|:---:|:---:|------|
| mapIndex | integer | ✅ | — | 地图索引（0-4，对应该周 5 张图） |
| zone | string | ✅ | — | 地区名（如 China、France） |
| length | integer | ❌ | 5 | 返回条数（地区榜固定 5，兼容保留） |
| weekOffset | integer | ❌ | 0 | 周偏移：0=本周，1=上周… |
→ `required: ["mapIndex", "zone"]`

### T4 get_weekly_shorts_player_record
| 参数 | 类型 | required | 默认 | description |
|------|------|:---:|:---:|------|
| mapIndex | integer | ✅ | — | 地图索引（0-4） |
| accountId | string | ❌ | — | 玩家 UUID（与 playerName 二选一） |
| playerName | string | ❌ | — | 玩家显示名（与 accountId 二选一） |
| zone | string | ❌ | — | 可选：查看其在该地区的排名 |
| maxRank | integer | ❌ | 100 | 全球榜深查上限（100-10000） |
| weekOffset | integer | ❌ | 0 | 周偏移：0=本周，1=上周… |
→ `required: ["mapIndex"]`（accountId/playerName 至少一个，用 description 说明）

### T5 get_seasonal_campaigns
| length | integer | ❌ | 10 | 返回活动数量（1-50） |
| offset | integer | ❌ | 0 | 分页偏移（跳过前 N 个赛季） |
→ 无 required

### T6 get_seasonal_campaign_maps
| seasonUid | string | ✅ | — | 赛季 UUID（来自 get_seasonal_campaigns） |
→ `required: ["seasonUid"]`

### T7 get_seasonal_zone_leaderboard
| seasonUid | string | ✅ | — | 赛季 UUID |
| mapIndex | integer | ✅ | — | 地图索引（0 起） |
| zone | string | ✅ | — | 地区名（如 China） |
| length | integer | ❌ | 5 | 返回条数（地区榜固定 5，兼容保留） |
→ `required: ["seasonUid", "mapIndex", "zone"]`

### T8 get_seasonal_player_record
| seasonUid | string | ✅ | — | 赛季 UUID |
| mapIndex | integer | ✅ | — | 地图索引（0 起） |
| accountId | string | ❌ | — | 玩家 UUID（与 playerName 二选一） |
| playerName | string | ❌ | — | 玩家显示名（与 accountId 二选一） |
| zone | string | ❌ | — | 可选：查看其在该地区的排名 |
| maxRank | integer | ❌ | 100 | 全球榜深查上限（100-10000） |
→ `required: ["seasonUid", "mapIndex"]`

### T9 get_club_map_zone_leaderboard（已完整，补充 required）
| club | string | ✅ | — | 俱乐部名 或 数字 clubId |
| campaign | string | ✅ | — | 俱乐部活动(战役)名 或 数字 campaignId |
| mapIndex | integer | ✅ | — | 地图索引（0 起） |
| zone | string | ❌ | China | 地区名，默认 China |
| playerName | string | ❌ | — | 玩家显示名（与 accountId 二选一） |
| accountId | string | ❌ | — | 玩家 accountId（与 playerName 二选一） |
| maxRank | integer | ❌ | 100 | 全球榜深查上限（100-10000） |
→ `required: ["club", "campaign", "mapIndex"]`

## 2.4 ⚠️ 重要设计提示：双份定义的坑

当前存在**两套参数定义**：
| 位置 | 作用 |
|------|------|
| `src/index.ts` 的 `inputSchema` | ⭐ **对外契约**（MCP 客户端读到的） |
| `src/tools/*.ts` 的 `zod schema` | 运行时类型/校验（其 `describe()` **不会**对外暴露） |

风险：两边不一致时，**对外说明与实际校验脱节**。

**本 spec 采用最小改动**：
- 以 `src/index.ts` 的 JSON Schema 为**唯一对外契约**，Part 2 只改它
- zod 的 `describe()` 保留（不影响功能），但**不作为文档来源**
- （后续可选优化：统一为单一来源，本次不做）

## 2.5 验收标准

- [ ] 9 个 Tool 的每个 property 都有 `description`
- [ ] 各 Tool 的 `required` 声明正确
- [ ] Continue `/tools` 中参数说明可见
- [ ] `regression.ts` 仍全绿
- [ ] `TESTING.md` 同步更新参数说明

---

# 实施顺序建议

1. **Part 2（低风险）**：先补齐 `index.ts` 的 description + required（不动逻辑）
2. **Part 1**：实现 `weekOffset`（`campaigns.ts` 新增方法 → `weekly-shorts.ts` 改造 → `index.ts` schema）
3. 回归：`regression.ts` 新增 T7（往周）；跑全量
4. 文档：更新 `TESTING.md` / `plan.md`
5. 实测确认往周 `score` 是否解封

---

# 实施状态：✅ 已完成

| 项 | 状态 |
|----|------|
| Part 1 往周支持（weekOffset） | ✅ 已实现 |
| Part 1 getWeeklyShortsAt 高效取数 | ✅ 已实现 |
| Part 2 参数 description 补齐 | ✅ 已完成（41 处 description） |
| Part 2 required 声明 | ✅ 已完成（6 个 Tool） |
| regression 新增 T7 | ✅ 已完成 |
| 回归测试 | ✅ **36 passed / 0 failed** |
| 实测：往周成绩解封 | ✅ 确认（Week 91 = 真实用时） |

**代码清理**：`src/tools/index.ts`（死代码）已删除。（勘误：`zod-to-json-schema` 是 `@modelcontextprotocol/sdk` 的**传递依赖**，必须保留，先前误判为无用已纠正。）
