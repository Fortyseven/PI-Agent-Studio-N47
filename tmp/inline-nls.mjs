// Inline English nls strings into package.json, drop the language setting and
// the l10n field. Text-level edits to preserve formatting.
import { readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";

const pkgPath = "package.json";
let pkg = readFileSync(pkgPath, "utf8");
const nls = JSON.parse(readFileSync("package.nls.json", "utf8"));

// 1. Replace %key% tokens with their English values (JSON-escaped).
pkg = pkg.replace(/%([a-zA-Z0-9.]+)%/g, (match, key) => {
  if (!(key in nls)) {
    console.error(`WARN: no nls entry for ${key}`);
    return match;
  }
  return JSON.stringify(nls[key]).slice(1, -1); // strip surrounding quotes
});

// 2. Remove the pi-agent-studio.language config block.
const langBlock = /        "pi-agent-studio\.language": \{[\s\S]*?\n        \},\n/;
if (!langBlock.test(pkg)) throw new Error("language block not found");
pkg = pkg.replace(langBlock, "");

// 3. Remove the "l10n" field.
pkg = pkg.replace(/  "l10n": "\.\/l10n",\n/, "");

// Validate JSON.
JSON.parse(pkg);
writeFileSync(pkgPath, pkg);

// 4. Delete nls + l10n files.
for (const f of ["package.nls.json", "package.nls.zh-cn.json", "l10n/bundle.l10n.json", "l10n/bundle.l10n.zh-cn.json"]) {
  if (existsSync(f)) rmSync(f);
}
if (existsSync("l10n")) rmSync("l10n", { recursive: true });

console.log("package.json inlined; nls + l10n files removed.");