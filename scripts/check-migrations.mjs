import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
const dir = new URL("../drizzle/migrations/", import.meta.url);
const journal = JSON.parse(await readFile(new URL("meta/_journal.json", dir), "utf8"));
const files = (await readdir(dir)).filter((name) => name.endsWith(".sql")).sort();
const listed = journal.entries.map((entry) => `${entry.tag}.sql`);
if (JSON.stringify(files) !== JSON.stringify(listed))
  throw new Error("Migration journal must list every SQL file exactly once, in order.");
let previous = -Infinity;
const manifest = [];
for (const [index, entry] of journal.entries.entries()) {
  if (entry.idx !== index || entry.when <= previous)
    throw new Error(`Invalid migration index/timestamp: ${entry.tag}`);
  previous = entry.when;
  const source = await readFile(new URL(`${entry.tag}.sql`, dir), "utf8");
  if (!source.trim()) throw new Error(`Empty migration: ${entry.tag}`);
  manifest.push({
    tag: entry.tag,
    timestamp: entry.when,
    sha256: createHash("sha256").update(source).digest("hex"),
  });
}
console.log(
  process.argv.includes("--manifest")
    ? JSON.stringify(manifest, null, 2)
    : `${manifest.length} SQL migrations are present in the journal, ordered and non-empty.`,
);
