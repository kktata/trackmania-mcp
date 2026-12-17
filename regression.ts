// regression.ts - 回归测试：6 个 Tool（含俱乐部地图地区榜）
// 运行: . .\load-env.ps1 ; npx tsx regression.ts
import { getWeeklyShortsLeaderboard, getWeeklyShortsPlayerRecord } from "./src/tools/weekly-shorts.js";
import { getSeasonalLeaderboard, getSeasonalPlayerRecord } from "./src/tools/seasonal-maps.js";
import { getClubMapZoneLeaderboard } from "./src/tools/club-maps.js";

const SEASON = "c61c3b42-f1ef-43a9-be77-ff0d8a8220a9"; // Summer 2026
const SEASON_MAP = 24;
const PLAYER = "001c2583-3863-40db-bbc8-0379c8ebfc4b"; // plixy999
const WS_PLAYER = "37fe992f-ed06-4c0e-8c9a-a8a2b8bec181"; // Daniel1521 (2026-12-14 Week105 中国#1, 全球23)

let pass = 0;
let fail = 0;
function check(label: string, cond: boolean, extra = "") {
  if (cond) { pass++; console.log("  [PASS] " + label + (extra ? " = " + extra : "")); }
  else { fail++; console.log("  [FAIL] " + label + (extra ? " " + extra : "")); }
}
async function run(name: string, fn: () => Promise<void>) {
  console.log("== " + name + " ==");
  try { await fn(); }
  catch (e: any) { fail++; console.log("  [FAIL] " + name + " threw: " + (e && e.message ? e.message : e)); }
}

await run("T1 get_weekly_shorts_zone_leaderboard", async () => {
  const r: any = await getWeeklyShortsLeaderboard({ mapIndex: 0, zone: "China", length: 5 } as any);
  check("success", r.success === true);
  check("seasonName", !!r.data?.seasonName, String(r.data?.seasonName));
  check("resolvedZoneName", !!r.data?.resolvedZoneName, String(r.data?.resolvedZoneName));
  check("records>=1", (r.data?.records?.length ?? 0) >= 1);
  check("playerName filled", !!r.data?.records?.[0]?.playerName, String(r.data?.records?.[0]?.playerName));
});

await run("T2 get_weekly_shorts_player_record", async () => {
  const r: any = await getWeeklyShortsPlayerRecord({ mapIndex: 0, accountId: WS_PLAYER, zone: "China", maxRank: 500 } as any);
  check("success", r.success === true);
  check("playerName", !!r.data?.playerName, String(r.data?.playerName));
  check("globalRank", typeof r.data?.globalRank === "number", String(r.data?.globalRank));
check("timestampLocal (UTC+8)", !!r.data?.timestampLocal && !r.data.timestampLocal.includes("T"), String(r.data?.timestampLocal));
});

await run("T3 get_seasonal_zone_leaderboard", async () => {
  const r: any = await getSeasonalLeaderboard({ seasonUid: SEASON, mapIndex: SEASON_MAP, zone: "China", length: 5 } as any);
  check("success", r.success === true);
  check("seasonName", !!r.data?.seasonName, String(r.data?.seasonName));
  check("mapName", !!r.data?.mapName, String(r.data?.mapName));
  check("authorTime", !!r.data?.authorTime, String(r.data?.authorTime));
  check("playerName filled", !!r.data?.records?.[0]?.playerName, String(r.data?.records?.[0]?.playerName));
});

await run("T4 get_seasonal_player_record (by accountId)", async () => {
  const r: any = await getSeasonalPlayerRecord({ seasonUid: SEASON, mapIndex: SEASON_MAP, accountId: PLAYER, zone: "China", maxRank: 1000 } as any);
  check("success", r.success === true);
  check("playerName", !!r.data?.playerName, String(r.data?.playerName));
  check("globalRank", typeof r.data?.globalRank === "number", String(r.data?.globalRank));
});

await run("T5 get_seasonal_player_record (by playerName)", async () => {
  const r: any = await getSeasonalPlayerRecord({ seasonUid: SEASON, mapIndex: SEASON_MAP, playerName: "plixy999", zone: "China", maxRank: 1000 } as any);
  check("success", r.success === true);
  check("accountId resolved", !!r.data?.accountId, String(r.data?.accountId));
  check("playerName echoed", r.data?.playerName === "plixy999", String(r.data?.playerName));
  check("accountId returned (seasonal tool always includes it)", !!r.data?.accountId, String(r.data?.accountId));
});

await run("T6 get_club_map_zone_leaderboard", async () => {
  const r: any = await getClubMapZoneLeaderboard({ club: "Arien", campaign: "Miniverse", mapIndex: 1, zone: "China", playerName: "reules1", maxRank: 100 } as any);
  check("success", r.success === true);
  check("campaignName", !!r.data?.campaignName, String(r.data?.campaignName));
  check("mapName", !!r.data?.mapName, String(r.data?.mapName));
  check("authorTime", !!r.data?.authorTime, String(r.data?.authorTime));
  check("authorMedal.time", !!(r.data?.authorMedal && r.data.authorMedal.time), String(r.data?.authorMedal?.time));
  check("zoneTop5>=1", (r.data?.zoneTop5?.length ?? 0) >= 1);
  check("player.playerName", !!r.data?.player?.playerName, String(r.data?.player?.playerName));
  check("player.zoneRank", typeof r.data?.player?.zoneRank === "number", String(r.data?.player?.zoneRank));
  check("player.globalRank", typeof r.data?.player?.globalRank === "number", String(r.data?.player?.globalRank));
  check("player.beatAuthor bool", typeof r.data?.player?.beatAuthor === "boolean", String(r.data?.player?.beatAuthor));
  check("no accountId on name-input", r.data?.player?.accountId === undefined, String(r.data?.player?.accountId));
});

await run("T7 get_weekly_shorts_zone_leaderboard (weekOffset=1)", async () => {
  const r: any = await getWeeklyShortsLeaderboard({ mapIndex: 0, zone: "China", weekOffset: 1 } as any);
  check("success", r.success === true);
  check("seasonName", !!r.data?.seasonName, String(r.data?.seasonName));
  check("mapName", !!r.data?.mapName, String(r.data?.mapName));
  check("records>=1", (r.data?.records?.length ?? 0) >= 1);
  const s0 = r.data?.records?.[0]?.score;
  check("past-week score unlocked (not -1)", s0 !== -1 && s0 !== undefined, "score=" + String(s0));
});

console.log("\n==== RESULT: " + pass + " passed, " + fail + " failed ====");
if (fail > 0) process.exit(1);