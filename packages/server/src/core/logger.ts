import fs from "node:fs";
import path from "node:path";
import { scrubSecretsInText } from "./crypto.js";

export interface ServerLogEntry {
  id: number;
  time: string;
  level: "info" | "warn" | "error";
  source: string;
  message: string;
  details?: string;
}

const MAX_LOGS = 300;
const MAX_LOG_FILE_BYTES = 512 * 1024;
const logs: ServerLogEntry[] = [];
let nextId = 1;
let installed = false;
const startedAt = Date.now();
/** Set by enableServerLogOutput() in the real server (not in tests). */
let logFilePath: string | null = null;
let origConsoleError: (...args: unknown[]) => void = console.error.bind(console);

function writeLogFile(entries: ServerLogEntry[], append: boolean): void {
  if (!logFilePath) return;
  try {
    const text = entries.map((e) => JSON.stringify(e)).join("\n") + (entries.length ? "\n" : "");
    if (append) fs.appendFileSync(logFilePath, text, "utf8");
    else fs.writeFileSync(logFilePath, text, "utf8");
  } catch {
    // The log file is a convenience; never let it break the app.
  }
}

export function pushServerLog(
  level: ServerLogEntry["level"],
  source: string,
  message: string,
  details?: string
): void {
  const safeMsg = scrubSecretsInText(message).slice(0, 600);
  const safeDetails = details ? scrubSecretsInText(details).slice(0, 2000) : undefined;
  const entry: ServerLogEntry = {
    id: nextId++,
    time: new Date().toISOString(),
    level,
    source,
    message: safeMsg,
    details: safeDetails,
  };
  logs.push(entry);
  if (logs.length > MAX_LOGS) {
    logs.splice(0, logs.length - MAX_LOGS);
  }

  if (!logFilePath) return;
  // Warnings and errors also show in the black launcher window ("console" ones were already printed).
  if (level !== "info" && source !== "console") {
    origConsoleError(`[스푼 ${level === "error" ? "오류" : "경고"}] [${source}] ${safeMsg}`);
  }
  let size = 0;
  try {
    size = fs.statSync(logFilePath).size;
  } catch {
    // no file yet
  }
  if (size > MAX_LOG_FILE_BYTES) writeLogFile(logs, false);
  else writeLogFile([entry], true);
}

/**
 * Keep the log across restarts (data/logs/server-log.jsonl) and echo warnings/errors to the terminal.
 * Called once by the real server at startup; tests never call it, so they stay quiet and write no files.
 */
export function enableServerLogOutput(dir: string): void {
  if (logFilePath) return;
  const file = path.join(dir, "server-log.jsonl");
  let previous: ServerLogEntry[] = [];
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(file)) {
      previous = fs
        .readFileSync(file, "utf8")
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line): ServerLogEntry | null => {
          try {
            return JSON.parse(line) as ServerLogEntry;
          } catch {
            return null;
          }
        })
        .filter(
          (e): e is ServerLogEntry =>
            e !== null &&
            typeof e.message === "string" &&
            typeof e.time === "string" &&
            ["info", "warn", "error"].includes(e.level)
        );
    }
  } catch {
    previous = [];
  }
  // Older runs first, then what this run already logged; renumber so ids stay unique.
  const merged = [...previous, ...logs].slice(-MAX_LOGS);
  logs.length = 0;
  nextId = 1;
  for (const e of merged) logs.push({ ...e, id: nextId++ });
  logFilePath = file;
  writeLogFile(logs, false);
}

export function getServerLogs(): ServerLogEntry[] {
  return [...logs].reverse();
}

export function clearServerLogs(): void {
  logs.length = 0;
  writeLogFile([], false);
  pushServerLog("info", "system", "서버 로그를 비웠습니다.");
}

export function getServerUptimeSec(): number {
  return Math.floor((Date.now() - startedAt) / 1000);
}

function formatArgs(args: unknown[]): string {
  return args
    .map((a) => {
      if (a instanceof Error) return a.stack || a.message;
      if (typeof a === "string") return a;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(" ");
}

export function installConsoleLogCapture(): void {
  if (installed) return;
  installed = true;

  const origError = console.error.bind(console);
  const origWarn = console.warn.bind(console);
  origConsoleError = origError;

  console.error = (...args: unknown[]) => {
    origError(...args);
    const text = formatArgs(args);
    const lines = text.split(/\r?\n/);
    pushServerLog("error", "console", lines[0] || "오류 발생", lines.length > 1 ? lines.slice(1).join("\n") : undefined);
  };

  console.warn = (...args: unknown[]) => {
    origWarn(...args);
    pushServerLog("warn", "console", formatArgs(args));
  };

  pushServerLog("info", "system", `스푼 런처 서버 시작 (Node ${process.version})`);
}
