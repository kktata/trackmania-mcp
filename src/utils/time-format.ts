// src/utils/time-format.ts
// 【时间标准化】统一时间输出：UTC + 本地时区双格式
// 设计：timestamp 本体保持 ISO 8601 UTC（原始事实），附加 timestampLocal（按 timezoneOffset 渲染）
// 默认 timezoneOffset = 8（UTC+8，中国标准时间），Tool 层可传参覆盖

export interface FormattedTimes {
  /** ISO 8601 UTC（原始事实，带 Z） */
  utc: string;
  /** 本地时区渲染（如 2026-12-03 19:54:06） */
  local: string;
  /** 本地时区标注（如 UTC+8） */
  tzLabel: string;
}

/**
 * 将 Unix 秒级时间戳格式化为双格式输出
 * @param unixSeconds API 返回的秒级时间戳
 * @param timezoneOffset 时区偏移小时数，默认 8（UTC+8）
 */
export function formatTimes(unixSeconds: number, timezoneOffset: number = 8): FormattedTimes {
  const ms = unixSeconds * 1000;
  const date = new Date(ms);
  const utc = date.toISOString();

  // 本地渲染：用 Intl.DateTimeFormat 按指定偏移渲染（无 Z 后缀，纯墙钟时间）
  const offset = timezoneOffset * 3600 * 1000;
  const shifted = new Date(ms + offset);
  const pad = (n: number) => n.toString().padStart(2, "0");
  const local = `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`;

  const sign = timezoneOffset >= 0 ? "+" : "-";
  const absOffset = Math.abs(timezoneOffset);
  const tzLabel = `UTC${sign}${absOffset}`;

  return { utc, local, tzLabel };
}

/**
 * 在 data 对象中注入标准时间字段（向后兼容：原 timestamp 字段保持不变，另加 timestampLocal）
 * @param data 工具输出对象
 * @param key 时间字段名（默认 "timestamp"）
 * @param timezoneOffset 时区偏移，默认 8
 */
export function enrichTimeFields<T extends Record<string, any>>(
  data: T,
  key: string = "timestamp",
  timezoneOffset: number = 8
): T {
  const t = data[key];
  if (typeof t === "string") {
    // 已是 ISO 字符串（toISOString 产物） -> 反解回秒再双格式化
    const ms = Date.parse(t);
    if (!Number.isNaN(ms)) {
      const f = formatTimes(ms / 1000, timezoneOffset);
      (data as any)[key] = f.utc;
      (data as any)[`${key}Local`] = f.local;
      (data as any)[`${key}Tz`] = f.tzLabel;
    }
  } else if (typeof t === "number") {
    const f = formatTimes(t, timezoneOffset);
    (data as any)[key] = f.utc;
    (data as any)[`${key}Local`] = f.local;
      (data as any)[`${key}Tz`] = f.tzLabel;
  }
  return data;
}
/** 毫秒 → 分:秒.毫秒（负值显示 N/A，如当周成绩隐藏）。【合并】原 3 个 tools 的重复副本收敛至此 */
export function formatTime(ms: number): string {
  if (ms < 0) return "N/A";
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const millis = ms % 1000;
  return `${minutes}:${seconds.toString().padStart(2, "0")}.${millis.toString().padStart(3, "0")}`;
}

/** 毫秒差值 → 带符号 ±分:秒.毫秒（vsAuthor 字段用） */
export function formatDelta(ms: number): string {
  const sign = ms < 0 ? "-" : "+";
  const abs = Math.abs(ms);
  const minutes = Math.floor(abs / 60000);
  const seconds = Math.floor((abs % 60000) / 1000);
  const millis = abs % 1000;
  return `${sign}${minutes}:${seconds.toString().padStart(2, "0")}.${millis.toString().padStart(3, "0")}`;
}
