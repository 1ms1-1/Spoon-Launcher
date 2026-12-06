export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const isForm = init?.body instanceof FormData;
  const headers: Record<string, string> = isForm ? {} : { "content-type": "application/json" };
  const res = await fetch(path, {
    ...init,
    headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
  });
  const json = (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as {
    ok: boolean;
    data?: T;
    error?: string;
  };
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `요청 실패 (${res.status})`);
  }
  return json.data as T;
}

/**
 * How a streamed request ended:
 * - "finished": the server sent its final event (done / error / stopped / idle)
 * - "dropped": the connection broke before that (phone asleep, network blip); the reply may
 *   still be running on the server, so the caller can re-attach
 * - "aborted": the caller cancelled with its signal
 */
export type StreamEnd = "finished" | "dropped" | "aborted";

export async function streamPost(
  path: string,
  body: Record<string, unknown>,
  handlers: {
    onStart?: (data: { modelName: string; estimatedTokens: number; action?: string }) => void;
    onDelta?: (text: string) => void;
    onThinking?: (text: string) => void;
    /** What the server does after the text arrived ("translating"). */
    onStatus?: (status: string) => void;
    onDone?: (data: Record<string, unknown>) => void;
    onError?: (msg: string) => void;
    /** The reply was stopped (stop button, or replaced by a newer request). */
    onStopped?: () => void;
    /** /generation/attach: nothing is running in this chat. `outcome` is a result the user hasn't seen. */
    onIdle?: (data: { outcome: { status: string; action: string; error?: string } | null }) => void;
  },
  opts: { signal?: AbortSignal } = {}
): Promise<StreamEnd> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: opts.signal,
    });
  } catch (e) {
    if (opts.signal?.aborted) return "aborted";
    if (path.endsWith("/attach")) return "dropped";
    handlers.onError?.(e instanceof Error && e.message !== "Failed to fetch" ? e.message : "서버에 연결하지 못했어요. 스푼런처가 켜져 있는지 확인해 주세요.");
    return "finished";
  }
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "");
    let message = text;
    try {
      // Server errors come back as {"ok":false,"error":"..."}: show just the sentence.
      const parsed = JSON.parse(text) as { error?: unknown };
      if (typeof parsed.error === "string" && parsed.error) message = parsed.error;
    } catch {
      // not JSON, keep the raw text
    }
    handlers.onError?.(message || `요청 실패 (${res.status})`);
    return "finished";
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let currentEvent = "message";
  let finished = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line.startsWith("event:")) {
          currentEvent = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          const raw = line.slice(5).trim();
          if (!raw) continue;
          let parsed: Record<string, unknown>;
          try {
            parsed = JSON.parse(raw);
          } catch {
            continue;
          }
          if (currentEvent === "start") handlers.onStart?.(parsed as { modelName: string; estimatedTokens: number; action?: string });
          else if (currentEvent === "delta") handlers.onDelta?.(String(parsed.text || ""));
          else if (currentEvent === "thinking") handlers.onThinking?.(String(parsed.text || ""));
          else if (currentEvent === "status") handlers.onStatus?.(String(parsed.text || ""));
          else if (currentEvent === "done") {
            finished = true;
            handlers.onDone?.(parsed);
          } else if (currentEvent === "error") {
            finished = true;
            handlers.onError?.(String(parsed.error || "생성 오류"));
          } else if (currentEvent === "stopped") {
            finished = true;
            handlers.onStopped?.();
          } else if (currentEvent === "idle") {
            finished = true;
            handlers.onIdle?.(parsed as { outcome: { status: string; action: string; error?: string } | null });
          }
        }
      }
    }
  } catch {
    if (opts.signal?.aborted) return "aborted";
    return finished ? "finished" : "dropped";
  }
  if (opts.signal?.aborted) return "aborted";
  return finished ? "finished" : "dropped";
}
