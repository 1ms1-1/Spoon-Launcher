import { lookupBuiltinModelPrice } from "@spoon/shared";

interface CatalogEntry {
  input: number;
  output: number;
  name: string;
  /** models.dev provider id ("anthropic", "openrouter", ...) and its display name. */
  providerId: string;
  providerName: string;
}

/**
 * models.dev lists the same model under many sellers (the maker itself, OpenRouter, NanoGPT, ...),
 * each with its own price. We keep all of them and pick the seller that best matches the user's
 * connection, falling back to the model maker's own price.
 */
let catalogMap = new Map<string, CatalogEntry[]>();
let lastFetchedAt = 0;
let inflight: Promise<void> | null = null;
const TTL_MS = 12 * 60 * 60 * 1000;

function norm(s: string): string {
  return s.toLowerCase().replace(/^.*\//, "").replace(/\./g, "-").replace(/_/g, "-");
}

function stripDate(key: string): string {
  return key.replace(/-(\d{8}|\d{4}-\d{2}-\d{2}|latest)$/, "");
}

export async function refreshPriceCatalog(force = false): Promise<number> {
  if (!force && catalogMap.size > 0 && Date.now() - lastFetchedAt < TTL_MS) {
    return catalogMap.size;
  }
  if (!inflight) {
    inflight = (async () => {
      try {
        const res = await fetch("https://models.dev/api.json", {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(7000),
        });
        if (!res.ok) return;
        const json = (await res.json()) as Record<
          string,
          {
            id?: string;
            name?: string;
            models?: Record<string, { id?: string; name?: string; cost?: { input?: number; output?: number } }>;
          }
        >;
        const next = new Map<string, CatalogEntry[]>();
        for (const [provKey, prov] of Object.entries(json)) {
          if (!prov?.models) continue;
          const providerId = String(prov.id || provKey).toLowerCase();
          const providerName = String(prov.name || provKey);
          for (const [id, m] of Object.entries(prov.models)) {
            const inp = Number(m?.cost?.input ?? 0);
            const out = Number(m?.cost?.output ?? 0);
            if (inp > 0 || out > 0) {
              const entry = { input: inp, output: out, name: m.name || id, providerId, providerName };
              const key = norm(m.id || id);
              // Also file dated ids ("...-20250929") under the plain name people usually pick.
              const plain = stripDate(key);
              for (const k of plain === key ? [key] : [key, plain]) {
                const list = next.get(k) ?? [];
                list.push(entry);
                next.set(k, list);
              }
            }
          }
        }
        if (next.size > 0) {
          catalogMap = next;
          lastFetchedAt = Date.now();
        }
      } catch {
        // Offline or timeout: keep builtin reference prices
      } finally {
        inflight = null;
      }
    })();
  }
  await inflight;
  return catalogMap.size;
}

export interface ResolvedPrice {
  inputPricePerM: number;
  outputPricePerM: number;
  source: "custom" | "catalog" | "builtin" | "demo" | "unknown";
  label: string;
}

/** Who makes a model, judged from its name: their own price is the fairest reference. */
const MAKER_BY_PREFIX: Array<[RegExp, string[]]> = [
  [/^claude/, ["anthropic"]],
  [/^(gpt|o\d|chatgpt|davinci|text-embedding)/, ["openai"]],
  [/^(gemini|gemma)/, ["google"]],
  [/^deepseek/, ["deepseek"]],
  [/^grok/, ["xai"]],
  [/^(mistral|mixtral|codestral|magistral|ministral|pixtral|devstral)/, ["mistral"]],
  [/^(kimi|moonshot)/, ["moonshotai"]],
  [/^glm/, ["zai", "zhipuai"]],
  [/^(qwen|qwq)/, ["alibaba"]],
  [/^command/, ["cohere"]],
  [/^minimax/, ["minimax"]],
  [/^llama/, ["meta", "llama"]],
];

/** Our connection kinds that are the maker's own API. */
const NATIVE_PROVIDER: Record<string, string> = { anthropic: "anthropic", gemini: "google", openai: "openai" };

function pickCatalogEntry(list: CatalogEntry[], params: { provider: string; modelId: string; baseUrl?: string }): {
  entry: CatalogEntry;
  official: boolean;
} {
  const host = (params.baseUrl || "").toLowerCase();
  // A relay we know is listed on models.dev: use its own price.
  const relayHints: Array<[string, (id: string) => boolean]> = [
    ["openrouter", (id) => id === "openrouter"],
    ["nano-gpt", (id) => id.includes("nano")],
    ["nanogpt", (id) => id.includes("nano")],
    ["together", (id) => id.includes("together")],
    ["fireworks", (id) => id.includes("fireworks")],
    ["groq", (id) => id === "groq"],
    ["deepinfra", (id) => id.includes("deepinfra")],
  ];
  for (const [hint, match] of relayHints) {
    if (host.includes(hint)) {
      const hit = list.find((e) => match(e.providerId));
      if (hit) return { entry: hit, official: false };
    }
  }
  const makers = new Set<string>();
  const native = NATIVE_PROVIDER[params.provider];
  if (native) makers.add(native);
  const bare = norm(params.modelId);
  for (const [re, ids] of MAKER_BY_PREFIX) if (re.test(bare)) ids.forEach((i) => makers.add(i));
  const official = list.find((e) => makers.has(e.providerId));
  if (official) return { entry: official, official: true };
  // The maker no longer lists it (older model): OpenRouter passes maker prices through, so prefer it.
  const fallback = list.find((e) => e.providerId === "openrouter") ?? list.find((e) => e.providerId === "nano-gpt") ?? list[0]!;
  return { entry: fallback, official: false };
}

export function resolveModelPrice(params: {
  provider: string;
  modelId: string;
  storedInput: number;
  storedOutput: number;
  /** The connection's API address, to prefer that relay's own listed price. */
  baseUrl?: string;
}): ResolvedPrice {
  if (params.provider === "demo" || params.modelId === "spoon-demo-v1") {
    return { inputPricePerM: 0, outputPricePerM: 0, source: "demo", label: "무료 연습" };
  }
  if (params.storedInput > 0 || params.storedOutput > 0) {
    return {
      inputPricePerM: params.storedInput,
      outputPricePerM: params.storedOutput,
      source: "custom",
      label: "지정 단가",
    };
  }
  const key = norm(params.modelId);
  const candidates = catalogMap.get(key) ?? catalogMap.get(stripDate(key));
  if (candidates && candidates.length > 0) {
    const { entry, official } = pickCatalogEntry(candidates, params);
    return {
      inputPricePerM: entry.input,
      outputPricePerM: entry.output,
      source: "catalog",
      label: official ? `${entry.providerName} 공식 가격 기준` : `${entry.providerName} 판매 가격 기준`,
    };
  }
  const fromBuiltin = lookupBuiltinModelPrice(params.modelId);
  if (fromBuiltin) {
    return {
      inputPricePerM: fromBuiltin.inputPricePerM,
      outputPricePerM: fromBuiltin.outputPricePerM,
      source: "builtin",
      label: `내장 참고 단가 (${fromBuiltin.label})`,
    };
  }
  return { inputPricePerM: 0, outputPricePerM: 0, source: "unknown", label: "단가 미등록" };
}

/** Test helper: set catalog entries without going online. */
export function setPriceCatalogForTests(entries: Array<{ modelId: string } & CatalogEntry>): void {
  const next = new Map<string, CatalogEntry[]>();
  for (const e of entries) {
    const key = norm(e.modelId);
    const list = next.get(key) ?? [];
    list.push({ input: e.input, output: e.output, name: e.name, providerId: e.providerId, providerName: e.providerName });
    next.set(key, list);
  }
  catalogMap = next;
  lastFetchedAt = Date.now();
}
