import * as vscode from "vscode";

// Lightweight chat webview preferences persisted in workspaceState.
// Initialized from extension.ts activate(); consumed by chat-webview.ts
// (HTML placeholder injection) and chat-session.ts (message handling).

const PREFS_KEY = "pi-agent-studio.chatPrefs";

interface ChatPrefs {
  /** Keep thinking blocks expanded when a message ends (default: true). */
  keepThinkingOpen: boolean;
}

let context: vscode.ExtensionContext | undefined;

/** Stores the extension context for later pref reads/writes. Call once at activate(). */
export function initChatPrefs(ctx: vscode.ExtensionContext): void {
  context = ctx;
}

/** Whether thinking blocks stay open unless the user toggles them closed. Defaults to true. */
export function getKeepThinkingOpen(): boolean {
  const prefs = context?.workspaceState.get<Partial<ChatPrefs>>(PREFS_KEY);
  return prefs?.keepThinkingOpen !== false;
}

/** Persists the keep-thinking-open preference. */
export function setKeepThinkingOpen(value: boolean): void {
  if (!context) return;
  const prefs = context.workspaceState.get<Partial<ChatPrefs>>(PREFS_KEY) ?? {};
  if (prefs.keepThinkingOpen === value) return;
  prefs.keepThinkingOpen = value;
  void context.workspaceState.update(PREFS_KEY, prefs);
}
