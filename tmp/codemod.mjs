// AST codemod: unwrap t("...") calls imported from an i18n module into plain
// string literals (or template literals when placeholder args exist), then
// strip the `t` import specifier. Reports anything it can't handle.
import * as ts from "./node_modules/typescript/lib/typescript.js";
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";

const roots = ["src", "pi-chat/src", "pi-settings/src"];
const I18N_IMPORT_RE = /from\s+["'](\.\.?\/)+(src\/)?i18n(\.ts)?["']/;

function collect(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const full = `${dir}/${name}`;
    if (statSync(full).isDirectory()) collect(full, acc);
    else if (name.endsWith(".ts") && !name.endsWith(".d.ts")) acc.push(full);
  }
  return acc;
}
const allFiles = roots.flatMap((r) => collect(r));

/** Escape a decoded string for embedding inside a template literal. */
function escapeForTemplate(s) {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\$\{/g, "\\${")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r");
}

/** True if any enclosing declaration introduces a binding named `name`
 *  (poor-man's scope check to avoid shadowed locals also named `t`). */
function isShadowed(node, name) {
  for (let p = node.parent; p; p = p.parent) {
    if (
      (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p)) &&
      ts.isIdentifier(p.name) &&
      p.name.text === name
    ) {
      return true;
    }
    if (ts.isFunctionDeclaration(p) && p.name && p.name.text === name) return true;
  }
  return false;
}

const report = [];
let changedFiles = 0;
let totalCalls = 0;

for (const file of allFiles) {
  const original = readFileSync(file, "utf8");
  if (!/\bt\s*\(/.test(original)) continue;
  const source = ts.createSourceFile(file, original, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS);

  // Does this file import `t` from an i18n module?
  let importsT = false;
  for (const stmt of source.statements) {
    if (!ts.isImportDeclaration(stmt) || !stmt.importClause) continue;
    const mod = stmt.moduleSpecifier;
    if (!ts.isStringLiteral(mod) || !I18N_IMPORT_RE.test(`from "${mod.text}"`)) continue;
    const clause = stmt.importClause;
    if (clause.name && clause.name.text === "t") importsT = true;
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const el of clause.namedBindings.elements) {
        if (el.name.text === "t") importsT = true;
      }
    }
  }
  if (!importsT) continue;

  const edits = [];
  let fileSkipped = false;
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "t" &&
      !isShadowed(node, "t")
    ) {
      const snippet = original.slice(node.getStart(source), node.getEnd()).slice(0, 120);
      const args = node.arguments;
      const first = args[0];
      if (!first || (!ts.isStringLiteral(first) && !ts.isNoSubstitutionTemplateLiteral(first))) {
        report.push(`SKIP non-literal first arg: ${file}:${node.getStart(source)} -> ${snippet}`);
        fileSkipped = true;
        return;
      }
      const value = first.text;
      const rest = args.slice(1);
      const parentIsTemplateSpan = ts.isTemplateSpan(node.parent);

      if (rest.length === 0) {
        if (parentIsTemplateSpan) {
          // ${t("Text")} -> Text: replace exactly the ${...} interpolation.
          // NOTE: TemplateSpan spans expression + following literal, so locate
          // the interpolation boundaries textually instead.
          const nodeStart = node.getStart(source);
          const headIdx = original.lastIndexOf("${", nodeStart - 1);
          let end = node.getEnd();
          while (end < original.length && /\s/.test(original[end])) end++;
          if (headIdx < 0 || original[end] !== "}") {
            report.push(`SKIP unbalanced interpolation: ${file}:${nodeStart} -> ${snippet}`);
            fileSkipped = true;
            return;
          }
          edits.push({ start: headIdx, end: end + 1, text: escapeForTemplate(value) });
        } else {
          // t("Text") -> "Text" (reuse the original literal text, quoting preserved).
          edits.push({ start: node.getStart(source), end: node.getEnd(), text: original.slice(first.getStart(source), first.getEnd()) });
        }
        totalCalls++;
        return;
      }

      // With placeholder args: build a template literal with ${arg} interpolations.
      // split() with a capture group yields [text0, cap0, text1, cap1, ...].
      const parts = value.split(/\{(\d+)\}/);
      let text = "";
      let ok = true;
      for (let p = 0; p < parts.length; p += 2) {
        text += escapeForTemplate(parts[p]);
        if (p + 1 < parts.length) {
          const idx = Number(parts[p + 1]);
          const arg = rest[idx];
          if (!arg) {
            report.push(`SKIP missing arg {${idx}}: ${file}:${node.getStart(source)} -> ${snippet}`);
            fileSkipped = true;
            ok = false;
            break;
          }
          text += `\${${arg.getText(source)}}`;
        }
      }
      if (ok) {
        if (parentIsTemplateSpan) {
          // ${t("x {0}", arg)} -> ${`x ${arg}`} (nested template inside the span).
          edits.push({ start: node.getStart(source), end: node.getEnd(), text: "`" + text + "`" });
        } else {
          edits.push({ start: node.getStart(source), end: node.getEnd(), text: "`" + text + "`" });
        }
        totalCalls++;
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  // Nested t() calls (an edit range containing another): the outer replacement
  // text is built from the ORIGINAL source, so applying the inner edit first
  // would shift positions and corrupt the file. Keep only the outermost
  // edits; the surviving inner t() calls stay valid because fileSkipped keeps
  // the import, and the manual pass unwraps them afterwards.
  const isNested = (e) =>
    edits.some(
      (a) => a !== e && a.start <= e.start && e.end <= a.end && (a.start < e.start || a.end > e.end),
    );
  const kept = edits.filter((e) => !isNested(e));
  if (kept.length < edits.length) fileSkipped = true;

  if (kept.length === 0) continue;

  // Apply text edits back-to-front.
  let out = original;
  kept.sort((a, b) => b.start - a.start);
  for (const e of kept) out = out.slice(0, e.start) + e.text + out.slice(e.end);

  // Strip the `t` specifier from i18n imports only when nothing was skipped.
  if (!fileSkipped) {
    const resrc = ts.createSourceFile(file, out, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS);
    const importEdits = [];
    for (const stmt of resrc.statements) {
      if (!ts.isImportDeclaration(stmt) || !stmt.importClause) continue;
      const mod = stmt.moduleSpecifier;
      if (!ts.isStringLiteral(mod) || !I18N_IMPORT_RE.test(`from "${mod.text}"`)) continue;
      const clause = stmt.importClause;
      const kept = [];
      if (clause.name && clause.name.text !== "t") kept.push(clause.name.text);
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const el of clause.namedBindings.elements) {
          if (el.name.text !== "t") kept.push(el.name.text);
        }
      }
      if (kept.length === 0) {
        importEdits.push({ start: stmt.getFullStart(), end: stmt.getEnd(), text: "" });
      } else {
        const repl = `import { ${kept.join(", ")} } from "${mod.text}";`;
        importEdits.push({ start: stmt.getStart(resrc), end: stmt.getEnd(), text: repl });
      }
    }
    importEdits.sort((a, b) => b.start - a.start);
    for (const e of importEdits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
    // Clean up blank lines left by removed imports.
    out = out.replace(/\n{3,}/g, "\n\n");
  }

  writeFileSync(file, out);
  changedFiles++;
}

console.log(`Processed ${changedFiles} files, ${totalCalls} t() calls unwrapped.`);
if (report.length) {
  console.log(`\n${report.length} items need manual attention:`);
  for (const r of report) console.log("  " + r);
}