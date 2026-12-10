// Text-level pass for client-side JS embedded in sidebar HTML template
// literals: replace t('...') / t('...', [args]) with plain string literals
// and drop the __I18N__ injection + client t() helper definitions.
import { readFileSync, writeFileSync } from "node:fs";

const files = ["src/sessions/sessions-sidebar-html.ts", "src/settings/settings-sidebar-html.ts"];

for (const file of files) {
  let out = readFileSync(file, "utf8");

  // t('text') -> 'text'; t('text {0} more', [expr]) -> 'text ' + expr + ' more'
  out = out.replace(/\bt\('((?:[^'\\]|\\.)*)'(?:,\s*\[([^\]]*)\])?\)/g, (match, value, argList) => {
    if (argList === undefined) return `'${value}'`;
    const parts = value.split(/\{(\d+)\}/);
    let expr = "";
    for (let p = 0; p < parts.length; p += 2) {
      expr += `'${parts[p]}'`;
      if (p + 1 < parts.length) {
        const arg = argList.split(",")[Number(parts[p + 1])];
        if (arg === undefined) throw new Error(`missing arg in ${match} (${file})`);
        expr += " + " + arg.trim();
      }
    }
    return expr;
  });

  // Drop the __I18N__ injection line and the client-side t() helper.
  out = out.replace(/window\.__I18N__ = \$\{JSON\.stringify\(i18n\)\};\n/, "");
  out = out.replace(
    /function t\(key, args\) \{\n[\s\S]*?\n\}\n/,
    "",
  );
  out = out.replace(/  const i18n = getWebviewI18n\(\);\n/, "");
  out = out.replace(/^import \{ getWebviewI18n, t \} from "\.\.\/i18n\.ts";\n/m, "");

  writeFileSync(file, out);
  console.log(`${file}: client-side t() removed`);
}