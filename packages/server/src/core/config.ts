import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../../..");

export const config = {
  host: process.env.SPOON_HOST ?? "127.0.0.1",
  port: Number(process.env.SPOON_PORT ?? 4910),
  dataDir: path.resolve(process.env.SPOON_DATA_DIR ?? path.join(repoRoot, "data")),
  clientDistDir: path.resolve(
    process.env.SPOON_CLIENT_DIST ?? path.join(repoRoot, "packages/client/dist")
  ),
  isDev: process.env.NODE_ENV !== "production",
  // Optional simple login via env (or configured in UI settings)
  envAdminUser: process.env.SPOON_USERNAME ?? "admin",
  envAdminPassword: process.env.SPOON_PASSWORD ?? "",
};
