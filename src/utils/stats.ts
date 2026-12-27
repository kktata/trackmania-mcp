// src/utils/stats.ts
// 【方向5】内存运行统计（进程级，重启清零；不落盘）
// 用途：get_server_stats Tool 暴露调用量/API请求数/缓存命中率，辅助诊断与容量观察

interface StatsState {
  startedAt: number;
  toolCalls: Record<string, number>;
  apiRequests: number;
  cacheHits: number;
  cacheMisses: number;
}

const state: StatsState = {
  startedAt: Date.now(),
  toolCalls: {},
  apiRequests: 0,
  cacheHits: 0,
  cacheMisses: 0,
};

export function recordToolCall(name: string): void {
  state.toolCalls[name] = (state.toolCalls[name] ?? 0) + 1;
}

export function recordApiRequest(): void {
  state.apiRequests++;
}

export function recordCacheHit(): void {
  state.cacheHits++;
}

export function recordCacheMiss(): void {
  state.cacheMisses++;
}

export function getStats() {
  const total = state.cacheHits + state.cacheMisses;
  return {
    uptimeMs: Date.now() - state.startedAt,
    toolCalls: { ...state.toolCalls },
    apiRequests: state.apiRequests,
    cacheHits: state.cacheHits,
    cacheMisses: state.cacheMisses,
    cacheHitRate: total > 0 ? Number((state.cacheHits / total).toFixed(3)) : null,
  };
}
