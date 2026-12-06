import { expandMacros } from "./macros.js";

/**
 * The {{...}} template language that preset files from other chat apps use: {{setvar}}/{{getvar}},
 * {{#if}} … {{else}} … {{/if}}, {{trim}}, {{// comments}} and friends.
 *
 * One TemplateEnv is shared by every block of one prompt, so a {{setvar}} in an early block is seen by
 * a {{getvar}} or {{#if}} in a later one. Blocks are rendered in prompt order. A macro this file does
 * not know is left exactly as it was written.
 */
export interface TemplateEnv {
  char: string;
  user: string;
  /** The model that will answer, for {{model}} and conditions like `model contains "gemini"`. */
  model?: string;
  now?: Date;
  /** What the user picked in the preset's choices, by variable name ({{name}} and `var:name`). */
  choices?: Record<string, string>;
  /** Variables from {{setvar}}. Pass the same Map to every block of one prompt. */
  vars?: Map<string, string>;
  /** Text for prompt macros such as {{description}} or {{summary}}, keyed in lower case. */
  values?: Record<string, string | (() => string)>;
}

/** `depth` counts choice values expanded inside choice values, so one that names itself stops. */
type Env = TemplateEnv & { vars: Map<string, string>; depth?: number };

type IfNode = { kind: "if"; cond: string; negate: boolean; then: Node[]; otherwise: Node[] };
type Node = { kind: "text"; text: string } | { kind: "tag"; body: string } | IfNode;

/** Stands in for {{trim}} until the whole text is built; then it eats the whitespace around it. */
const TRIM = "\u0000TRIM\u0000";
const TRIM_RE = /\s*\u0000TRIM\u0000\s*/g;

/** Values a bare {{#if x}} treats as unset. "off" is how presets name a choice that turns a part off. */
const FALSY = new Set(["", "false", "0", "null", "undefined", "off"]);

export function renderTemplate(text: string, env: TemplateEnv): string {
  if (!text) return "";
  if (!text.includes("{{")) return text;
  const e: Env = { ...env, vars: env.vars ?? new Map() };
  return renderNodes(parse(text), e).replace(TRIM_RE, "").replace(/\n{3,}/g, "\n\n");
}

/* ───────────── reading ───────────── */

/** Splits text into plain parts and {{tags}}. A tag may hold other tags: {{setvar::a::{{b}}}}. */
function tokenize(src: string): Array<{ text: string } | { tag: string }> {
  const out: Array<{ text: string } | { tag: string }> = [];
  let last = 0;
  let from = 0;
  while (from < src.length) {
    const open = src.indexOf("{{", from);
    if (open < 0) break;
    let depth = 0;
    let j = open;
    let end = -1;
    while (j < src.length - 1) {
      if (src[j] === "{" && src[j + 1] === "{") {
        depth++;
        j += 2;
      } else if (src[j] === "}" && src[j + 1] === "}") {
        depth--;
        j += 2;
        if (depth === 0) {
          end = j;
          break;
        }
      } else {
        j++;
      }
    }
    if (end < 0) break; // never closed: the rest stays plain text
    if (open > last) out.push({ text: src.slice(last, open) });
    out.push({ tag: src.slice(open + 2, end - 2) });
    last = from = end;
  }
  if (last < src.length) out.push({ text: src.slice(last) });
  return out;
}

function parse(src: string): Node[] {
  const root: Node[] = [];
  // `chained` marks the hidden {{#if}} an {{else if}} opens; one {{/if}} closes the whole chain.
  const stack: Array<{ node: IfNode; inElse: boolean; chained: boolean }> = [];
  const push = (n: Node) => {
    const top = stack[stack.length - 1];
    if (!top) root.push(n);
    else (top.inElse ? top.node.otherwise : top.node.then).push(n);
  };

  for (const t of tokenize(src)) {
    if ("text" in t) {
      push({ kind: "text", text: t.text });
      continue;
    }
    const body = t.tag.trim();
    const open = /^#(if|unless)\s+([\s\S]+)$/i.exec(body);
    if (open) {
      const node: IfNode = { kind: "if", cond: open[2].trim(), negate: open[1].toLowerCase() === "unless", then: [], otherwise: [] };
      push(node);
      stack.push({ node, inElse: false, chained: false });
      continue;
    }
    const elseIf = /^else\s+if\s+([\s\S]+)$/i.exec(body);
    if (elseIf && stack.length > 0) {
      const top = stack[stack.length - 1];
      top.inElse = true;
      const node: IfNode = { kind: "if", cond: elseIf[1].trim(), negate: false, then: [], otherwise: [] };
      top.node.otherwise.push(node);
      stack.push({ node, inElse: false, chained: true });
      continue;
    }
    if (/^else$/i.test(body)) {
      if (stack.length > 0) stack[stack.length - 1].inElse = true;
      continue;
    }
    if (/^\/(if|unless)$/i.test(body)) {
      while (stack.length > 0 && stack[stack.length - 1].chained) stack.pop();
      stack.pop();
      continue;
    }
    push({ kind: "tag", body: t.tag });
  }
  return root;
}

