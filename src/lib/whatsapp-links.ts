import { toE164 } from "@/lib/phone";
import { renderPreview, type TemplateKey } from "@/lib/whatsapp-templates";

export const WHATSAPP_LINK_ACTION = "whatsapp_link_opened";

export function buildWhatsAppLink(
  phone: string | null | undefined,
  template: TemplateKey,
  vars: Record<string, string>,
  portalUrl?: string,
): string | null {
  // Stored customer numbers must include a country code; never guess one here.
  const normalized = phone?.trim().startsWith("+") ? toE164(phone) : null;
  if (!normalized) return null;
  let message = renderPreview(template, vars);
  if (template === "dvi_ready") {
    if (!portalUrl) return null;
    try {
      const url = new URL(portalUrl);
      if (url.protocol !== "https:" && url.protocol !== "http:") return null;
      message += `\n\nReview your inspection: ${url.href}`;
    } catch {
      return null;
    }
  }
  return `https://wa.me/${normalized.slice(1)}?text=${encodeURIComponent(message)}`;
}

export function isWhatsAppLinkOpening(vars: unknown): boolean {
  return (
    !!vars &&
    typeof vars === "object" &&
    "whatsapp_action" in vars &&
    vars.whatsapp_action === WHATSAPP_LINK_ACTION
  );
}
