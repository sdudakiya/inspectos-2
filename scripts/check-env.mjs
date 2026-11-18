const mode = process.argv[2];
const failures = [];
const required =
  mode === "build" ? ["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"] : ["SUPABASE_URL"];
for (const name of required) if (!process.env[name]) failures.push(`${name} is required`);
function role(key) {
  try {
    return JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString()).role;
  } catch {
    return null;
  }
}
if (mode === "build") {
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "";
  if (key && !key.startsWith("sb_publishable_") && role(key) !== "anon")
    failures.push(
      "VITE_SUPABASE_PUBLISHABLE_KEY must be a publishable/anon key, never an admin key",
    );
} else if (mode === "runtime") {
  const bridgeSecret = process.env.HOSTINGER_BACKEND_SECRET;
  if (bridgeSecret && bridgeSecret.length < 32)
    failures.push("HOSTINGER_BACKEND_SECRET must contain at least 32 characters");
  if (process.env.HOSTINGER_BACKEND_URL) {
    try {
      if (new URL(process.env.HOSTINGER_BACKEND_URL).protocol !== "https:") throw new Error();
    } catch {
      failures.push("HOSTINGER_BACKEND_URL must be a valid HTTPS URL");
    }
  }
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY ?? "";
  if (
    !process.env.HOSTINGER_BACKEND_SECRET &&
    (!key || (!key.startsWith("sb_secret_") && role(key) !== "service_role"))
  )
    failures.push(
      "Set HOSTINGER_BACKEND_SECRET for Lovable Cloud, or a server-only SUPABASE_SERVICE_ROLE_KEY / SUPABASE_SECRET_KEY for an independently managed Supabase backend",
    );
} else failures.push("Use build or runtime mode");
for (const name of required.filter((name) => name.endsWith("_URL"))) {
  if (process.env[name]) {
    try {
      const url = new URL(process.env[name]);
      if (!["http:", "https:"].includes(url.protocol)) throw new Error();
    } catch {
      failures.push(`${name} must be an HTTP(S) URL`);
    }
  }
}
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`${mode} environment requirements are present (credentials were not printed).`);
