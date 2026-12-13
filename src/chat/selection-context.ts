// Shared helpers for turning an editor selection into chat context: capture
// from the active editor and format it as a markdown block (path + line range
// + fenced code) the agent can read. Used by both the "Add selection to
// Chat" context-menu command (add-to-chat.ts) and the composer's opt-in
// selection attachment (chat-session.ts + pi-chat composer).

import { homedir } from "node:os";
import { relative } from "node:path";
import * as vscode from "vscode";

// Caps applied when the composer attaches a selection snapshot, so one
// accidental huge selection can't blow up the prompt.
export const SELECTION_ATTACH_MAX_LINES = 500;
export const SELECTION_ATTACH_MAX_CHARS = 50_000;

// Same rule as the bridge: never offer selections from comment/output panes.
const IGNORED_SCHEMES = new Set(["comment", "output"]);

export interface SelectionSnapshot {
  relPath: string;
  /** 1-based, inclusive. */
  startLine: number;
  /** 1-based, inclusive. */
  endLine: number;
  text: string;
  lang: string;
}

/**
 * Snapshot the current active-editor selection, or undefined when there is
 * no (non-empty, non-ignored) selection. `activeTextEditor` persists while a
 * webview/sidebar chat has focus, so selections made in another editor tab
 * are still reachable from chat.
 */
export function captureActiveSelection(): SelectionSnapshot | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.selection.isEmpty) return undefined;
  if (IGNORED_SCHEMES.has(editor.document.uri.scheme)) return undefined;
  return {
    relPath: displayPath(editor.document.uri),
    startLine: editor.selection.start.line + 1,
    endLine: editor.selection.end.line + 1,
    text: editor.document.getText(editor.selection),
    lang: extensionLanguage(editor.document.uri),
  };
}

/**
 * Format a selection snapshot as a markdown block:
 * `**path:start-end**` + a fenced code block, with a trailing newline.
 * Optional caps truncate the text at a line boundary and append a note.
 */
export function formatSelectionBlock(
  snap: SelectionSnapshot,
  opts?: { maxLines?: number; maxChars?: number },
): string {
  const rangeLabel =
    snap.startLine === snap.endLine ? `${snap.startLine}` : `${snap.startLine}-${snap.endLine}`;
  const { text, truncatedLines } = truncateSelection(snap.text, opts);
  const fence = "`".repeat(Math.max(3, longestBacktickRun(text) + 1));
  const note = truncatedLines > 0 ? `\n\u2026 ${truncatedLines} more lines truncated.\n` : "";
  return `**${snap.relPath}:${rangeLabel}**\n${fence}${snap.lang}\n${text}\n${fence}\n${note}`;
}

/**
 * Truncate selection text to the given line/char caps, cutting at a line
 * boundary so a fence never ends mid-line. Returns the kept text plus how
 * many lines were dropped.
 */
export function truncateSelection(
  text: string,
  opts?: { maxLines?: number; maxChars?: number },
): { text: string; truncatedLines: number } {
  const totalLines = text.split("\n").length;
  let kept = text;
  if (opts?.maxLines != null) {
    const lines = text.split("\n");
    if (lines.length > opts.maxLines) kept = lines.slice(0, opts.maxLines).join("\n");
  }
  if (opts?.maxChars != null && kept.length > opts.maxChars) {
    const cut = kept.lastIndexOf("\n", opts.maxChars);
    kept = kept.slice(0, cut > 0 ? cut : opts.maxChars);
  }
  const keptLines = kept.split("\n").length;
  return { text: kept, truncatedLines: Math.max(0, totalLines - keptLines) };
}

/** Workspace-relative display path with `~/` shortening for home files. */
export function displayPath(uri: vscode.Uri): string {
  // asRelativePath handles multi-root workspaces and remote schemes (SSH/WSL)
  // without dropping to a local-only fsPath; false => omit the workspace
  // folder prefix so the path stays relative to the containing folder.
  let p = vscode.workspace.asRelativePath(uri, false);
  if (uri.scheme === "file") {
    const home = homedir();
    const sep = process.platform === "win32" ? "\\" : "/";
    if (p === uri.fsPath && (p === home || p.startsWith(home + sep)) && p.length > home.length) {
      p = "~/" + relative(home, p).split("\\").join("/");
    }
  }
  return p.split("\\").join("/");
}

/** Best-effort fence language from a file extension. */
export function extensionLanguage(uri: vscode.Uri): string {
  const ext = uri.path.slice(uri.path.lastIndexOf(".") + 1).toLowerCase();
  const map: Record<string, string> = {
    ts: "ts",
    tsx: "tsx",
    js: "js",
    mjs: "js",
    cjs: "js",
    jsx: "jsx",
    json: "json",
    jsonc: "json",
    css: "css",
    scss: "scss",
    less: "less",
    html: "html",
    htm: "html",
    xml: "xml",
    svg: "xml",
    md: "md",
    markdown: "md",
    py: "python",
    rb: "ruby",
    go: "go",
    rs: "rust",
    java: "java",
    kt: "kotlin",
    swift: "swift",
    c: "c",
    h: "c",
    cpp: "cpp",
    cc: "cpp",
    cxx: "cpp",
    hpp: "cpp",
    cs: "csharp",
    php: "php",
    sh: "bash",
    bash: "bash",
    zsh: "bash",
    fish: "bash",
    ps1: "powershell",
    bat: "bat",
    cmd: "bat",
    sql: "sql",
    yaml: "yaml",
    yml: "yaml",
    toml: "toml",
    ini: "ini",
    cfg: "ini",
    vue: "vue",
    svelte: "svelte",
  };
  return map[ext] ?? "";
}

export function longestBacktickRun(s: string): number {
  let max = 0;
  let cur = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charAt(i) === "`") {
      cur++;
      if (cur > max) max = cur;
    } else cur = 0;
  }
  return max;
}
