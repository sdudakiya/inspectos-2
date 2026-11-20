export function formatMoney(
  cents: number,
  currency?: string | null,
  locale?: string | null,
): string {
  if (!currency) return `${(cents / 100).toFixed(2)} (currency not set)`;
  try {
    return new Intl.NumberFormat(locale || undefined, { style: "currency", currency }).format(
      cents / 100,
    );
  } catch {
    return `${currency} ${(cents / 100).toFixed(2)}`;
  }
}
export function formatShopDate(
  value: string,
  timezone?: string | null,
  locale?: string | null,
): string {
  try {
    return new Intl.DateTimeFormat(locale || undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: timezone ? "short" : undefined,
      timeZone: timezone || undefined,
    }).format(new Date(value));
  } catch {
    return new Date(value).toLocaleString();
  }
}
