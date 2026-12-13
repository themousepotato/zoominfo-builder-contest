// Config generated from /config by scripts/build-config.ts, re-validated on import.
import raw from "./generated/config.json" with { type: "json" };
import { AppConfigSchema, type AppConfig } from "./config-schema.ts";

export const config: AppConfig = AppConfigSchema.parse(raw);
export type { AppConfig, Plan, FitConfig } from "./config-schema.ts";
