import type { PortalItem } from "./portal";
/** Compare published versions by finding name; cloned database IDs are version-specific. */
export function estimateChanges(previous: PortalItem[], current: PortalItem[]): string[] {
  const key = (item: PortalItem) => `${item.category}\u0000${item.title}`;
  const before = new Map(previous.map((item) => [key(item), item]));
  const changes: string[] = [];
  for (const item of current) {
    const old = before.get(key(item));
    if (!old) {
      changes.push(`${item.title}: added`);
      continue;
    }
    before.delete(key(item));
    const fields: string[] = [];
    if (old.estimatedCostCents !== item.estimatedCostCents) fields.push("estimate changed");
    if (old.condition !== item.condition) fields.push("recommendation changed");
    if (old.notes !== item.notes) fields.push("notes changed");
    const paths = (media: PortalItem["media"]) =>
      media.map((m) => m.url?.split("?")[0] ?? "unavailable").sort();
    if (JSON.stringify(paths(old.media)) !== JSON.stringify(paths(item.media)))
      fields.push("photos changed");
    if (fields.length) changes.push(`${item.title}: ${fields.join(", ")}`);
  }
  before.forEach((item) => changes.push(`${item.title}: removed`));
  return changes;
}
