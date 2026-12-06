import { appSettingsSchema, type AppSettings } from "@spoon/shared";
import { getDb, nowIso } from "./db.js";

export function getAppSettings(): AppSettings {
  const db = getDb();
  const row = db
    .prepare("SELECT value FROM settings WHERE key = 'app_settings'")
    .get() as { value: string } | undefined;
  if (!row) return appSettingsSchema.parse({});
  try {
    const raw = JSON.parse(row.value) as Record<string, unknown>;
    // Settings saved before "단계" existed: someone who had opened the regex tab is at stage 3.
    if (raw && typeof raw === "object" && raw.featureStage === undefined && raw.unlockRegex === true) raw.featureStage = 3;
    return appSettingsSchema.parse(raw);
  } catch {
    return appSettingsSchema.parse({});
  }
}

export function patchAppSettings(patch: Partial<AppSettings>): AppSettings {
  const current = getAppSettings();
  const merged = appSettingsSchema.parse({ ...current, ...patch });
  getDb()
    .prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES ('app_settings', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
    )
    .run(JSON.stringify(merged), nowIso());
  return merged;
}
