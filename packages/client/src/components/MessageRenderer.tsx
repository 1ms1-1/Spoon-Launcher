import React, { useMemo } from "react";
import { applyRegexRules, stripHtmlComments, type RegexRule, type UiComponent } from "@spoon/shared";
import { useSpoonStore } from "../store/useSpoonStore";
import {
  SandboxComponentFrame,
  SandboxHtmlFrame,
  splitMessageWithComponents,
  type MessageSegment,
} from "./SandboxComponentFrame";
import styles from "./MessageRenderer.module.css";

const ALLOWED_TAGS = new Set([
  "CENTER",
  "DIV",
  "SPAN",
  "P",
  "BR",
  "HR",
  "B",
  "STRONG",
  "I",
  "EM",
  "U",
  "S",
  "DEL",
  "SMALL",
  "BIG",
  "MARK",
  "SUP",
  "SUB",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "BLOCKQUOTE",
  "DETAILS",
  "SUMMARY",
  "UL",
  "OL",
  "LI",
  "TABLE",
  "THEAD",
  "TBODY",
  "TR",
  "TH",
  "TD",
  "PRE",
  "CODE",
  "FONT",
  "IMG",
  "A",
]);

const ALLOWED_ATTRS = new Set([
  "style",
  "align",
  "color",
  "size",
  "open",
  "colspan",
  "rowspan",
  "alt",
  "title",
  "width",
  "height",
  "src",
  "href",
  "target",
  "rel",
]);

function isSafeUrl(url: string, isImg: boolean): boolean {
  const trimmed = url.trim().toLowerCase();
  if (!trimmed) return false;
  if (trimmed.startsWith("/api/assets/")) return true;
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) return true;
  if (isImg && trimmed.startsWith("data:image/")) return true;
  return false;
}

