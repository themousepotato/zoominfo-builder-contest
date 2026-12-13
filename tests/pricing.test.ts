import { describe, expect, it } from "vitest";
import { findPlan, planForSize, plansInRange, quote } from "../shared/pricing.ts";
import { plans } from "./helpers.ts";

describe("planForSize", () => {
	it.each([
		[1, "small"],
		[49, "small"],
		[50, "mid"],
		[499, "mid"],
		[500, "big"],
		[4999, "big"],
	])("%i employees -> %s (boundaries are inclusive)", (n, id) => {
		expect(planForSize(plans, n)?.id).toBe(id);
	});

	it.each([0, 5000, 100000])("%i employees has no plan", (n) => {
		expect(planForSize(plans, n)).toBeUndefined();
	});
});

describe("plansInRange", () => {
	it("returns every overlapping plan, smallest first", () => {
		expect(plansInRange([...plans].reverse(), { min: 1, max: 4999 }).map((p) => p.id)).toEqual(["small", "mid", "big"]);
		expect(plansInRange(plans, { min: 40, max: 60 }).map((p) => p.id)).toEqual(["small", "mid"]);
		expect(plansInRange(plans, { min: 6000, max: 9000 })).toEqual([]);
	});
});

describe("findPlan", () => {
	it("matches by id or name, ignoring case", () => {
		expect(findPlan(plans, "MID")?.id).toBe("mid");
		expect(findPlan(plans, "Big")?.id).toBe("big");
		expect(findPlan(plans, "huge")).toBeUndefined();
	});
});

describe("quote", () => {
	const mid = plans[1];

	it("quotes the plan minimum when seats are missing", () => {
		const q = quote(mid);
		expect(q.seats_requested).toBeNull();
		expect(q.seats_billed).toBe(10);
		expect(q.minimum_applied).toBe(false);
		expect(q.total).toBe(205);
	});

	it("bills the minimum when fewer seats are asked for", () => {
		const q = quote(mid, 4);
		expect(q.seats_requested).toBe(4);
		expect(q.seats_billed).toBe(10);
		expect(q.minimum_applied).toBe(true);
		expect(q.total).toBe(205);
	});

	it("bills exactly the minimum without flagging it", () => {
		const q = quote(mid, 10);
		expect(q.seats_billed).toBe(10);
		expect(q.minimum_applied).toBe(false);
	});

	it("bills the seats asked for above the minimum", () => {
		const q = quote(mid, 37);
		expect(q.seats_billed).toBe(37);
		expect(q.total).toBe(758.5);
	});

	it("carries currency and billing period from the plan", () => {
		const q = quote(plans[2], 60);
		expect(q).toMatchObject({ currency: "USD", billing_period: "year", total: 1800, plan_name: "Big" });
	});
});
