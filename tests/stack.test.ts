import { describe, expect, it } from "vitest";
import { answerCheckFit, answerGetQuote } from "../mcp/src/answers.ts";
import { config } from "../shared/config.ts";
import { UNKNOWN, type Enrichment } from "../shared/enrich.ts";
import { quote } from "../shared/pricing.ts";
import { matchStack, opportunityLabel, switchOffer } from "../shared/stack.ts";
import { plans } from "./helpers.ts";

const cfg = config.stack;
const datadog = cfg.competitors.find((c) => c.name === "Datadog")!;

describe("matchStack", () => {
	it("finds competitors and integrations as whole words, ignoring case", () => {
		const m = matchStack(["Datadog", "Amazon Web Services (AWS)", "Sentry"], cfg);
		expect(m.known).toBe(true);
		expect(m.competitors.map((c) => c.name)).toEqual(["Datadog"]);
		expect(m.integrations.map((i) => i.name)).toEqual(["AWS"]);
	});

	it("doesn't match a name inside another word", () => {
		expect(matchStack(["Splunkish Tool", "LAWSON ERP"], cfg)).toMatchObject({ competitors: [], integrations: [] });
	});

	it("is unknown when the stack is unknown", () => {
		expect(matchStack(null, cfg)).toEqual({ known: false, competitors: [], integrations: [] });
	});
});

describe("opportunityLabel", () => {
	it("calls out a displacement, a greenfield account, or nothing", () => {
		expect(opportunityLabel(matchStack(["Datadog", "New Relic"], cfg), cfg, "and")).toContain("Datadog and New Relic");
		expect(opportunityLabel(matchStack(["Slack"], cfg), cfg, "and")).toBe(cfg.opportunity.greenfield);
		expect(opportunityLabel(matchStack(null, cfg), cfg, "and")).toBeNull();
	});
});

describe("switchOffer", () => {
	it("takes the competitor's discount off the quote total, in cents", () => {
		const q = quote(plans[1], 15); // 15 × 20.5 = 307.5
		expect(switchOffer(q, { ...datadog, discount_percent: 20 })).toMatchObject({
			competitor: "Datadog",
			total: 307.5,
			discounted_total: 246,
		});
	});
});

describe("stack-aware answers", () => {
	const onDatadog: Enrichment = {
		company: {
			status: "known",
			source: "ZoomInfo",
			value: { name: "Vanta", employees: 1000, industry: "Software", location: null, team_size: 12, technologies: ["Datadog", "AWS Fargate"] },
		},
		intent: UNKNOWN,
		buyer: UNKNOWN,
	};
	const base = { company_domain: "vanta.com", need: "an observability tool" };

	it("check_fit names the tool they run and the importer", () => {
		const a = answerCheckFit(base, { cfg: config, domain: "vanta.com", enrichment: onDatadog });
		expect(a.summary).toContain("Datadog");
		expect(a.summary).toContain(datadog.importer);
		expect(a.structured.switch_from).toEqual({ competitor: "Datadog", importer: datadog.importer });
	});

	it("get_quote adds the switch offer and the migration plan", () => {
		const a = answerGetQuote(base, { cfg: config, domain: "vanta.com", enrichment: onDatadog, feedUrl: "https://feed.test" });
		if ("error" in a) throw new Error(a.error);
		const offer = a.structured.switch_offer as { discounted_total: number; total: number };
		expect(offer.discounted_total).toBeLessThan(offer.total);
		expect(a.structured.migration_plan).toEqual(datadog.migration);
		expect(a.summary).toContain(`${datadog.discount_percent}%`);
	});

	it("shares only the matched stack with the agent, not the full technology list", () => {
		const rich = { ...onDatadog, company: { ...onDatadog.company, value: { ...(onDatadog.company as any).value, technologies: ["Datadog", "Workday", "Greenhouse"] } } } as Enrichment;
		const a = answerCheckFit(base, { cfg: config, domain: "vanta.com", enrichment: rich });
		expect(JSON.stringify(a)).not.toContain("Workday");
	});

	it("makes no offer when the stack is unknown", () => {
		const a = answerGetQuote(base, { cfg: config, domain: "vanta.com", enrichment: { company: UNKNOWN, intent: UNKNOWN, buyer: UNKNOWN }, feedUrl: "https://feed.test" });
		if ("error" in a) throw new Error(a.error);
		expect(a.structured.switch_offer).toBeNull();
	});
});
