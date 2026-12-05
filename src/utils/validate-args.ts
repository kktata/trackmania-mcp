// src/utils/validate-args.ts
// 【B4】工具入参校验：未知参数不再静默丢弃，返回明确错误与合法参数名

export function validateArgs(toolName: string, schema: any, args: any): string | null {
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  const allowed = Object.keys((schema?.properties ?? {}) as Record<string, unknown>);
  const given = Object.keys(args);
  if (allowed.length === 0) {
    return given.length
      ? `工具 "${toolName}" 不接受任何参数，但收到未知参数: ${given.join(", ")}`
      : null;
  }
  const unknown = given.filter((k) => !allowed.includes(k));
  if (unknown.length === 0) return null;
  return `未知参数: ${unknown.join(", ")}。工具 "${toolName}" 支持的参数: ${allowed.join(", ")}`;
}
