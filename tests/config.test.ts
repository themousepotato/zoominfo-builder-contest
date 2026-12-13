import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { AppConfigSchema, PlansSchema } from "../shared/config-schema.ts";
import { config } from "../shared/config.ts";

describe("config", () => {
	it("the generated config matches /config", () => {
		const root = join(import.meta.dirname, "..");
		const vendor = parse(readFileSync(join(root, "config", "vendor.yaml"), "utf8"));
		expect(config.vendor).toEqual(AppConfigSchema.shape.vendor.parse(vendor));
	});

	it("rejects overlapping plan ranges", () => {
		const [a] = config.plans.plans;
		const overlap = { ...a, id: "other", employees: { min: a.employees.max, max: a.employees.max + 10 } };
		expect(PlansSchema.safeParse({ plans: [a, overlap] }).success).toBe(false);
	});

	it("rejects a plan with no price", () => {
		const [a] = config.plans.plans;
		expect(PlansSchema.safeParse({ plans: [{ ...a, per_seat_price: undefined }] }).success).toBe(false);
	});

	it("both tool descriptions can carry the consent sentence", () => {
		expect(config.tools.consent).toMatch(/domain/i);
	});
});