/* ───────────── writing ───────────── */

function renderNodes(nodes: Node[], env: Env): string {
  let out = "";
  for (const n of nodes) {
    if (n.kind === "text") out += n.text;
    else if (n.kind === "tag") out += runMacro(n.body.includes("{{") ? renderNodes(parse(n.body), env) : n.body, env);
    else out += renderNodes(test(n.cond, env) !== n.negate ? n.then : n.otherwise, env);
  }
  return out;
}

function findChoice(name: string, env: Env): string | undefined {
  const choices = env.choices ?? {};
  if (name in choices) return choices[name];
  const lower = name.toLowerCase();
  for (const k of Object.keys(choices)) if (k.toLowerCase() === lower) return choices[k];
  return undefined;
}

function lookup(name: string, env: Env): string {
  return findChoice(name, env) ?? env.vars.get(name) ?? "";
}

/** A picked option's text may hold macros of its own ({{user}}, or another choice like {{language}}). */
function expandChoice(value: string, env: Env): string {
  if (!value.includes("{{") || (env.depth ?? 0) >= 4) return value;
  return renderNodes(parse(value), { ...env, depth: (env.depth ?? 0) + 1 });
}

function numberOr(v: string): number | null {
  const t = v.trim();
  return t !== "" && !Number.isNaN(Number(t)) ? Number(t) : null;
}

function runMacro(body: string, env: Env): string {
  const t = body.trim();
  if (t.startsWith("//") || t.startsWith("!")) return ""; // {{// note}} and {{!-- note --}}

  // {{random:a,b,c}} — the one-colon, comma form
  const oneColon = /^(random|pick)\s*:(?!:)([\s\S]*)$/i.exec(t);
  if (oneColon) {
    const items = oneColon[2].split(",").map((s) => s.trim()).filter(Boolean);
    return items.length ? items[Math.floor(Math.random() * items.length)] : "";
  }

  const parts = t.split("::");
  const name = parts[0].trim();
  const key = name.toLowerCase();
  const args = parts.slice(1);
  const varName = (args[0] ?? "").trim();

  switch (key) {
    case "trim":
      return TRIM;
    case "newline":
      return "\n";
    case "noop":
      return "";
    case "setvar":
    case "setglobalvar":
      env.vars.set(varName, args.slice(1).join("::").replace(TRIM_RE, ""));
      return "";
    case "getvar":
    case "getglobalvar":
      return env.vars.get(varName) ?? "";
    case "addvar":
    case "addglobalvar": {
      const cur = env.vars.get(varName) ?? "";
      const add = args.slice(1).join("::");
      const a = numberOr(cur || "0");
      const b = numberOr(add);
      env.vars.set(varName, a !== null && b !== null ? String(a + b) : cur + add);
      return "";
    }
    case "incvar":
    case "decvar":
    case "incglobalvar":
    case "decglobalvar": {
      const next = (numberOr(env.vars.get(varName) ?? "0") ?? 0) + (key.startsWith("inc") ? 1 : -1);
      env.vars.set(varName, String(next));
      return String(next);
    }
    // Hooks for features of other apps that this one does not have: they add nothing.
    case "outlet":
    case "agent":
      return "";
    case "model":
      return env.model ?? "";
    case "char":
    case "charname":
    case "char_name":
    case "group":
    case "groupnotmuted":
      return env.char;
    case "user":
    case "username":
    case "user_name":
      return env.user;
  }

  if (args.length === 0) {
    const choice = findChoice(name, env);
    if (choice !== undefined) return expandChoice(choice, env);
    const value = env.values?.[key];
    if (value !== undefined) return typeof value === "function" ? value() : value;
  }

  // Dates, {{random::a::b}} and the rest of the simple macros.
  const raw = `{{${body}}}`;
  return expandMacros(raw, { char: env.char, user: env.user, now: env.now });
}

