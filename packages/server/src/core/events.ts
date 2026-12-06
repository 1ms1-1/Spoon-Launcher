export interface SpoonServerEvent {
  type:
    | "proactive_message"
    | "memory_created"
    | "chat_updated"
    // A reply finished (or failed) while nobody was watching that chat.
    | "reply_ready"
    | "reply_failed"
    // Auto illustration finished or failed.
    | "illustration_done"
    | "illustration_failed";
  chatId: string;
  characterName?: string;
  preview?: string;
  title?: string;
  error?: string;
  timestamp: string;
}

type Listener = (ev: SpoonServerEvent) => void;

const listeners = new Set<Listener>();

export function subscribeEvents(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emitEvent(ev: Omit<SpoonServerEvent, "timestamp">): void {
  const full: SpoonServerEvent = { ...ev, timestamp: new Date().toISOString() };
  for (const fn of listeners) {
    try {
      fn(full);
    } catch {
      // ignore closed subscriber
    }
  }
}
