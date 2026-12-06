import React, { useEffect, useId, useMemo, useState } from "react";
import { transform } from "sucrase";
import type { UiComponent } from "@spoon/shared";
import { useSpoonStore } from "../store/useSpoonStore";

function escapeHtmlAttr(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getThemeVarsCss(theme: string, accent: string): string {
  const accentHex =
    accent === "blue"
      ? "#2f7cf6"
      : accent === "mint"
        ? "#10b981"
        : accent === "mono"
          ? theme === "dark"
            ? "#e6e6ea"
            : "#222226"
          : "#f0567d";
  if (theme === "dark") {
    return `:root{--card-bg:#1c1f26;--card-border:#2c3240;--text-main:#eceff4;--text-muted:#8a94a6;--bar-bg:#272c38;--accent:${accentHex};color-scheme:dark;}`;
  }
  if (theme === "paper") {
    return `:root{--card-bg:#fbf9f4;--card-border:#dfd7c8;--text-main:#2a2520;--text-muted:#807567;--bar-bg:#ece6da;--accent:${accentHex};color-scheme:light;}`;
  }
  return `:root{--card-bg:#ffffff;--card-border:#e3e7ef;--text-main:#191f28;--text-muted:#737d8c;--bar-bg:#eef1f6;--accent:${accentHex};color-scheme:light;}`;
}

// Card HTML/JSX may draw anything inside its frame, including a fake "enter your API key" box.
// This policy stops the frame from sending what it collects anywhere (no fetch/XHR/WebSocket, no form posts),
// while still allowing inline scripts, inline/external styles and images for status windows.
const SANDBOX_CSP_META = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https:; img-src data: blob: https: http:; font-src data: https:; media-src data: blob: https:; connect-src 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'" />`;

const BASE_FRAME_CSS = `
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:transparent;color:var(--text-main);font-family:-apple-system,BlinkMacSystemFont,"Pretendard","Malgun Gothic",sans-serif;font-size:14px;line-height:1.55;overflow:hidden}
#root{padding:2px}
img{max-width:100%;height:auto;border-radius:10px}
`;

// Lightweight self-contained React-compatible runtime for sandboxed JSX components (works 100% offline!)
const MICRO_REACT_RUNTIME = `
const React = (() => {
  const Fragment = Symbol("Fragment");
  let states = [];
  let stateCursor = 0;
  let rootComp = null;
  let rootProps = null;
  let rootEl = null;

  function createElement(type, props, ...children) {
    return { type, props: props || {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== true) };
  }

  function useState(init) {
    const idx = stateCursor++;
    if (states[idx] === undefined) states[idx] = typeof init === "function" ? init() : init;
    const setState = (val) => {
      states[idx] = typeof val === "function" ? val(states[idx]) : val;
      rerender();
    };
    return [states[idx], setState];
  }

  function useMemo(fn) { return fn(); }
  function useCallback(fn) { return fn; }
  function useEffect() {}
  function useRef(init) { return { current: init }; }

  function toDom(vnode) {
    if (typeof vnode === "string" || typeof vnode === "number") return document.createTextNode(String(vnode));
    if (Array.isArray(vnode)) {
      const f = document.createDocumentFragment();
      vnode.forEach((n) => f.appendChild(toDom(n)));
      return f;
    }
    if (!vnode || typeof vnode !== "object") return document.createTextNode("");
    if (vnode.type === Fragment) {
      const f = document.createDocumentFragment();
      (vnode.children || []).forEach((c) => f.appendChild(toDom(c)));
      return f;
    }
    if (typeof vnode.type === "function") {
      return toDom(vnode.type({ ...(vnode.props || {}), children: vnode.children }));
    }
    const el = document.createElement(vnode.type);
    const props = vnode.props || {};
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || k === "key" || k === "children") continue;
      if (k === "className") el.className = String(v);
      else if (k === "style" && typeof v === "object") {
        for (const [sk, sv] of Object.entries(v)) {
          if (sv === undefined || sv === null) continue;
          const numPx = typeof sv === "number" && !/^(opacity|zIndex|fontWeight|lineHeight|flex|flexGrow|flexShrink|order|gridColumn|gridRow)$/i.test(sk);
          el.style[sk] = numPx ? sv + "px" : String(sv);
        }
      } else if (k.startsWith("on") && typeof v === "function") {
        el.addEventListener(k.slice(2).toLowerCase(), v);
      } else if (typeof v === "boolean") {
        if (v) el.setAttribute(k, "");
      } else {
        el.setAttribute(k, String(v));
      }
    }
    (vnode.children || []).forEach((c) => el.appendChild(toDom(c)));
    return el;
  }

  function rerender() {
    if (!rootComp || !rootEl) return;
    stateCursor = 0;
    rootEl.innerHTML = "";
    try {
      const tree = createElement(rootComp, rootProps);
      rootEl.appendChild(toDom(tree));
    } catch (e) {
      rootEl.innerHTML = '<div style="padding:10px;border-radius:10px;background:rgba(239,68,68,0.12);color:#ef4444;font-size:12px;">JSX 렌더 오류: ' + String(e.message || e) + '</div>';
    }
    if (window.__notifyHeight) window.__notifyHeight();
  }

  function mount(comp, props, el) {
    states = [];
    rootComp = comp;
    rootProps = props;
    rootEl = el;
    rerender();
  }

  return { createElement, Fragment, useState, useMemo, useCallback, useEffect, useRef, mount };
})();
const { useState, useMemo, useCallback, useEffect, useRef, Fragment } = React;
`;

function buildAutoHeightScript(frameId: string): string {
  return `<script>
(function(){
  const id = ${JSON.stringify(frameId)};
  function post(){
    const h = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight, 24);
    parent.postMessage({ type: "spoon-frame-height", id, height: h }, "*");
  }
  // Cards are often designed for a wide screen (big titles, fixed-width boxes). On a phone their
  // text would be cut off at the frame edge, so shrink the whole card until its text fits.
  // Only text counts: decorative shapes hanging off the edge are meant to be clipped.
  function fit(){
    const root = document.getElementById("root");
    if (!root) return;
    root.style.zoom = "";
    const vw = document.documentElement.clientWidth;
    if (!vw) return;
    const scrollerCache = new Map();
    const inScroller = (el) => {
      for (let a = el; a && a !== root; a = a.parentElement) {
        if (scrollerCache.has(a)) return scrollerCache.get(a);
        const cs = getComputedStyle(a);
        const yes = cs.overflowX === "auto" || cs.overflowX === "scroll" || cs.textOverflow === "ellipsis";
        scrollerCache.set(a, yes);
        if (yes) return true;
      }
      return false;
    };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let right = 0, n, seen = 0;
    while ((n = walker.nextNode()) && seen < 4000) {
      seen++;
      if (!n.nodeValue || !n.nodeValue.trim()) continue;
      const p = n.parentElement;
      if (!p || inScroller(p)) continue;
      range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      if (r.width > 0 && r.right > right) right = r.right;
    }
    if (right > vw + 1) root.style.zoom = String(Math.max(0.45, (vw - 2) / right));
  }
  function refit(){
    try { fit(); } catch (e) {}
    post();
  }
  window.__notifyHeight = refit;
  window.addEventListener("load", refit);
  // The parent changes our height all the time; only a new width needs a new fit.
  let lastWidth = 0;
  window.addEventListener("resize", function(){
    const w = document.documentElement.clientWidth;
    if (w !== lastWidth) { lastWidth = w; refit(); }
  });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(refit);
  new ResizeObserver(post).observe(document.body);
  setTimeout(refit, 40);
  setTimeout(refit, 200);
  setTimeout(refit, 800);
})();
</script>`;
}

/**
 * Renders either a custom JSX/HTML UI component OR a standalone raw HTML card
 * inside an isolated <iframe sandbox="allow-scripts"> with automatic height adjustment.
 */
export function SandboxHtmlFrame({
  html,
  minHeight = 36,
  maxHeight = 1400,
}: {
  html: string;
  minHeight?: number;
  maxHeight?: number;
}) {
  const { settings } = useSpoonStore();
  const frameId = useId();
  const [height, setHeight] = useState<number>(minHeight);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (ev.data?.type === "spoon-frame-height" && ev.data?.id === frameId && typeof ev.data.height === "number") {
        setHeight(Math.min(maxHeight, Math.max(24, Math.ceil(ev.data.height) + 4)));
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [frameId, maxHeight]);

  const srcDoc = useMemo(() => {
    const themeCss = getThemeVarsCss(settings.theme, settings.accent);
    // Strip dangerous inline scripts in HTML mode while allowing our auto-height script
    const safeHtml = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
    return `<!doctype html><html><head><meta charset="utf-8" />${SANDBOX_CSP_META}<style>${themeCss}${BASE_FRAME_CSS}</style></head><body><div id="root">${safeHtml}</div>${buildAutoHeightScript(frameId)}</body></html>`;
  }, [html, settings.theme, settings.accent, frameId]);

  return (
    <iframe
      title="HTML 컴포넌트"
      sandbox="allow-scripts"
      srcDoc={srcDoc}
      style={{
        width: "100%",
        height: `${height}px`,
        border: "none",
        display: "block",
        background: "transparent",
        margin: "8px 0",
      }}
    />
  );
}

export function SandboxComponentFrame({
  component,
  props,
  childrenText,
}: {
  component: UiComponent;
  props: Record<string, string>;
  childrenText: string;
}) {
  const { settings } = useSpoonStore();
  const frameId = useId();
  const [height, setHeight] = useState<number>(64);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (ev.data?.type === "spoon-frame-height" && ev.data?.id === frameId && typeof ev.data.height === "number") {
        setHeight(Math.min(1200, Math.max(28, Math.ceil(ev.data.height) + 4)));
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [frameId]);

  const srcDoc = useMemo(() => {
    const themeCss = getThemeVarsCss(settings.theme, settings.accent);

    // Mode 1: HTML Template Component
    if (component.kind === "html") {
      let tpl = component.templateCode.trim();
      if (!tpl) {
        // Direct HTML passthrough mode when templateCode is blank
        tpl = childrenText;
      } else {
        tpl = tpl.replace(/\{\{\s*children\s*\}\}/gi, escapeHtmlAttr(childrenText));
        tpl = tpl.replace(/\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g, (_m, key) => {
          const val = props[key] ?? props[key.toLowerCase()] ?? "";
          return escapeHtmlAttr(val);
        });
      }
      const safeHtml = tpl.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
      return `<!doctype html><html><head><meta charset="utf-8" />${SANDBOX_CSP_META}<style>${themeCss}${BASE_FRAME_CSS}</style></head><body><div id="root">${safeHtml}</div>${buildAutoHeightScript(frameId)}</body></html>`;
    }

    // Mode 2: JSX Component (transpiled offline via sucrase!)
    let compiledJs = "";
    let compileErr = "";
    try {
      const cleanedCode = component.templateCode
        .replace(/export\s+default\s+/g, "")
        .replace(/^\s*import\s+.*?;?\s*$/gm, "");
      const res = transform(cleanedCode, {
        transforms: ["jsx", "typescript"],
        jsxRuntime: "classic",
        jsxPragma: "React.createElement",
        jsxFragmentPragma: "React.Fragment",
      });
      compiledJs = res.code;
    } catch (e) {
      compileErr = e instanceof Error ? e.message : String(e);
    }

    const fullProps = { ...props, children: childrenText };
    const safeCompName = component.tagName.replace(/[^A-Za-z0-9_$]/g, "");

    if (compileErr) {
      return `<!doctype html><html><head><meta charset="utf-8" />${SANDBOX_CSP_META}<style>${themeCss}${BASE_FRAME_CSS}</style></head><body><div id="root"><div style="padding:10px;border-radius:10px;background:rgba(239,68,68,0.12);color:#ef4444;font-size:12px;">JSX 문법 오류: ${escapeHtmlAttr(compileErr)}</div></div>${buildAutoHeightScript(frameId)}</body></html>`;
    }

    return `<!doctype html><html><head><meta charset="utf-8" />${SANDBOX_CSP_META}<style>${themeCss}${BASE_FRAME_CSS}</style></head><body><div id="root"></div><script>
${MICRO_REACT_RUNTIME}
try {
  ${compiledJs}
  const __Comp = typeof ${safeCompName} === "function" ? ${safeCompName} : (typeof Component === "function" ? Component : (typeof App === "function" ? App : null));
  if (!__Comp) {
    document.getElementById("root").innerHTML = '<div style="padding:10px;border-radius:10px;background:rgba(245,158,11,0.12);color:#d97706;font-size:12px;">컴포넌트 함수(${safeCompName})를 찾지 못했어요. function ${safeCompName}(props) 형태로 선언해 주세요.</div>';
  } else {
    React.mount(__Comp, ${JSON.stringify(fullProps)}, document.getElementById("root"));
  }
} catch (err) {
  document.getElementById("root").innerHTML = '<div style="padding:10px;border-radius:10px;background:rgba(239,68,68,0.12);color:#ef4444;font-size:12px;">실행 오류: ' + String(err.message || err) + '</div>';
}
</script>${buildAutoHeightScript(frameId)}</body></html>`;
  }, [component, props, childrenText, settings.theme, settings.accent, frameId]);

  return (
    <iframe
      title={`${component.name} 컴포넌트`}
      sandbox="allow-scripts"
      srcDoc={srcDoc}
      style={{
        width: "100%",
        height: `${height}px`,
        border: "none",
        display: "block",
        background: "transparent",
        margin: "8px 0",
      }}
    />
  );
}

export type MessageSegment =
  | { type: "text"; content: string }
  | { type: "html_block"; html: string }
  | { type: "component"; component: UiComponent; props: Record<string, string>; children: string };

function parseTagAttrs(rawAttrStr: string): Record<string, string> {
  const props: Record<string, string> = {};
  const attrRe = /([A-Za-z_][A-Za-z0-9_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([^}]*)\})/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(rawAttrStr)) !== null) {
    const val = m[2] ?? m[3] ?? (m[4] ? m[4].replace(/^["']|["']$/g, "") : "");
    props[m[1]] = val;
  }
  return props;
}

export function splitMessageWithComponents(text: string, components: UiComponent[]): MessageSegment[] {
  const compMap = new Map<string, UiComponent>();
  const tagNames: string[] = [];
  for (const c of components) {
    if (c.tagName) {
      compMap.set(c.tagName.toLowerCase(), c);
      tagNames.push(c.tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    }
  }

  // Match either ```html ... ``` fenced blocks OR registered <TagName ... /> / <TagName ...>...</TagName>
  const parts: string[] = ["```html\\s*([\\s\\S]*?)```"];
  if (tagNames.length > 0) {
    const alt = tagNames.join("|");
    parts.push(`<(${alt})\\b([^>]*?)\\/>`);
    parts.push(`<(${alt})\\b([^>]*?)>([\\s\\S]*?)<\\/\\1>`);
  }
  const combinedRe = new RegExp(parts.join("|"), "gi");

  const segments: MessageSegment[] = [];
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = combinedRe.exec(text)) !== null) {
    if (m.index > lastIndex) {
      const before = text.slice(lastIndex, m.index);
      if (before.trim()) segments.push({ type: "text", content: before });
    }
    if (m[1] !== undefined) {
      // ```html ... ```
      segments.push({ type: "html_block", html: m[1].trim() });
    } else if (m[2] !== undefined) {
      // Self-closing <Tag ... />
      const comp = compMap.get(m[2].toLowerCase());
      if (comp) {
        segments.push({ type: "component", component: comp, props: parseTagAttrs(m[3] || ""), children: "" });
      }
    } else if (m[4] !== undefined) {
      // Paired <Tag ...>...</Tag>
      const comp = compMap.get(m[4].toLowerCase());
      if (comp) {
        segments.push({
          type: "component",
          component: comp,
          props: parseTagAttrs(m[5] || ""),
          children: (m[6] || "").trim(),
        });
      }
    }
    lastIndex = combinedRe.lastIndex;
  }

  if (lastIndex < text.length) {
    const tail = text.slice(lastIndex);
    if (tail.trim()) segments.push({ type: "text", content: tail });
  }
  if (segments.length === 0) return [{ type: "text", content: text }];
  return segments;
}
