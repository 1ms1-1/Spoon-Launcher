import path from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { getAuthConfig } from "./core/auth.js";
import { config } from "./core/config.js";
import { getMasterKeyMode } from "./core/crypto.js";
import { getDb } from "./core/db.js";
import { initLanAccess } from "./core/lan.js";
import { enableServerLogOutput } from "./core/logger.js";
import { ensureInitialSeed } from "./core/seed.js";
import { refreshPriceCatalog } from "./services/pricing-catalog.js";
import { startProactiveScheduler } from "./services/proactive.js";
import { purgeExpiredTrash } from "./services/message-trash.js";

function warnAboutExposedSetup() {
  const isLocalOnly = config.host === "127.0.0.1" || config.host === "localhost" || config.host === "::1";
  if (isLocalOnly) return;

  if (!getAuthConfig().enabled) {
    console.warn(
      `[spoon-server] ${config.host}에 열려 있지만 로그인 잠금이 꺼져 있습니다. 이 PC 밖에서 오는 요청은 비밀번호를 정할 때까지 모두 거절됩니다. (SPOON_PASSWORD 환경변수, 8자 이상)`
    );
  }
  if (getMasterKeyMode() === "file") {
    console.warn(
      "[spoon-server] API 키 암호화용 마스터 키가 data 폴더 안(.spoon.key)에 DB와 함께 있습니다. data 폴더나 볼륨이 통째로 유출되면 키도 풀 수 있으니, 서버/Docker에서는 SPOON_MASTER_KEY 환경변수(16자 이상 무작위 문자열)로 따로 보관하세요."
    );
  }
}

export function appRoutesInit() {
  getDb();
  ensureInitialSeed();
  startProactiveScheduler();
  // Messages deleted more than 30 days ago leave the trash for good.
  try {
    purgeExpiredTrash();
  } catch {
    // Not worth stopping the start for; the next look at a trash tries again.
  }
  void refreshPriceCatalog(false).catch(() => {});

  const app = createApp();
  // Keep the in-app server log across restarts and echo warnings/errors to this terminal window.
  enableServerLogOutput(path.join(config.dataDir, "logs"));
  warnAboutExposedSetup();
  serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
    console.log(`🥄 Spoon Launcher server listening on http://${config.host}:${info.port}`);
    // Re-open "같은 와이파이에서 접속" if it was left on (and the login lock is still on).
    initLanAccess({ fetch: app.fetch });
  });
}
