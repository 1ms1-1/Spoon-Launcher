import { getProviderPreset, type Connection, type ProviderKind } from "@spoon/shared";

/** "https://global.yylx.io/v1" -> "global.yylx.io" */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/**
 * A name for a new connection when the user leaves it blank:
 * relay/custom addresses use their host (so two relays don't look the same), and repeats get " 2", " 3"...
 */
export function suggestConnectionName(provider: ProviderKind, baseUrl: string, existing: Connection[]): string {
  const preset = getProviderPreset(provider);
  const host = hostOf(baseUrl);
  const isAddressBased = provider === "custom" || baseUrl.trim() !== preset.defaultBaseUrl;
  const base = isAddressBased && host ? host : preset.name;
  const taken = new Set(existing.map((c) => c.name));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/**
 * Short labels for the model picker rail, unique per connection.
 * Default-named connections show the provider's short name; if two would look the same
 * (e.g. two "직접연결" relays added before naming existed), their address host is used instead.
 */
export function shortConnectionLabels(conns: Connection[]): Map<string, string> {
  const first = conns.map((c) => {
    const preset = getProviderPreset(c.provider);
    return { c, label: c.provider === "demo" || c.name === preset.name ? preset.shortName : c.name };
  });
  const count = (label: string) => first.filter((x) => x.label === label).length;
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const { c, label } of first) {
    let next = count(label) > 1 ? hostOf(c.baseUrl) || label : label;
    if (used.has(next)) {
      let n = 2;
      while (used.has(`${next} ${n}`)) n++;
      next = `${next} ${n}`;
    }
    used.add(next);
    out.set(c.id, next);
  }
  return out;
}

/** Short line that tells two connections apart: key preview + address host. */
export function connectionDetail(conn: Connection): string {
  if (conn.provider === "demo") return "무료 연습 모드";
  return [conn.keyPreview, hostOf(conn.baseUrl)].filter(Boolean).join(" · ");
}
