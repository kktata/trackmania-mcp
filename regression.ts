// regression.ts - 回归测试：动态发现模式（方向5：根治硬编码常量过期）
// 运行: . .\load-env.ps1 ; npx tsx regression.ts
import { getWeeklyShortsLeaderboard, getWeeklyShortsPlayerRecord } from "./src/tools/weekly-shorts.js";
import { getSeasonalCampaigns, getSeasonalLeaderboard, getSeasonalPlayerRecord } from "./src/tools/seasonal-maps.js";
import { getClubMapZoneLeaderboard } from "./src/tools/club-maps.js";
import { getWeeklyZoneLeaderboard, getWeeklyPlayerRecord } from "./src/tools/weekly.js";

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

// ============ 动态 fixtures 发现 ============
interface Fixtures {
  seasonUid: string; seasonName: string; seasonMap: number;
  player: string; playerName: string; wsPlayer: string;
}
async function discoverFixtures(): Promise<Fixtures> {
  const camps = await getSeasonalCampaigns({ length: 5, offset: 0 } as any);
  if (!camps.success || !camps.data?.length) throw new Error("season list failed");
  const latest = camps.data[0];
  const sl: any = await getSeasonalLeaderboard({ seasonUid: latest.seasonUid, mapIndex: 0, zone: "China", length: 5 } as any);
  if (!sl.success || !sl.data?.records?.[0]?.accountId) throw new Error("season CN leaderboard failed (fixtures)");
  const sRec = sl.data.records[0];
  const wl: any = await getWeeklyShortsLeaderboard({ mapIndex: 0, zone: "China", length: 5 } as any);
  if (!wl.success || !wl.data?.records?.[0]?.accountId) throw new Error("weekly CN leaderboard failed (fixtures)");
  return {
    seasonUid: latest.seasonUid, seasonName: latest.name, seasonMap: 0,
    player: sRec.accountId, playerName: sRec.playerName ?? "", wsPlayer: wl.data.records[0].accountId,
  };
}

let F: Fixtures;
let grandsTop = "";
try {
  console.log("== T0 fixtures discovery ==");
  F = await discoverFixtures();
  check("season discovered", !!F.seasonUid, F.seasonName);
  check("season player discovered", !!F.player, F.playerName);
  check("weekly player discovered", !!F.wsPlayer);
} catch (e: any) {
  console.log("\n[FATAL] fixtures discovery failed - likely NETWORK issue (Nadeo API unreachable), not code");
  console.log("  " + (e && e.message ? e.message : e));
  process.exit(1);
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
  // 隐藏分周 China top1 全球排名可能很深（实测 1607），maxRank 需足够覆盖
  const r: any = await getWeeklyShortsPlayerRecord({ mapIndex: 0, accountId: F.wsPlayer, zone: "China", maxRank: 2000 } as any);
  check("success", r.success === true);
  check("playerName", !!r.data?.playerName, String(r.data?.playerName));
  check("globalRank", typeof r.data?.globalRank === "number", String(r.data?.globalRank));
  check("timestampLocal (UTC+8)", !!r.data?.timestampLocal && !r.data.timestampLocal.includes("T"), String(r.data?.timestampLocal));
});

await run("T3 get_seasonal_zone_leaderboard", async () => {
  const r: any = await getSeasonalLeaderboard({ seasonUid: F.seasonUid, mapIndex: F.seasonMap, zone: "China", length: 5 } as any);
  check("success", r.success === true);
  check("seasonName", !!r.data?.seasonName, String(r.data?.seasonName));
  check("mapName", !!r.data?.mapName, String(r.data?.mapName));
  check("authorTime", !!r.data?.authorTime, String(r.data?.authorTime));
  check("playerName filled", !!r.data?.records?.[0]?.playerName, String(r.data?.records?.[0]?.playerName));
});

await run("T4 get_seasonal_player_record (by accountId)", async () => {
  const r: any = await getSeasonalPlayerRecord({ seasonUid: F.seasonUid, mapIndex: F.seasonMap, accountId: F.player, zone: "China", maxRank: 500 } as any);
  check("success", r.success === true);
  check("playerName", !!r.data?.playerName, String(r.data?.playerName));
  check("globalRank", typeof r.data?.globalRank === "number", String(r.data?.globalRank));
});

await run("T5 get_seasonal_player_record (by playerName)", async () => {
  const r: any = await getSeasonalPlayerRecord({ seasonUid: F.seasonUid, mapIndex: F.seasonMap, playerName: F.playerName, zone: "China", maxRank: 500 } as any);
  check("success", r.success === true);
  check("accountId resolved", r.data?.accountId === F.player, String(r.data?.accountId));
  check("playerName echoed", r.data?.playerName === F.playerName, String(r.data?.playerName));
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

await run("T8 get_weekly_zone_leaderboard (series=grands)", async () => {
  const r: any = await getWeeklyZoneLeaderboard({ series: "grands", zone: "China" } as any);
  check("success", r.success === true);
  check("records>=1", (r.data?.records?.length ?? 0) >= 1);
  check("series=grands", r.data?.series === "grands", String(r.data?.series));
  check("grandName", !!r.data?.grandName, String(r.data?.grandName));
  check("calendarWeek", typeof r.data?.calendarWeek === "number", String(r.data?.calendarWeek));
  check("mapIndex=0 (grands 单图)", r.data?.mapIndex === 0, String(r.data?.mapIndex));
  check("playerName filled", !!r.data?.records?.[0]?.playerName, String(r.data?.records?.[0]?.playerName));
  if (r.success && r.data?.records?.[0]?.accountId) grandsTop = r.data.records[0].accountId;
});

await run("T9 unified shorts == legacy alias", async () => {
  const u: any = await getWeeklyZoneLeaderboard({ series: "shorts", mapIndex: 0, zone: "China" } as any);
  const l: any = await getWeeklyShortsLeaderboard({ mapIndex: 0, zone: "China" } as any);
  check("unified success", u.success === true);
  check("top1 accountId equal", u.data?.records?.[0]?.accountId === l.data?.records?.[0]?.accountId, String(u.data?.records?.[0]?.accountId));
  check("top1 score equal", u.data?.records?.[0]?.score === l.data?.records?.[0]?.score, String(u.data?.records?.[0]?.score));
  check("seasonUid equal", u.data?.seasonUid === l.data?.seasonUid, String(u.data?.seasonUid));
});

await run("T10 get_weekly_player_record (series=grands)", async () => {
  const r: any = await getWeeklyPlayerRecord({ series: "grands", accountId: grandsTop, zone: "China", maxRank: 500 } as any);
  check("success", r.success === true);
  check("globalRank", typeof r.data?.globalRank === "number", String(r.data?.globalRank));
  check("series=grands", r.data?.series === "grands", String(r.data?.series));
});

console.log("\n==== RESULT: " + pass + " passed, " + fail + " failed ====");
if (fail > 0) process.exit(1);