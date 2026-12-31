export type TemplateKey = "status_update" | "checked_in" | "dvi_ready" | "vehicle_ready";

export interface TemplateDefinition {
  vars: string[];
  bodyPattern: string;
  label: string;
}

export const TEMPLATES: Record<TemplateKey, TemplateDefinition> = {
  status_update: {
    label: "Status update",
    vars: ["customer_name", "shop_name", "vehicle", "update", "shop_phone"],
    bodyPattern:
      "Hi {{customer_name}}, an update from {{shop_name}} on your {{vehicle}}: {{update}}. Questions? Call {{shop_phone}}.",
  },
  checked_in: {
    label: "Checked in",
    vars: ["customer_name", "shop_name", "vehicle", "shop_phone"],
    bodyPattern:
      "Hi {{customer_name}}, {{shop_name}} has checked in your {{vehicle}}. We will send updates as work progresses. Questions? Call {{shop_phone}}.",
  },
  dvi_ready: {
    label: "Inspection ready",
    vars: ["customer_name", "shop_name", "vehicle", "shop_phone", "portal_token"],
    bodyPattern:
      "Hi {{customer_name}}, {{shop_name}} completed the digital inspection on your {{vehicle}}. Please review and authorize findings. Questions? Call {{shop_phone}}.",
  },
  vehicle_ready: {
    label: "Vehicle ready",
    vars: ["customer_name", "shop_name", "vehicle", "shop_phone"],
    bodyPattern:
      "Hi {{customer_name}}, your {{vehicle}} is ready for pickup at {{shop_name}}! Questions? Call {{shop_phone}}.",
  },
};

/** Keep saved message previews readable and free of accidental whitespace. */
export function sanitizeVar(val: unknown): string {
  if (val == null) throw new Error("Template variable cannot be empty");
  const str = String(val)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();
  if (!str.length) throw new Error("Template variable cannot be empty");
  return str;
}

export function renderPreview(key: TemplateKey, vars: Record<string, string>): string {
  const def = TEMPLATES[key];
  return def.bodyPattern.replace(/\{\{(\w+)\}\}/g, (_m, k: string) =>
    vars[k] != null && String(vars[k]).trim() ? sanitizeVar(vars[k]) : `{{${k}}}`,
  );
}
