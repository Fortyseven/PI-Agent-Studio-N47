// Editor/Explorer context-menu commands that append the current selection
// (as a fenced code block) or a file/folder (as an `@` mention) to the
// composer input of an already-open webview chat panel or sidebar chat.

import * as vscode from "vscode";
import { displayPath, extensionLanguage, formatSelectionBlock } from "./selection-context.ts";

interface ChatTarget {
  post(msg: unknown): void;
  reveal(): void;
}

async function resolveTarget(): Promise<ChatTarget | undefined> {
  const { getSidebarChatTarget, focusSidebarChat } = await import("./chat-sidebar.ts");
  const sidebar = getSidebarChatTarget();
  if (sidebar) {
    return {
      post: (msg) => sidebar.session.host.postMessage(msg),
      reveal: () => focusSidebarChat(),
    };
  }
  const { getActivePanelHandle } = await import("./chat-panel.ts");
  const handle = getActivePanelHandle();
  if (handle) {
    return {
      post: (msg) => void handle.panel.webview.postMessage(msg),
      reveal: () => handle.panel.reveal(handle.panel.viewColumn ?? vscode.ViewColumn.Active),
    };
  }
  return undefined;
}

function toastNoChat(): void {
  void vscode.window.showInformationMessage("Pi: Open a Pi Chat first to use this command.");
}

function appendToChat(target: ChatTarget, text: string): void {
  target.post({ type: "appendInput", text });
  target.reveal();
}

export async function addSelectionToChat(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showInformationMessage("Pi: No active editor to add.");
    return;
  }
  if (editor.selection.isEmpty) {
    void vscode.window.showInformationMessage("Pi: Make a selection in the editor first.");
    return;
  }
  const target = await resolveTarget();
  if (!target) {
    toastNoChat();
    return;
  }
  const block = formatSelectionBlock({
    relPath: displayPath(editor.document.uri),
    startLine: editor.selection.start.line + 1,
    endLine: editor.selection.end.line + 1,
    text: editor.document.getText(editor.selection),
    lang: extensionLanguage(editor.document.uri),
  });
  appendToChat(target, block);
}

export async function addFileToChat(uri?: vscode.Uri): Promise<void> {
  let targetUri: vscode.Uri | undefined = uri?.scheme === "file" ? uri : undefined;
  if (!targetUri) {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      void vscode.window.showInformationMessage("Pi: No active editor to add.");
      return;
    }
    targetUri = editor.document.uri;
  }
  const target = await resolveTarget();
  if (!target) {
    toastNoChat();
    return;
  }
  appendToChat(target, `@${displayPath(targetUri)} `);
}
