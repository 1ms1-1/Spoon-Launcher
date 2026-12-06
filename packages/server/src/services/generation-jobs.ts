/**
 * Replies keep generating on the server even if the browser leaves the chat, switches tabs or
 * drops the connection (phones do this when the screen turns off). The browser can come back
 * and "attach" to a running job: it gets the text so far, then the rest live.
 * Only the stop button (or a newer request for the same chat) cancels a job.
 */

export type GenerationAction = "chat" | "regenerate" | "continue" | "impersonate";

export type JobEvent =
  | { type: "start"; modelName: string; estimatedTokens: number; action: GenerationAction }
  | { type: "delta"; text: string }
  | { type: "thinking"; text: string }
  /** What the job is doing after the text arrived (e.g. "translating"). */
  | { type: "status"; text: string }
  | { type: "done"; data: Record<string, unknown> }
  | { type: "error"; error: string }
  | { type: "stopped" };

export interface GenerationOutcome {
  status: "done" | "error" | "stopped";
  action: GenerationAction;
  error?: string;
  /** Whether a browser was following the job when it ended (so it already showed the result). */
  delivered: boolean;
  at: number;
}

export interface GenerationJob {
  chatId: string;
  action: GenerationAction;
  controller: AbortController;
  started: Extract<JobEvent, { type: "start" }> | null;
  text: string;
  thinking: string;
  status: string;
  finished: JobEvent | null;
  listeners: Set<(e: JobEvent) => void>;
  startedAt: number;
}

const running = new Map<string, GenerationJob>();
const outcomes = new Map<string, GenerationOutcome>();
const OUTCOME_TTL_MS = 30 * 60 * 1000;

/** Start a job for a chat, cancelling any job already running there. */
export function startGenerationJob(chatId: string, action: GenerationAction): GenerationJob {
  const prev = running.get(chatId);
  const job: GenerationJob = {
    chatId,
    action,
    controller: new AbortController(),
    started: null,
    text: "",
    thinking: "",
    status: "",
    finished: null,
    listeners: new Set(),
    startedAt: Date.now(),
  };
  running.set(chatId, job);
  if (prev) {
    prev.controller.abort();
    emitJobEvent(prev, { type: "stopped" });
  }
  return job;
}

/** Send an event to everyone following the job. Returns whether anyone was following. */
export function emitJobEvent(job: GenerationJob, event: JobEvent): boolean {
  if (job.finished) return false;
  const watched = job.listeners.size > 0;
  if (event.type === "start") job.started = event;
  else if (event.type === "delta") job.text += event.text;
  else if (event.type === "thinking") job.thinking += event.text;
  else if (event.type === "status") job.status = event.text;
  if (event.type === "done" || event.type === "error" || event.type === "stopped") {
    job.finished = event;
    const current = running.get(job.chatId);
    if (current === job) running.delete(job.chatId);
    // A job replaced by a newer one must not overwrite that chat's result.
    if (!current || current === job) {
      outcomes.set(job.chatId, {
        status: event.type === "done" ? "done" : event.type === "error" ? "error" : "stopped",
        action: job.action,
        error: event.type === "error" ? event.error : undefined,
        delivered: watched,
        at: Date.now(),
      });
    }
  }
  for (const fn of job.listeners) {
    try {
      fn(event);
    } catch {
      // a listener that broke (closed connection) must not stop the job
    }
  }
  return watched;
}

export function getRunningJob(chatId: string): GenerationJob | undefined {
  return running.get(chatId);
}

export function getLastOutcome(chatId: string): GenerationOutcome | null {
  const o = outcomes.get(chatId);
  if (!o) return null;
  if (Date.now() - o.at > OUTCOME_TTL_MS) {
    outcomes.delete(chatId);
    return null;
  }
  return o;
}

/** A result nobody saw yet (the browser was away). Returned once, then marked as seen. */
export function takeUnseenOutcome(chatId: string): GenerationOutcome | null {
  const o = getLastOutcome(chatId);
  if (!o || o.delivered) return null;
  o.delivered = true;
  return { ...o, delivered: false };
}

/** The stop button. Returns false when nothing was running. */
export function stopGenerationJob(chatId: string): boolean {
  const job = running.get(chatId);
  if (!job) return false;
  job.controller.abort();
  emitJobEvent(job, { type: "stopped" });
  return true;
}

/**
 * Follow a job until it ends or `isClosed` reports the listener went away.
 * With `replay`, first sends what already happened (for a browser that comes back).
 */
export function followJob(
  job: GenerationJob,
  send: (e: JobEvent) => void,
  opts: { replay: boolean; onClosed: (cb: () => void) => void }
): Promise<void> {
  return new Promise<void>((resolve) => {
    if (opts.replay) {
      if (job.started) send(job.started);
      if (job.thinking) send({ type: "thinking", text: job.thinking });
      if (job.text) send({ type: "delta", text: job.text });
      if (job.status) send({ type: "status", text: job.status });
    }
    if (job.finished) {
      send(job.finished);
      resolve();
      return;
    }
    const listener = (e: JobEvent) => {
      send(e);
      if (e.type === "done" || e.type === "error" || e.type === "stopped") {
        job.listeners.delete(listener);
        resolve();
      }
    };
    job.listeners.add(listener);
    opts.onClosed(() => {
      job.listeners.delete(listener);
      resolve();
    });
  });
}

/** Test helper. */
export function resetGenerationJobsForTests(): void {
  for (const job of running.values()) job.controller.abort();
  running.clear();
  outcomes.clear();
}