function sanitizeStyle(raw: string): string {
  // Block url(...) with javascript: or external css expression attacks
  if (/expression\s*\(|javascript:|@import|behavior\s*:/i.test(raw)) return "";
  // A card must not pin a fake full-screen window over the app (e.g. a fake "re-enter your API key" prompt).
  return raw.replace(/position\s*:\s*fixed/gi, "position:absolute");
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Attribute values are written inside "...", so quotes MUST be escaped too.
// Without this, src='https://x" onerror="...' breaks out of the attribute and runs script in the app.
function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function formatTextSegment(raw: string, highlightDialogue: boolean): string {
  let out = escapeHtml(raw);
  // 1. Protect inline code first so quotes/asterisks inside `code` are never formatted
  const codeTokens: string[] = [];
  out = out.replace(/`([^`\n]+)`/g, (_m, inner: string) => {
    const idx = codeTokens.push(`<code class="sp-md-code">${inner}</code>`) - 1;
    return `\uE000CODE${idx}\uE001`;
  });
  // 2. Bold **text**, Italic *text*, Strikethrough ~~text~~
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\*([^*\n]+)\*/g, '<em class="sp-md-em">$1</em>');
  out = out.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  // 3. Dialogue highlight ("...", “...”, 「...」) ONLY on text outside HTML tags (never inside class="sp-md-em"!)
  if (highlightDialogue) {
    out = out
      .split(/(<[^>]+>)/g)
      .map((part) => {
        if (part.startsWith("<")) return part;
        return part.replace(
          /(&quot;[^&<>\n]+?&quot;|"[^"<>\n]+?"|“[^”<>\n]+?”|「[^」<>\n]+?」)/g,
          '<span class="dialogue-highlight">$1</span>'
        );
      })
      .join("");
  }
  // 4. Restore inline code tokens
  out = out.replace(/\uE000CODE(\d+)\uE001/g, (_m, idx) => codeTokens[Number(idx)] ?? "");
  return out;
}

function preprocessMarkdown(src: string, singleNewlineMode: "br" | "paragraph" = "br"): string {
  // Normalize CRLF
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push("<hr />");
      continue;
    }
    // Markdown headings (only if not starting with HTML tag)
    const hMatch = !trimmed.startsWith("<") && trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      out.push(`<h${level}>${hMatch[2]}</h${level}>`);
      continue;
    }
    // Markdown blockquote
    const qMatch = !trimmed.startsWith("<") && trimmed.match(/^>\s?(.*)$/);
    if (qMatch) {
      out.push(`<blockquote>${qMatch[1]}</blockquote>`);
      continue;
    }
    out.push(line);
  }

  // Group paragraphs cleanly while preserving block HTML tags
  const joined = out.join("\n");
  const blocks = singleNewlineMode === "paragraph" ? joined.split(/\n+/) : joined.split(/\n{2,}/);
  return blocks
    .map((block) => {
      const t = block.trim();
      if (!t) return "";
      if (/^<(center|div|p|hr|h[1-6]|blockquote|details|ul|ol|table|pre)\b/i.test(t)) {
        return t
          .replace(/(<\/(?:center|div|p|h[1-6]|blockquote|details|ul|ol|li|table|tr|pre)>|<hr\s*\/?>)\n+/gi, "$1\n")
          .replace(/(?<!>)\n(?!<)/g, "<br />");
      }
      return `<p>${t.replace(/\n/g, "<br />")}</p>`;
    })
    .filter(Boolean)
    .join("\n");
}

function sanitizeAndFormatHtml(
  rawContent: string,
  highlightDialogue: boolean,
  singleNewlineMode: "br" | "paragraph" = "br"
): string {
  const prepped = preprocessMarkdown(rawContent, singleNewlineMode);
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${prepped}</div>`, "text/html");
  const root = doc.body.firstElementChild as HTMLElement | null;
  if (!root) return escapeHtml(rawContent);

  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return formatTextSegment(node.textContent || "", highlightDialogue);
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";

    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();

    if (tag === "SCRIPT" || tag === "IFRAME" || tag === "OBJECT" || tag === "EMBED" || tag === "STYLE") {
      return "";
    }

    const inner = Array.from(el.childNodes).map(walk).join("");
    if (!ALLOWED_TAGS.has(tag)) {
      return inner;
    }

    const lowerTag = tag === "CENTER" ? "div" : tag.toLowerCase();
    const attrs: string[] = [];
    let extraStyle = tag === "CENTER" ? "text-align:center;" : "";

    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (!ALLOWED_ATTRS.has(name)) continue;
      const val = attr.value;
      if (name === "style") {
        const clean = sanitizeStyle(val);
        if (clean) extraStyle += clean;
      } else if (name === "src") {
        if (isSafeUrl(val, true)) attrs.push(`src="${escapeAttr(val)}"`);
      } else if (name === "href") {
        if (isSafeUrl(val, false)) {
          attrs.push(`href="${escapeAttr(val)}" target="_blank" rel="noopener noreferrer"`);
        }
      } else if (name !== "target" && name !== "rel") {
        attrs.push(`${name}="${escapeAttr(val)}"`);
      }
    }

    if (extraStyle) {
      attrs.push(`style="${escapeAttr(extraStyle)}"`);
    }

    const attrStr = attrs.length ? " " + attrs.join(" ") : "";
    if (lowerTag === "br" || lowerTag === "hr" || lowerTag === "img") {
      return `<${lowerTag}${attrStr} />`;
    }
    return `<${lowerTag}${attrStr}>${inner}</${lowerTag}>`;
  };

  return Array.from(root.childNodes).map(walk).join("");
}

/* ── Card HTML with its own stylesheet ("소개문형식" HTML) ──
 * The app's own sanitizer drops <style> and class names, so a styled card would come out as
 * plain text. When a message carries a <style>, its styled blocks are shown in the same sandboxed
 * frame as the intro popup instead, with the message's CSS; plain story text around them stays
 * in the normal renderer (dialogue colour, *italics* and so on still work). */

const BLOCK_TAGS = new Set([
  "DIV", "CENTER", "SECTION", "ARTICLE", "HEADER", "FOOTER", "MAIN", "ASIDE", "NAV", "FIGURE",
  "TABLE", "DETAILS", "UL", "OL", "H1", "H2", "H3", "H4", "H5", "H6", "P", "BLOCKQUOTE", "PRE", "SVG", "IMG",
]);
const STRUCTURE_TAGS = new Set(["SECTION", "ARTICLE", "HEADER", "FOOTER", "MAIN", "ASIDE", "NAV", "FIGURE", "TABLE", "SVG"]);

function needsCardStyles(el: Element): boolean {
  const tag = el.tagName.toUpperCase();
  if (!BLOCK_TAGS.has(tag)) return false;
  if (STRUCTURE_TAGS.has(tag) || el.hasAttribute("class") || el.hasAttribute("id")) return true;
  return el.querySelector("[class],[id],svg,table") !== null;
}

