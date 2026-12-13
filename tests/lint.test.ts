// Fails if UI code hardcodes what belongs in config/tokens.css or config/*.yaml.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { config } from "../shared/config.ts";

const root = join(import.meta.dirname, "..");
const SKIP = new Set(["node_modules", "dist", ".astro", ".wrangler", "generated"]);

function files(dir: string, test: (name: string) => boolean): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		if (SKIP.has(e.name)) return [];
		const path = join(dir, e.name);
		return e.isDirectory() ? files(path, test) : test(e.name) ? [path] : [];
	});
}

const uiFiles = files(join(root, "web"), (n) => /\.(tsx|astro)$/.test(n) || n.endsWith(".module.css"));
const codeFiles = ["web", "mcp", "shared"].flatMap((d) => files(join(root, d), (n) => /\.(ts|tsx|astro|mjs)$/.test(n)));

const FONT_NAMES = [
	"Raleway",
	"Arial",
	"Helvetica",
	"Inter",
	"Roboto",
	"Georgia",
	"Times",
	"Verdana",
	"system-ui",
	"sans-serif",
	"serif",
	"monospace",
];

/** Lines of `file` that match `pattern`, as "path:line: text". */
function offending(file: string, pattern: RegExp): string[] {
	return readFileSync(file, "utf8")
		.split("\n")
		.flatMap((line, i) => (pattern.test(line) ? [`${relative(root, file)}:${i + 1}: ${line.trim()}`] : []));
}

describe("no hardcoded styles in UI files", () => {
	it("finds the UI files", () => {
		expect(uiFiles.length).toBeGreaterThanOrEqual(3);
	});

	it("has no hex colours", () => {
		expect(uiFiles.flatMap((f) => offending(f, /#[0-9a-fA-F]{3,8}\b/))).toEqual([]);
	});

	it("has no px font sizes", () => {
		expect(uiFiles.flatMap((f) => offending(f, /font(-size)?\s*:[^;]*\d+(\.\d+)?px|fontSize\s*[:=][^,}]*\d+(px)?/))).toEqual([]);
	});

	it("has no font family names", () => {
		const names = new RegExp(`\\b(${FONT_NAMES.map((n) => n.replace("-", "\\-")).join("|")})\\b|font-family\\s*:(?!\\s*var\\()`, "i");
		expect(uiFiles.flatMap((f) => offending(f, names))).toEqual([]);
	});

	it("puts colours only in config/tokens.css", () => {
		const tokens = readFileSync(join(root, "config", "tokens.css"), "utf8");
		expect(tokens).toMatch(/--color-text:\s*#111111/i);
		expect(tokens).toMatch(/--color-secondary:\s*#8A8A85/i);
		expect(tokens).toMatch(/--color-accent:\s*#0F6E64/i);
	});
});

describe("no vendor details in code", () => {
	it("doesn't name the vendor outside config", () => {
		const vendor = new RegExp(`\\b${config.vendor.name}\\b`, "i");
		expect(codeFiles.flatMap((f) => offending(f, vendor))).toEqual([]);
	});

	it("doesn't name plans outside config", () => {
		const names = new RegExp(`["'\`](${config.plans.plans.map((p) => p.name).join("|")})["'\`]`);
		expect(codeFiles.flatMap((f) => offending(f, names))).toEqual([]);
	});
});
