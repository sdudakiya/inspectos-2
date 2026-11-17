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
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY ?? "";
  if (!key || (!key.startsWith("sb_secret_") && role(key) !== "service_role"))
    failures.push(
      "A server-only SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY is required for portal access, rate limits and documents",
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
