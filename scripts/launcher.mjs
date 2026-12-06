// Spoon Launcher starter.
// start-spoon.bat calls this (macOS/Linux: `node scripts/launcher.mjs`; Android/Termux: the `spoon`
// command from scripts/install-termux.sh).
// It checks Node, installs parts when they are missing or out of date, rebuilds the screen files
// when their source changed, makes sure no older server is still holding the port, then runs the
// server and opens the browser once the server answers.
// `--prepare` stops after the parts and screen files are ready (the installer uses it).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWin = process.platform === "win32";
const isAndroid = process.platform === "android";
const PREPARE_ONLY = process.argv.includes("--prepare");
const HOST = "127.0.0.1";
const PORT = Number(process.env.SPOON_PORT || 4910);
const APP_URL = `http://${HOST}:${PORT}`;
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const p = (...parts) => path.join(root, ...parts);

try {
  process.title = "스푼 런처 · Spoon Launcher";
} catch {
  // not important
}

// ---------- look ----------
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
// A phone held upright fits about 40-60 letters a line; the big title and padded rows would wrap.
const narrow = Boolean(process.stdout.columns) && process.stdout.columns < 64;
const paint = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const gold = paint("38;5;222");
const cream = paint("38;5;230");
const mint = paint("38;5;121");
const sky = paint("38;5;117");
const red = paint("38;5;210");
const yellow = paint("38;5;228");
const dim = paint("2");
const bold = paint("1");
const TITLE_SHADES = ["38;5;218", "38;5;217", "38;5;211", "38;5;210", "38;5;204"].map(paint);

const LETTERS = {
  S: [" ____  ", "/ ___| ", "\\___ \\ ", " ___) |", "|____/ "],
  P: [" ____  ", "|  _ \\ ", "| |_) |", "|  __/ ", "|_|    "],
  O: ["  ___  ", " / _ \\ ", "| | | |", "| |_| |", " \\___/ "],
  N: [" _   _ ", "| \\ | |", "|  \\| |", "| |\\  |", "|_| \\_|"],
};
const SPOON = [
  '     .-"""-.     ',
  "    /  .    \\    ",
  "    \\       /    ",
  "     '-._.-'     ",
  "       | |       ",
  "       | |       ",
  "       |_|       ",
];

const TIPS = [
  "최근 대화 목록에서 방 이름을 꾹 누르면 이름 바꾸기 · 상단 고정 · 삭제를 할 수 있어요.",
  "봇카드 제작실의 AI 상담실은 초기화를 누르기 전까지 대화가 그대로 남아 있어요.",
  "모르는 게 생기면 왼쪽 메뉴의 도움말을 열어 보세요.",
  "답이 마음에 안 들면 다시 쓰기를 눌러 새 답을 받아 보세요. 예전 답도 남아 있어요.",
  "영어·일본어·중국어 롤플도 돼요. 채팅방 입력창 아래 출력 언어 칩을 눌러 보세요. (2단계부터)",
  ...(isAndroid
    ? [
        "spoon backup 을 입력하면 대화와 캐릭터를 휴대폰 다운로드 폴더에 백업해요.",
        "spoon update 를 입력하면 최신 버전으로 바꾸고 켜요.",
      ]
    : [
        "data 폴더를 통째로 복사해 두면 그게 바로 백업이에요.",
        "같은 와이파이의 휴대폰에서도 열 수 있어요. 설정 › 서버 · 보안에서 같은 와이파이 접속을 켜 보세요.",
      ]),
];

function banner() {
  if (narrow) {
    console.log("");
    console.log("  " + bold(TITLE_SHADES[2]("S P O O N")) + "  " + cream("L A U N C H E R"));
    console.log("  " + cream("스푼 런처") + "  " + dim(`v${pkg.version}`));
    console.log("");
    return;
  }
  const word = [0, 1, 2, 3, 4].map((r) => [..."SPOON"].map((ch) => LETTERS[ch][r]).join(" "));
  const right = [
    ...word.map((line, i) => bold(TITLE_SHADES[i](line))),
    "  " + cream("L A U N C H E R"),
    "  " + cream("스푼 런처") + "  " + dim(`v${pkg.version}`),
  ];
  console.log("");
  SPOON.forEach((s, i) => console.log(gold(s) + (right[i] ?? "")));
  console.log("");
}

/** Display width in a terminal: Hangul and other wide letters take two cells. */
function cells(s) {
  let n = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    const wide =
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe30 && cp <= 0xfe4f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6);
    n += wide ? 2 : 1;
  }
  return n;
}
const pad = (s, w) => s + " ".repeat(Math.max(0, w - cells(s)));