/* ───────────── conditions ───────────── */

/** Quote marks and the mark that closes each; presets written in word processors use curly ones. */
const QUOTES: Record<string, string> = { '"': '"', "'": "'", "“": "”", "‘": "’" };

/** Splits on `sep` outside quotes. */
function splitOutsideQuotes(s: string, sep: string): string[] {
  const out: string[] = [];
  let close = "";
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (close) {
      if (ch === close) close = "";
    } else if (ch in QUOTES) {
      close = QUOTES[ch];
    } else if (s.startsWith(sep, i)) {
      out.push(s.slice(start, i));
      start = i + sep.length;
      i += sep.length - 1;
    }
  }
  out.push(s.slice(start));
  return out;
}

function test(rawCond: string, env: Env): boolean {
  // A condition built from other macros, like {{#if {{getvar::x}}}}, compares the text they made.
  const nested = rawCond.includes("{{");
  const cond = nested ? renderNodes(parse(rawCond), env).replace(TRIM_RE, "") : rawCond;
  return splitOutsideQuotes(cond, "||").some((any) =>
    splitOutsideQuotes(any, "&&").every((all) => compare(all.trim(), env, nested))
  );
}

const OPERATOR =
  /^([\s\S]+?)\s*(==|!=|>=|<=|>|<|\bnot\s+contains\b|!contains\b|\bcontains\b|\bstartsWith\b|\bendsWith\b)\s*([\s\S]+)$/i;

function compare(expr: string, env: Env, literalWords: boolean): boolean {
  let s = expr.trim();
  let negate = false;
  for (;;) {
    if (s.startsWith("!") && !s.startsWith("!=")) {
      negate = !negate;
      s = s.slice(1).trim();
    } else if (/^not\s+/i.test(s) && !/^not\s+contains\b/i.test(s)) {
      negate = !negate;
      s = s.replace(/^not\s+/i, "");
    } else if (s.startsWith("(") && s.endsWith(")")) {
      s = s.slice(1, -1).trim();
    } else {
      break;
    }
  }

  const m = OPERATOR.exec(s);
  let result: boolean;
  if (!m) {
    result = !FALSY.has(operand(s, env, literalWords).trim().toLowerCase());
  } else {
    const a = operand(m[1], env, literalWords);
    const b = operand(m[3], env, literalWords, true);
    const op = m[2].toLowerCase().replace(/\s+/g, " ");
    const na = numberOr(a);
    const nb = numberOr(b);
    const both = na !== null && nb !== null;
    switch (op) {
      case "==":
        result = both ? na === nb : a.trim() === b.trim();
        break;
      case "!=":
        result = both ? na !== nb : a.trim() !== b.trim();
        break;
      case ">":
        result = both ? na > nb : a > b;
        break;
      case "<":
        result = both ? na < nb : a < b;
        break;
      case ">=":
        result = both ? na >= nb : a >= b;
        break;
      case "<=":
        result = both ? na <= nb : a <= b;
        break;
      case "contains":
        result = a.toLowerCase().includes(b.toLowerCase());
        break;
      case "not contains":
      case "!contains":
        result = !a.toLowerCase().includes(b.toLowerCase());
        break;
      case "startswith":
        result = a.toLowerCase().startsWith(b.toLowerCase());
        break;
      case "endswith":
        result = a.toLowerCase().endsWith(b.toLowerCase());
        break;
      default:
        result = false;
    }
  }
  return negate ? !result : result;
}

/** `compared`: the right side of an operator, where an unknown bare word means itself (model contains gemini). */
function operand(token: string, env: Env, literalWords: boolean, compared = false): string {
  const t = token.trim();
  if (t.length >= 2 && t[0] in QUOTES && t[t.length - 1] === QUOTES[t[0]]) return t.slice(1, -1);
  const choiceVar = /^var::?([\s\S]+)$/i.exec(t);
  if (choiceVar) return lookup(choiceVar[1].trim(), env);
  const getVar = /^get(?:global)?var::([\s\S]+)$/i.exec(t);
  if (getVar) return env.vars.get(getVar[1].trim()) ?? "";
  const lower = t.toLowerCase();
  if (lower === "model") return env.model ?? "";
  if (lower === "char" || lower === "charname") return env.char;
  if (lower === "user" || lower === "username") return env.user;
  if (numberOr(t) !== null) return t;
  if (literalWords) return t;
  return findChoice(t, env) ?? env.vars.get(t) ?? (compared ? t : "");
}
