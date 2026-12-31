const id = "[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}";
const scoped = new RegExp("^(/app/(" + id + ")(?:/support/(" + id + "))?)(/.*)$", "i");
export const workshopPath = new RegExp(
  "^/(board|work|schedule|bays|history|reports|branches|settings|ro/" + id + ")$",
  "i",
);
export function scopeOf(path: string) {
  const parts = scoped.exec(path);
  if (!parts || !workshopPath.test(parts[4]!)) return null;
  return { prefix: parts[1]!, shop: parts[2]!, visit: parts[3], path: parts[4]! };
}
// Capture the document scope once. A cross-shop navigation always loads a new document.
export const scope = typeof window === "undefined" ? null : scopeOf(window.location.pathname);
export function workspaceHeaders() {
  const headers: Record<string, string> = {};
  if (scope) headers["x-shop-id"] = scope.shop;
  if (scope?.visit) headers["x-support-id"] = scope.visit;
  return headers;
}
export function destination(value: unknown) {
  if (
    typeof value !== "string" ||
    /[\\\s]/.test(value) ||
    Array.from(value).some((c) => c.charCodeAt(0) < 32)
  )
    return;
  const path = value.split(/[?#]/)[0]!;
  if (
    /^\/invite\/[a-f0-9-]{36}$/.test(path) ||
    workshopPath.test(path) ||
    scopeOf(path) ||
    /^\/admin(?:\/[a-z0-9-]+)*$/.test(path)
  )
    return value;
}