const TOTAL = 4;
function stepLine(n, label, detail, status = "ok") {
  const mark = status === "ok" ? mint("OK") : status === "warn" ? yellow("!!") : status === "fail" ? red("XX") : sky("..");
  if (narrow) console.log(`  ${dim(`[${n}/${TOTAL}]`)} ${mark} ${bold(label)} ${detail}`);
  else console.log(`  ${dim(`[${n}/${TOTAL}]`)} ${bold(pad(label, 10))} ${pad(detail, 44)} ${mark}`);
}
const note = (msg, color = dim) => console.log(`        ${color(msg)}`);

function fail(msg, hint) {
  console.log("");
  console.log("  " + red(msg));
  if (hint) for (const line of [].concat(hint)) console.log("  " + dim(line));
  console.log("");
  process.exit(1);
}

// ---------- files ----------
function mtime(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}
function newestIn(dir) {
  let newest = 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue;
    const full = path.join(dir, e.name);
    newest = Math.max(newest, e.isDirectory() ? newestIn(full) : mtime(full));
  }
  return newest;
}

// ---------- pnpm ----------
const pnpmEnv = { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" };
let pnpmPrefix = null;
function quietOk(command) {
  const r = spawnSync(command, { cwd: root, shell: true, stdio: "ignore", env: pnpmEnv });
  return r.status === 0;
}
function findPnpm() {
  if (pnpmPrefix) return pnpmPrefix;
  for (const prefix of ["pnpm", "corepack pnpm"]) {
    if (quietOk(`${prefix} --version`)) return (pnpmPrefix = prefix);
  }
  if (quietOk("npx --yes pnpm@11 --version")) return (pnpmPrefix = "npx --yes pnpm@11");
  return null;
}
function runPnpm(args) {
  const prefix = findPnpm();
  if (!prefix) return false;
  const r = spawnSync(`${prefix} ${args}`, { cwd: root, shell: true, stdio: "inherit", env: pnpmEnv });
  return r.status === 0;
}

// ---------- port ----------
async function spoonHealth(timeoutMs = 1200) {
  try {
    const res = await fetch(`${APP_URL}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    return body && body.app === "spoon-launcher" ? body : null;
  } catch {
    return null;
  }
}
function portTaken() {
  return new Promise((resolve) => {
    const s = net.connect({ host: HOST, port: PORT });
    const done = (v) => {
      s.destroy();
      resolve(v);
    };
    s.setTimeout(800);
    s.once("connect", () => done(true));
    s.once("timeout", () => done(false));
    s.once("error", () => done(false));
  });
}
function listeningPids() {
  const pids = new Set();
  if (isWin) {
    const r = spawnSync("netstat", ["-ano", "-p", "TCP"], { encoding: "utf8" });
    for (const line of (r.stdout || "").split(/\r?\n/)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 5 || cols[0].toUpperCase() !== "TCP") continue;
      const local = cols[1];
      const foreign = cols[2];
      const pid = Number(cols[cols.length - 1]);
      const isListen = /^(0\.0\.0\.0|\[::\]|\*):0$/.test(foreign);
      if (isListen && local.endsWith(`:${PORT}`) && pid > 0) pids.add(pid);
    }
  } else {
    const r = spawnSync("lsof", ["-ti", `tcp:${PORT}`, "-sTCP:LISTEN"], { encoding: "utf8" });
    for (const s of (r.stdout || "").split(/\s+/)) if (Number(s) > 0) pids.add(Number(s));
    if (pids.size === 0 && isAndroid) {
      // Termux has no lsof unless it is installed. Inside Termux only Spoon Launcher runs src/main.ts.
      const g = spawnSync("pgrep", ["-f", "src/main\\.ts"], { encoding: "utf8" });
      for (const s of (g.stdout || "").split(/\s+/)) if (Number(s) > 0) pids.add(Number(s));
    }
  }
  pids.delete(process.pid);
  return [...pids];
}
function stopPid(pid) {
  if (isWin) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  else {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function ask(question) {
  if (!process.stdin.isTTY) return Promise.resolve("");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase());
    });
  });
}
function openBrowser() {
  if (process.env.SPOON_NO_BROWSER === "1") return;
  try {
    const opts = { detached: true, stdio: "ignore" };
    const child = isWin
      ? spawn("cmd", ["/c", "start", '""', APP_URL], { ...opts, windowsVerbatimArguments: true })
      : process.platform === "darwin"
        ? spawn("open", [APP_URL], opts)
        : isAndroid
          ? spawn("termux-open-url", [APP_URL], opts)
          : spawn("xdg-open", [APP_URL], opts);
    // A missing opener (no desktop, no Termux tools) reports here; without a listener it would
    // take the launcher, and the server with it, down.
    child.on("error", () => {});
    child.unref();
  } catch {
    // the address is printed anyway
  }
}

/** How to run the launcher again with another port, in this system's words. */
const portHint = isWin
  ? "set SPOON_PORT=4920  후 다시 실행"
  : isAndroid
    ? "SPOON_PORT=4920 spoon"
    : "SPOON_PORT=4920 node scripts/launcher.mjs";

// ---------- main ----------
async function main() {
  banner();

  // 1. Node
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 24) {
    stepLine(1, "실행 환경", `Node.js v${process.versions.node}`, "fail");
    fail(
      "Node.js 24 이상이 필요해요.",
      isAndroid
        ? ["Termux에서  pkg upgrade  를 입력해 최신으로 바꾼 뒤 다시 켜 주세요."]
        : ["https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행해 주세요."]
    );
  }
  stepLine(1, "실행 환경", `Node.js v${process.versions.node}`);

  // 2. parts (node_modules)
  const modulesMark = p("node_modules", ".modules.yaml");
  const tsxCli = p("packages", "server", "node_modules", "tsx", "dist", "cli.mjs");
  const manifests = [
    p("package.json"),
    p("pnpm-lock.yaml"),
    p("packages", "shared", "package.json"),
    p("packages", "server", "package.json"),
    p("packages", "client", "package.json"),
  ];
  const hasParts = fs.existsSync(modulesMark) && fs.existsSync(tsxCli);
  const partsStale = hasParts && Math.max(...manifests.map(mtime)) > mtime(modulesMark);
  if (!hasParts || partsStale) {
    stepLine(2, "부품", hasParts ? "새 부품이 있어서 설치할게요" : "처음이라 설치할게요 (몇 분 걸려요)", "busy");
    console.log("");
    const ok = runPnpm("install");
    console.log("");
    if (ok) {
      const now = new Date();
      try {
        fs.utimesSync(modulesMark, now, now);
      } catch {
        // pnpm wrote it just now anyway
      }
      stepLine(2, "부품", "설치를 마쳤어요");
    } else if (hasParts) {
      stepLine(2, "부품", "설치에 실패해서 원래 부품으로 켤게요", "warn");
    } else if (!findPnpm()) {
      stepLine(2, "부품", "pnpm을 찾지 못했어요", "fail");
      fail("부품을 설치하려면 pnpm이 필요해요.", [
        isWin
          ? "PowerShell을 관리자 권한으로 열고  corepack enable  을 실행한 뒤 다시 켜 주세요."
          : "npm install -g pnpm  을 실행한 뒤 다시 켜 주세요.",
      ]);
    } else {
      stepLine(2, "부품", "설치하지 못했어요", "fail");
      fail("부품 설치에 실패했어요. 인터넷 연결을 확인하고 다시 실행해 주세요.");
    }
  } else {
    stepLine(2, "부품", "모두 준비되어 있어요");
  }

  // 3. screen files (client build)
  const distIndex = p("packages", "client", "dist", "index.html");
  const sourceNewest = Math.max(
    newestIn(p("packages", "client", "src")),
    newestIn(p("packages", "client", "public")),
    newestIn(p("packages", "shared", "src")),
    mtime(p("packages", "client", "index.html")),
    mtime(p("packages", "client", "vite.config.ts")),
    mtime(p("packages", "client", "package.json"))
  );
  const hasDist = fs.existsSync(distIndex);
  if (!hasDist || sourceNewest > mtime(distIndex)) {
    stepLine(3, "화면 파일", hasDist ? "바뀐 곳이 있어서 새로 만들게요" : "처음이라 만들게요", "busy");
    console.log("");
    const ok = runPnpm("--filter @spoon/client build");
    console.log("");
    if (ok) stepLine(3, "화면 파일", "새로 만들었어요");
    else if (hasDist) stepLine(3, "화면 파일", "만들지 못해서 예전 화면으로 켤게요", "warn");
    else {
      stepLine(3, "화면 파일", "만들지 못했어요", "fail");
      fail("화면 파일을 만들지 못했어요. 위쪽의 오류를 확인해 주세요.");
    }
  } else {
    stepLine(3, "화면 파일", "최신이에요");
  }

  if (PREPARE_ONLY) {
    console.log("");
    note("준비를 마쳤어요.", mint);
    return;
  }

  // 4. server
  if (await portTaken()) {
    const running = await spoonHealth();
    if (!running) {
      stepLine(4, "서버", `${PORT}번 문을 다른 프로그램이 쓰고 있어요`, "fail");
      fail(`다른 프로그램이 ${PORT}번 포트를 쓰고 있어요.`, [
        `그 프로그램을 끄거나, 다른 번호로 켜 보세요.  예)  ${portHint}`,
      ]);
    }
    // A server started before the latest code change runs old code, and newer screens can break on it.
    const codeNewest = Math.max(newestIn(p("packages", "server", "src")), newestIn(p("packages", "shared", "src")));
    const startedAt = Date.parse(running.startedAt || "");
    const outdated = !Number.isFinite(startedAt) || startedAt < codeNewest;
    if (outdated) {
      stepLine(4, "서버", "예전 코드로 켜진 서버가 있어요", "warn");
      note(
        isAndroid ? "업데이트 전에 켠 서버가 남아 있어요. 끄고 새로 켤게요." : "업데이트 전에 켠 검은 창이 남아 있어요. 끄고 새로 켤게요.",
        yellow
      );
    } else {
      stepLine(4, "서버", "이미 켜져 있어요", "warn");
      const answer = await ask(`        ${bold("Enter")} = 그대로 두고 브라우저만 열기   ${bold("R")} = 껐다가 다시 켜기  > `);
      if (answer !== "r" && answer !== "ㄱ") {
        openBrowser();
        console.log("");
        note(`브라우저를 열었어요: ${APP_URL}`, sky);
        await wait(1500);
        process.exit(0);
      }
    }
    for (const pid of listeningPids()) stopPid(pid);
    for (let i = 0; i < 25 && (await portTaken()); i++) await wait(200);
    if (await portTaken())
      fail(
        isAndroid
          ? "예전 서버를 끄지 못했어요. 알림창의 Termux에서 Exit 를 눌러 모두 끈 뒤 다시 켜 주세요."
          : "예전 서버를 끄지 못했어요. 예전 검은 창을 직접 닫은 뒤 다시 실행해 주세요."
      );
    note("예전 서버를 껐어요.", mint);
  }

  stepLine(4, "서버", "켜는 중...", "busy");
  console.log("");

  let ready = false;
  let stopping = false;
  // Ctrl+C reaches the server too; this window just waits for it to finish and says goodbye.
  process.on("SIGINT", () => {
    stopping = true;
  });

  const child = spawn(process.execPath, [tsxCli, "src/main.ts"], {
    cwd: p("packages", "server"),
    stdio: "inherit",
    env: process.env,
  });
  child.on("exit", (code, signal) => {
    console.log("");
    if (stopping || signal) {
      console.log("  " + gold("스푼 런처를 껐어요. 다음에 또 만나요!"));
      console.log("");
      process.exit(0);
    }
    if (!ready) fail("서버가 켜지다가 멈췄어요. 위쪽의 오류 내용을 확인해 주세요.");
    console.log("  " + dim(`서버가 꺼졌어요. (코드 ${code})`));
    process.exit(code || 0);
  });

  for (let i = 0; i < 240 && !ready; i++) {
    await wait(400);
    if (child.exitCode !== null) return;
    if (await spoonHealth(800)) ready = true;
  }
  if (!ready) {
    note("서버가 아직 대답하지 않아요. 조금 더 기다려 보세요.", yellow);
    return;
  }

  const line = dim("  " + "-".repeat(narrow ? Math.max(20, process.stdout.columns - 4) : 66));
  console.log("");
  console.log(line);
  console.log(`   ${mint(bold("준비 완료!"))}   ${bold(sky(APP_URL))}  ${process.env.SPOON_NO_BROWSER === "1" ? "" : dim("(브라우저가 열려요)")}`);
  if (isAndroid) {
    console.log(`   ${dim("·")} 브라우저로 넘어가도 Termux는 켜 둔 채로 두세요. 알림창에 Termux가 보이면 돼요.`);
    console.log(`   ${dim("·")} 끄려면 화면 아래 ${bold("CTRL")} 을 누른 채 ${bold("C")} 를 눌러요.`);
    console.log(`   ${dim("·")} Termux 앱을 지우면 대화도 같이 지워져요. 가끔 ${bold("spoon backup")} 으로 백업해 두세요.`);
  } else {
    console.log(`   ${dim("·")} 이 창을 닫거나 ${bold("Ctrl + C")} 를 누르면 스푼 런처가 꺼져요.`);
    console.log(`   ${dim("·")} 대화와 캐릭터는 data 폴더에 저장돼서, 껐다 켜도 그대로예요.`);
  }
  console.log(`   ${gold("팁")} ${TIPS[Math.floor(Math.random() * TIPS.length)]}`);
  console.log(line);
  console.log("");
  openBrowser();
}

main().catch((err) => {
  fail("시작하다가 문제가 생겼어요.", [String(err?.stack || err)]);
});
