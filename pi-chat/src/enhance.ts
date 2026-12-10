import type { RenderRule } from "markdown-it/lib/renderer.mjs";
import { hideTooltip, PI_MERMAID_THEME, showToast, showTooltip, vscode } from "./globals";
import { t } from "./i18n";

let mermaidReady: Promise<typeof import("mermaid")> | null = null;
let katexReady: Promise<typeof import("katex")> | null = null;
let katexCssInjected = false;
let mermaidInitialized = false;
let seq = 0;

function loadMermaid(): Promise<typeof import("mermaid")> {
  if (!mermaidReady) mermaidReady = import("mermaid");
  return mermaidReady;
}

function loadKatex(): Promise<typeof import("katex")> {
  if (!katexReady) katexReady = import("katex");
  return katexReady;
}

const MERMAID_THEMES = ["default", "dark", "forest", "neutral", "base"] as const;

type MermaidTheme = (typeof MERMAID_THEMES)[number];

function resolveTheme(configured: string): MermaidTheme {
  const v = (configured || "default").toLowerCase();
  if ((MERMAID_THEMES as readonly string[]).indexOf(v) >= 0) return v as MermaidTheme;
  return "default";
}

let mermaidTheme: MermaidTheme | null = null;

function currentMermaidTheme(): MermaidTheme {
  if (!mermaidTheme) mermaidTheme = resolveTheme(PI_MERMAID_THEME);
  return mermaidTheme;
}

function escapeCode(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function mermaidFenceRule(defaultFence: RenderRule): RenderRule {
  return (tokens, idx, options, env, slf) => {
    const info = tokens[idx].info ? tokens[idx].info.trim().split(/\s+/g)[0] : "";
    if (info === "mermaid") {
      return `<div class="pi-mermaid"><pre><code>${escapeCode(
        tokens[idx].content,
      )}</code></pre></div>\n`;
    }
    return defaultFence(tokens, idx, options, env, slf);
  };
}

async function ensureKatexCss(): Promise<void> {
  if (katexCssInjected || document.getElementById("pi-katex-css")) {
    katexCssInjected = true;
    return;
  }
  const mod = await import("katex/dist/katex.min.css?inline");
  const style = document.createElement("style");
  style.id = "pi-katex-css";
  style.textContent = mod.default;
  document.head.appendChild(style);
  katexCssInjected = true;
}

export async function enhance(target: HTMLElement): Promise<void> {
  const mermaidNodes = Array.from(
    target.querySelectorAll<HTMLElement>(".pi-mermaid:not([data-r])"),
  );
  const mathNodes = Array.from(target.querySelectorAll<HTMLElement>(".pi-math:not([data-r])"));

  if (mermaidNodes.length) {
    try {
      const mermaid = (await loadMermaid()).default;
      if (!mermaidInitialized) {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: currentMermaidTheme(),
        });
        mermaidInitialized = true;
      }
      for (const node of mermaidNodes) {
        node.setAttribute("data-r", "1");
        const codeEl = node.querySelector("code");
        const src = codeEl ? (codeEl.textContent ?? "") : "";
        try {
          const { svg } = await mermaid.render(`pi-mermaid-${seq++}`, src);
          node.innerHTML = svg;
          attachSaveControls(node, src);
        } catch {
          node.classList.add("pi-mermaid-error");
        }
      }
    } catch {
      for (const node of mermaidNodes) node.classList.add("pi-mermaid-error");
    }
  }

  if (mathNodes.length) {
    try {
      const katex = (await loadKatex()).default;
      await ensureKatexCss();
      for (const node of mathNodes) {
        node.setAttribute("data-r", "1");
        const tex = decodeURIComponent(node.getAttribute("data-tex") || "");
        try {
          node.innerHTML = katex.renderToString(tex, {
            displayMode: node.classList.contains("pi-math-block"),
            throwOnError: false,
          });
        } catch {
          node.textContent = tex;
          node.classList.add("pi-math-error");
        }
      }
    } catch {
      for (const node of mathNodes) node.classList.add("pi-math-error");
    }
  }
}

// --- Diagram export (SVG / PNG) -------------------------------------------------

/** Pixel size of a rendered mermaid SVG, preferring numeric px attributes
 *  ("100%" is NOT a pixel value), then the viewBox, then the layout box. */
