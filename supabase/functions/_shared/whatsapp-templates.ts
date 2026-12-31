export type TemplateKey = "status_update" | "checked_in" | "dvi_ready" | "vehicle_ready";

const BODY_PATTERNS: Record<TemplateKey, string> = {
  status_update:
    "Hi {{customer_name}}, an update from {{shop_name}} on your {{vehicle}}: {{update}}. Questions? Call {{shop_phone}}.",
  checked_in:
    "Hi {{customer_name}}, {{shop_name}} has checked in your {{vehicle}}. We will send updates as work progresses. Questions? Call {{shop_phone}}.",
  dvi_ready:
    "Hi {{customer_name}}, {{shop_name}} completed the digital inspection on your {{vehicle}}. Please review and authorize findings. Questions? Call {{shop_phone}}.",
  vehicle_ready:
    "Hi {{customer_name}}, your {{vehicle}} is ready for pickup at {{shop_name}}! Questions? Call {{shop_phone}}.",
};

function sanitizeVar(value: unknown): string {
  if (value == null) throw new Error("Template variable cannot be empty");
  const text = String(value)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();
  if (!text) throw new Error("Template variable cannot be empty");
  return text;
}

export function renderPreview(key: TemplateKey, vars: Record<string, string>): string {
  return BODY_PATTERNS[key].replace(/\{\{(\w+)\}\}/g, (_match, name: string) =>
    vars[name] != null && String(vars[name]).trim() ? sanitizeVar(vars[name]) : `{{${name}}}`,
  );
}