type HtmlPiece = { type: "text"; content: string } | { type: "html_block"; html: string };

export function splitStyledHtml(text: string): HtmlPiece[] {
  if (!/<style[\s>]/i.test(text)) return [{ type: "text", content: text }];
  // The HTML parser would lowercase <Phone /> into an unknown <phone> element; park JSX tags in
  // placeholders and put the original text back afterwards. (Real comments are already gone.)
  const jsxStash: string[] = [];
  const parked = text.replace(JSX_TAG_RE, (whole: string, name: string) =>
    looksLikeComponentName(name) ? `<!--spoon-jsx-${jsxStash.push(whole) - 1}-->` : whole
  );
  const unpark = (html: string) => html.replace(/<!--spoon-jsx-(\d+)-->/g, (_m, i: string) => jsxStash[Number(i)] ?? "");
  const doc = new DOMParser().parseFromString(parked, "text/html");
  const sheets: string[] = [];
  doc.querySelectorAll("style").forEach((el) => {
    sheets.push(el.outerHTML);
    el.remove();
  });
  doc.querySelectorAll('link[rel~="stylesheet"]').forEach((el) => {
    sheets.push(el.outerHTML);
    el.remove();
  });
  const css = sheets.join("");

  const out: HtmlPiece[] = [];
  let kind: "text" | "html" | null = null;
  let buf: string[] = [];
  const flush = () => {
    const joined = buf.join("");
    if (kind === "html" && joined.trim()) out.push({ type: "html_block", html: css + joined });
    else if (kind === "text" && joined.trim()) out.push({ type: "text", content: joined });
    buf = [];
  };
  for (const node of Array.from(doc.body.childNodes)) {
    let nodeKind: "text" | "html" | null;
    let piece: string;
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent ?? "";
      // Back to source text: "<" must stay a character, not start a tag. Markdown (">" quotes, *, **) stays.
      piece = t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
      nodeKind = t.trim() ? "text" : null;
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      piece = unpark(el.outerHTML);
      nodeKind = needsCardStyles(el) ? "html" : "text";
    } else if (node.nodeType === Node.COMMENT_NODE && /^spoon-jsx-\d+$/.test((node as Comment).data)) {
      piece = unpark(`<!--${(node as Comment).data}-->`);
      nodeKind = "text";
    } else {
      continue;
    }
    if (nodeKind === null) {
      // Blank space between blocks belongs to whatever is around it.
      if (kind) buf.push(piece);
      continue;
    }
    if (kind !== nodeKind) {
      flush();
      kind = nodeKind;
    }
    buf.push(piece);
  }
  flush();
  return out.length > 0 ? out : [{ type: "text", content: "" }];
}

/* ── JSX tags nobody registered ──
 * <Phone date="..." /> only draws when a UI component with that tag is registered. Otherwise the
 * browser would silently drop it and leave a blank, so say what is missing instead. */

const HTML_TAG_NAMES = new Set(
  (
    "a abbr address area article aside audio b bdi bdo big blockquote body br button canvas caption center cite code col colgroup " +
    "data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure font footer form h1 h2 h3 h4 h5 h6 head " +
    "header hr html i iframe img input ins kbd label legend li link main map mark marquee meta meter nav noscript object ol optgroup " +
    "option output p param picture pre progress q rp rt ruby s samp script section select small source span strike strong style sub " +
    "summary sup svg table tbody td template textarea tfoot th thead time title tr track tt u ul var video wbr " +
    "path circle rect g defs line polyline polygon text tspan stop ellipse use symbol mask pattern filter image"
  ).split(" ")
);

function looksLikeComponentName(name: string): boolean {
  return /^[A-Z]/.test(name) && /[a-z]/.test(name) && !HTML_TAG_NAMES.has(name.toLowerCase());
}

type MissingPiece = HtmlPiece | { type: "missing_component"; tagName: string; raw: string };

// <Name attr="..." /> or <Name ...>...</Name> or a lone <Name ...>; quoted values may hold ">" or "/".
const JSX_TAG_RE = /<([A-Z][A-Za-z0-9_]*)((?:\s+[A-Za-z_][\w-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|\{[^}]*\}))?)*)\s*(\/>|>(?:([\s\S]*?)<\/\1\s*>)?)/g;