function svgPixelSize(svg: SVGSVGElement): { width: number; height: number } {
  const num = (attr: string | null): number => {
    const v = (attr ?? "").trim();
    if (!/^\d+(\.\d+)?$/.test(v)) return 0;
    const n = parseFloat(v);
    return n > 0 ? n : 0;
  };
  const vb = svg.viewBox?.baseVal;
  const rect = svg.getBoundingClientRect();
  return {
    width: num(svg.getAttribute("width")) || vb?.width || rect.width || 800,
    height: num(svg.getAttribute("height")) || vb?.height || rect.height || 600,
  };
}

/** Standalone SVG markup: adds the xmlns and concrete px width/height so the
 *  file opens correctly outside the webview (and rasterizes in Firefox), plus
 *  an opaque white backdrop so transparent areas can't clash with dark hosts
 *  (matches the PNG export, which paints the same white behind the diagram). */
function serializeSvg(svg: SVGSVGElement): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  bg.setAttribute("width", "100%");
  bg.setAttribute("height", "100%");
  bg.setAttribute("fill", "#ffffff");
  clone.insertBefore(bg, clone.firstChild);
  const { width, height } = svgPixelSize(svg);
  if (!/^[\d.]+$/.test(clone.getAttribute("width") ?? "")) {
    clone.setAttribute("width", String(Math.round(width)));
  }
  if (!/^[\d.]+$/.test(clone.getAttribute("height") ?? "")) {
    clone.setAttribute("height", String(Math.round(height)));
  }
  return new XMLSerializer().serializeToString(clone);
}

/** Rasterize SVG markup to a PNG data URL on a white background at `scale`x. */
async function svgToPngDataUrl(
  serialized: string,
  width: number,
  height: number,
  scale: number,
): Promise<string> {
  const img = new Image();
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("svg rasterize load failed"));
    img.src = src;
  });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

/** Re-render the diagram source into a detached SVG for export. Uses
 *  htmlLabels: false so labels are plain <text> — foreignObject-based HTML
 *  labels are invisible when the SVG is rasterized via <img>/canvas and are
 *  stripped by GitHub/Inkscape. The global config is restored afterwards. */
async function renderExportSvg(src: string): Promise<SVGSVGElement> {
  const mermaid = (await loadMermaid()).default;
  const baseConfig = {
    startOnLoad: false,
    securityLevel: "strict" as const,
    theme: currentMermaidTheme(),
  };
  mermaid.initialize({ ...baseConfig, htmlLabels: false });
  try {
    const { svg } = await mermaid.render(`pi-mermaid-export-${seq++}`, src);
    const holder = document.createElement("div");
    holder.innerHTML = svg;
    const svgEl = holder.querySelector("svg");
    if (!svgEl) throw new Error("export render produced no svg");
    return svgEl;
  } finally {
    mermaid.initialize(baseConfig);
  }
}

/** Post a rendered diagram to the extension host, which writes it via the
 *  native save dialog. Failures surface as a toast in the webview. */
async function saveDiagram(
  format: "svg" | "png",
  src: string,
  btn: HTMLButtonElement,
): Promise<void> {
  btn.disabled = true;
  try {
    const svgEl = await renderExportSvg(src);
    const { width, height } = svgPixelSize(svgEl);
    const serialized = serializeSvg(svgEl);
    if (format === "svg") {
      vscode.postMessage({ type: "saveDiagram", format, data: serialized });
      return;
    }
    const dataUrl = await svgToPngDataUrl(serialized, width, height, 2);
    vscode.postMessage({
      type: "saveDiagram",
      format,
      data: dataUrl.slice(dataUrl.indexOf(",") + 1),
    });
  } catch {
    showToast(t("Failed to export diagram as {0}", format.toUpperCase()), "error");
  } finally {
    btn.disabled = false;
  }
}

/** Hover toolbar (SVG / PNG) over a rendered mermaid diagram; buttons re-render
 *  the source for export and post it to the extension host for saving. */
function attachSaveControls(node: HTMLElement, src: string): void {
  if (node.querySelector(".pi-mermaid-save")) return;
  const bar = document.createElement("div");
  bar.className = "pi-mermaid-save";
  const makeBtn = (label: string, tip: string, onPick: (btn: HTMLButtonElement) => void) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pi-mermaid-save-btn";
    btn.textContent = label;
    btn.setAttribute("aria-label", tip);
    btn.addEventListener("mouseenter", () => showTooltip(btn, tip));
    btn.addEventListener("mouseleave", hideTooltip);
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      onPick(btn);
    });
    bar.appendChild(btn);
  };
  makeBtn("SVG", t("Save as SVG"), (btn) => void saveDiagram("svg", src, btn));
  makeBtn("PNG", t("Save as PNG"), (btn) => void saveDiagram("png", src, btn));
  node.appendChild(bar);
}

export { mermaidFenceRule };
