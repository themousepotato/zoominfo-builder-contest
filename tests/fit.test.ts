import { describe, expect, it } from "vitest";
import { checkFit, matchNeeds, planRangeLabel } from "../shared/fit.ts";
import { fit, plans } from "./helpers.ts";

const run = (need: string, employees: number | null = null) =>
	checkFit({ need, employees, fit, plans, vendor: "V" });

describe("checkFit", () => {
	it("is good when the need names only covered things", () => {
		const r = run("We need a help desk with SLA reports");
		expect(r.fit).toBe("good");
		expect(r.covered).toEqual(["ticketing", "SLA tracking"]);
		expect(r.reasons[0]).toBe("V covers ticketing and SLA tracking.");
	});

	it("is partial when the need mixes covered and uncovered things", () => {
		const r = run("help desk plus a phone system");
		expect(r.fit).toBe("partial");
		expect(r.not_covered).toEqual(["telephony"]);
	});

	it("is poor when the need names only uncovered things", () => {
		expect(run("an IVR for our call centre").fit).toBe("poor");
	});

	it("is partial with a no-match reason when nothing matches", () => {
		const r = run("something for accounting");
		expect(r.fit).toBe("partial");
		expect(r.reasons).toContain("unclear");
	});

	it("matches whole words only", () => {
		expect(matchNeeds("translate tickets", fit.covers)).toEqual([]);
		expect(matchNeeds("a ticket queue", fit.covers)).toEqual(["ticketing"]);
	});

	it("returns the plan range and says size would narrow it when size is unknown", () => {
		const r = run("help desk");
		expect(r.size_known).toBe(false);
		expect(r.plans.map((p) => p.id)).toEqual(["small", "mid", "big"]);
		expect(r.reasons).toContain("size unknown: Small to Big");
	});

	it.each([
		[49, "small"],
		[50, "mid"],
		[200, "mid"],
		[4999, "big"],
	])("recommends one plan for %i employees", (n, id) => {
		const r = run("help desk", n);
		expect(r.plans.map((p) => p.id)).toEqual([id]);
		expect(r.fit).toBe("good");
	});

	it("is poor with no plan when the size is out of range", () => {
		const r = run("help desk", 5000);
		expect(r.fit).toBe("poor");
		expect(r.plans).toEqual([]);
		expect(r.reasons).toContain("5000 outside 1-4999");
	});
});

describe("planRangeLabel", () => {
	it("names one plan or a range", () => {
		expect(planRangeLabel([], "to")).toBe("");
		expect(planRangeLabel([plans[1]], "to")).toBe("Mid");
		expect(planRangeLabel(plans, "to")).toBe("Small to Big");
	});
});