function splitMissingComponents(text: string): MissingPiece[] {
  if (!/<[A-Z]/.test(text)) return [{ type: "text", content: text }];
  const out: MissingPiece[] = [];
  let last = 0;
  JSX_TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = JSX_TAG_RE.exec(text)) !== null) {
    if (!looksLikeComponentName(m[1])) continue;
    if (m.index > last) out.push({ type: "text", content: text.slice(last, m.index) });
    out.push({ type: "missing_component", tagName: m[1], raw: m[0] });
    last = m.index + m[0].length;
  }
  if (last === 0) return [{ type: "text", content: text }];
  if (last < text.length) out.push({ type: "text", content: text.slice(last) });
  return out;
}

function MissingComponentNotice({ tagName, raw }: { tagName: string; raw: string }) {
  return (
    <div className={styles.missingComp} role="note">
      <strong>등록되지 않은 UI 컴포넌트예요: &lt;{tagName}&gt;</strong>
      <span>
        보관함 › UI 컴포넌트에서 태그 이름을 <b>{tagName}</b>(으)로 등록하면 이 자리에 그려져요.
      </span>
      <details>
        <summary>받은 코드 보기</summary>
        <pre>{raw}</pre>
      </details>
    </div>
  );
}

type RenderSegment = MessageSegment | { type: "missing_component"; tagName: string; raw: string };

export function MessageRenderer({
  content,
  highlightDialogue,
  singleNewlineMode = "br",
  regexRules,
  regexEnabled = true,
  uiComponents,
  disableSandbox = false,
  componentNotices = true,
  style,
}: {
  content: string;
  highlightDialogue: boolean;
  singleNewlineMode?: "br" | "paragraph";
  regexRules?: RegexRule[];
  regexEnabled?: boolean;
  uiComponents?: UiComponent[];
  disableSandbox?: boolean;
  /** Show a "not registered" box for unknown <JsxTags> (off for captured images). */
  componentNotices?: boolean;
  style?: React.CSSProperties;
}) {
  const storeComponents = useSpoonStore((s) => s.uiComponents);
  const activeComponents = uiComponents ?? storeComponents;

  const segments = useMemo((): RenderSegment[] => {
    let text = content;
    if (regexEnabled && regexRules && regexRules.length > 0) {
      const displayRules = regexRules.filter((r) => r.enabled && (r.scope === "display" || r.scope === "both"));
      if (displayRules.length > 0) text = applyRegexRules(text, displayRules);
    }
    // After the regex rules (they may turn a hidden note into something visible), hide the rest.
    text = stripHtmlComments(text);
    if (disableSandbox) {
      return [{ type: "text" as const, content: text }];
    }
    const out: RenderSegment[] = [];
    for (const seg of splitMessageWithComponents(text, activeComponents)) {
      if (seg.type !== "text") {
        out.push(seg);
        continue;
      }
      for (const piece of splitStyledHtml(seg.content)) {
        if (piece.type !== "text") {
          out.push(piece);
          continue;
        }
        for (const part of splitMissingComponents(piece.content)) {
          if (part.type === "missing_component" && !componentNotices) continue;
          out.push(part as RenderSegment);
        }
      }
    }
    return out.length > 0 ? out : [{ type: "text" as const, content: "" }];
  }, [content, regexRules, regexEnabled, activeComponents, disableSandbox, componentNotices]);

  const hasRichBlock = segments.some((s) => s.type !== "text");
  if (!hasRichBlock) {
    const html = sanitizeAndFormatHtml(segments[0]?.type === "text" ? segments[0].content : "", highlightDialogue, singleNewlineMode);
    return <div className={styles.prose} style={style} dangerouslySetInnerHTML={{ __html: html }} />;
  }

  return (
    <div className={styles.prose} style={style}>
      {segments.map((seg, idx) => {
        if (seg.type === "html_block") {
          return <SandboxHtmlFrame key={idx} html={seg.html} maxHeight={8000} />;
        }
        if (seg.type === "missing_component") {
          return <MissingComponentNotice key={idx} tagName={seg.tagName} raw={seg.raw} />;
        }
        if (seg.type === "component") {
          return (
            <SandboxComponentFrame
              key={idx}
              component={seg.component}
              props={seg.props}
              childrenText={seg.children}
            />
          );
        }
        const html = sanitizeAndFormatHtml(seg.content, highlightDialogue, singleNewlineMode);
        return <div key={idx} dangerouslySetInnerHTML={{ __html: html }} />;
      })}
    </div>
  );
}
