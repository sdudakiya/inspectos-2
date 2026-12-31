import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";

const files = {
  "license.txt": "LICENSE",
  "notice.txt": "NOTICE",
  "third-party-notices.txt": "THIRD-PARTY-NOTICES.md",
  "OFL-Barlow.txt": "src/assets/fonts/OFL-Barlow.txt",
  "OFL-DMSans.txt": "src/assets/fonts/OFL-DMSans.txt",
};
const root = ".output/public/legal/";
assert.deepEqual(readdirSync(root).sort(), Object.keys(files).sort());
for (const [name, source] of Object.entries(files)) {
  assert.ok(readFileSync(root + name).equals(readFileSync(source)), name);
}

const notices = readFileSync(root + "third-party-notices.txt", "utf8");
for (const credit of [
  "Copyright (c) 2023 shadcn",
  "Cole Bemis",
  "The Libphonenumber Authors",
  "Apache License",
  "The Barlow Project Authors",
  "The DM Sans Project Authors",
]) {
  assert.ok(notices.includes(credit), credit);
}
const output = readdirSync(".output", { recursive: true });
for (const path of output) {
  assert.doesNotMatch(
    path,
    /lightningcss|caniuse-lite|argparse|minimatch|IP-OWNERSHIP|TERMS-OF-SERVICE|COMMERCIAL-LICENSE|PRIVACY-POLICY|DATA-PROCESSING-AGREEMENT|SERVICE-PROVIDERS|SAAS-ORDER|SELF-HOSTED-ORDER|RELEASE-INVENTORY|SIGNING-CHECKLIST|\.docx$|\.pdf$/i,
  );
}
console.log("Release notices match the source files. Private drafts and flagged tools excluded.");
