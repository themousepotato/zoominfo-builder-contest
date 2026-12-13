// Reads /config/*.yaml, validates it with zod and writes shared/generated/config.json.
// Runs before tests, dev and deploy, so a bad config fails the build instead of a request.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { AppConfigSchema, CONFIG_FILES } from "../shared/config-schema.ts";

const root = join(import.meta.dirname, "..");
const raw = Object.fromEntries(
	CONFIG_FILES.map((name) => [name, parse(readFileSync(join(root, "config", `${name}.yaml`), "utf8"))]),
);

const result = AppConfigSchema.safeParse(raw);
if (!result.success) {
	console.error("Invalid config:");
	for (const issue of result.error.issues) console.error(`  ${issue.path.join(".")}: ${issue.message}`);
	process.exit(1);
}

mkdirSync(join(root, "shared", "generated"), { recursive: true });
writeFileSync(join(root, "shared", "generated", "config.json"), `${JSON.stringify(result.data, null, "\t")}\n`);
console.log("config ok");
