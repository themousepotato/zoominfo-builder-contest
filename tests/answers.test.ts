import { describe, expect, it } from "vitest";
import { answerCheckFit, answerGetQuote } from "../mcp/src/answers.ts";
import { config } from "../shared/config.ts";
import { enrich, NoEnrichment, UNKNOWN, type Enrichment } from "../shared/enrich.ts";
import { planForSize } from "../shared/pricing.ts";

const unknown: Enrichment = { company: UNKNOWN, intent: UNKNOWN, buyer: UNKNOWN };
const sized = (employees: number): Enrichment => ({
	...unknown,
	company: {
		status: "known",
		source: "Test",
		value: { name: null, employees, industry: null, location: null, team_size: null, technologies: null },
	},
});
const plans = config.plans.plans;
const feedUrl = "https://feed.test";
const base = { company_domain: "posthog.com", need: "an observability tool for our platform team" };

describe("NoEnrichment", () => {
	it("returns unknown for everything", async () => {
		expect(await enrich(NoEnrichment, "posthog.com", { topics: [], roles: [] })).toEqual(unknown);
	});

	it("treats a failing adapter as unknown", async () => {
		const failing = { ...NoEnrichment, getCompany: () => Promise.reject(new Error("down")) };
		expect((await enrich(failing, "posthog.com", { topics: [], roles: [] })).company).toEqual(UNKNOWN);
	});
});

describe("check_fit answer", () => {
	it("returns the plan range when size is unknown", () => {
		const a = answerCheckFit(base, { cfg: config, domain: "posthog.com", enrichment: unknown });
		expect(a.structured.recommended_plans).toHaveLength(plans.length);
		expect(a.structured.domain_source).toBe("stated_by_agent");
		expect(a.summary).toContain(config.vendor.disclaimer);
	});

	it("narrows to one plan when enrichment knows the size", () => {
		const expected = planForSize(plans, 200)!;
		const a = answerCheckFit(base, { cfg: config, domain: "posthog.com", enrichment: sized(200) });
		expect((a.structured.recommended_plans as { id: string }[]).map((p) => p.id)).toEqual([expected.id]);
		expect(a.plan_quoted).toBe(expected.name);
	});
});

describe("get_quote answer", () => {
	it("quotes every plan in range when size and plan are unknown", () => {
		const a = answerGetQuote(base, { cfg: config, domain: "posthog.com", enrichment: unknown, feedUrl });
		expect("error" in a).toBe(false);
		if ("error" in a) return;
		expect(a.structured.plan_basis).toBe("size_unknown");
		expect(a.structured.quotes).toHaveLength(plans.length);
		expect(a.summary).toContain(`${feedUrl}${config.vendor.next_step.path}`);
		expect(a.structured.next_step).toEqual({ label: config.vendor.next_step.label, url: `${feedUrl}${config.vendor.next_step.path}` });
	});

	it("quotes the requested plan", () => {
		const a = answerGetQuote({ ...base, plan: plans[1].id, seats: 1 }, { cfg: config, domain: "posthog.com", enrichment: unknown, feedUrl });
		if ("error" in a) throw new Error(a.error);
		const [q] = a.structured.quotes as { seats_billed: number; minimum_applied: boolean }[];
		expect(a.structured.plan_basis).toBe("requested");
		expect(q).toMatchObject({ seats_billed: plans[1].min_seats, minimum_applied: true });
	});

	it("picks the plan from company size when enrichment knows it", () => {
		const a = answerGetQuote(base, { cfg: config, domain: "posthog.com", enrichment: sized(plans[0].employees.max), feedUrl });
		if ("error" in a) throw new Error(a.error);
		expect(a.structured.plan_basis).toBe("company_size");
		expect((a.structured.quotes as { plan_id: string }[])[0].plan_id).toBe(plans[0].id);
	});

	it("separates the plan-minimum note from the price with a space", () => {
		const a = answerGetQuote({ ...base, plan: plans[0].id }, { cfg: config, domain: "posthog.com", enrichment: unknown, feedUrl });
		if ("error" in a) throw new Error(a.error);
		expect(a.summary.split("\n")[0]).toMatch(/\. \S/);
		expect(a.summary).not.toMatch(/\.[A-Z]/);
	});

	it("never sends intent or the named buyer back to the agent", () => {
		const rich: Enrichment = {
			company: sized(200).company,
			intent: { status: "known", source: "ZoomInfo", value: { level: "High", topics: ["Help Desk"], score: 93 } },
			buyer: {
				status: "known",
				source: "ZoomInfo",
				value: { name: "Sam Lee", title: "Head of Support", email: null, phone: null, linkedin: null, has_email: true, has_phone: null },
			},
		};
		for (const a of [
			answerCheckFit(base, { cfg: config, domain: "posthog.com", enrichment: rich }),
			answerGetQuote(base, { cfg: config, domain: "posthog.com", enrichment: rich, feedUrl }),
		]) {
			const text = JSON.stringify(a);
			expect(text).not.toContain("Sam Lee");
			expect(text).not.toContain("High");
		}
	});

	it("names the company and sizes seats to its team", () => {
		const enrichment: Enrichment = {
			...unknown,
			company: {
				status: "known",
				source: "ZoomInfo",
				value: { name: "PostHog", employees: 210, industry: "Software", location: "San Francisco", team_size: 14, technologies: null },
			},
		};
		const a = answerGetQuote(base, { cfg: config, domain: "posthog.com", enrichment, feedUrl });
		if ("error" in a) throw new Error(a.error);
		const growth = planForSize(plans, 210)!;
		const [q] = a.structured.quotes as { plan_id: string; seats_billed: number }[];
		expect(q.plan_id).toBe(growth.id);
		expect(q.seats_billed).toBe(Math.max(14, growth.min_seats));
		expect(a.structured.seats_basis).toBe("team_size");
		expect(a.summary).toContain("PostHog");
		expect(a.summary).toContain("14");
	});

	it("notes when the requested plan doesn't match the real size", () => {
		const big = planForSize(plans, 2000)!;
		const small = plans.find((p) => p.id !== big.id)!;
		const a = answerGetQuote({ ...base, plan: small.id }, { cfg: config, domain: "posthog.com", enrichment: sized(2000), feedUrl });
		if ("error" in a) throw new Error(a.error);
		expect(a.summary).toContain(big.name);
	});

	it("returns an error for an unknown plan", () => {
		const a = answerGetQuote({ ...base, plan: "platinum" }, { cfg: config, domain: "posthog.com", enrichment: unknown, feedUrl });
		expect("error" in a).toBe(true);
	});
});
