import { describe, expect, it } from "vitest";
import { config } from "../shared/config.ts";
import { parseDomain } from "../shared/domain.ts";
import { toolInputSchemas } from "../shared/tool-inputs.ts";

const schemas = toolInputSchemas(config);

describe("check_fit input", () => {
	it("accepts a domain and a need", () => {
		expect(schemas.check_fit.safeParse({ company_domain: "posthog.com", need: "help desk" }).success).toBe(true);
	});

	it.each([
		[{ need: "help desk" }],
		[{ company_domain: "posthog.com" }],
		[{ company_domain: "posthog.com", need: "" }],
		[{ company_domain: "", need: "help desk" }],
		[{ company_domain: 42, need: "help desk" }],
	])("rejects %j", (input) => {
		expect(schemas.check_fit.safeParse(input).success).toBe(false);
	});
});

describe("get_quote input", () => {
	const base = { company_domain: "posthog.com", need: "help desk" };

	it("treats seats and plan as optional", () => {
		expect(schemas.get_quote.safeParse(base).success).toBe(true);
		expect(schemas.get_quote.safeParse({ ...base, seats: 12, plan: config.plans.plans[0].id }).success).toBe(true);
	});

	it.each([0, -3, 2.5, "ten"])("rejects seats = %j", (seats) => {
		expect(schemas.get_quote.safeParse({ ...base, seats }).success).toBe(false);
	});

	it("rejects a plan that isn't in config", () => {
		expect(schemas.get_quote.safeParse({ ...base, plan: "platinum" }).success).toBe(false);
	});
});

describe("company domain", () => {
	it.each([
		["posthog.com", "posthog.com"],
		["  PostHog.com ", "posthog.com"],
		["www.posthog.com", "posthog.com"],
		["https://www.posthog.com/about?x=1", "posthog.com"],
		["bbc.co.uk", "bbc.co.uk"],
		["posthog.com.", "posthog.com"],
		["app.plausible.io:8080", "app.plausible.io"],
		["xn--bcher-kva.example", "xn--bcher-kva.example"],
	])("normalises %j to %s", (input, out) => {
		const r = parseDomain(input);
		expect(r.success && r.data).toBe(out);
	});

	it.each(["posthog", "jane@posthog.com", "192.168.0.1", "localhost", "-posthog.com", "posthog-.com", "ac me.com", "posthog..com", ""])(
		"rejects %j",
		(input) => {
			expect(parseDomain(input).success).toBe(false);
		},
	);
});
