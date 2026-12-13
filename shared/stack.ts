// Matches a company's tech stack (from enrichment) against the vendor's stack rules in config/stack.yaml.
import type { StackConfig } from "./config-schema.ts";
import type { Quote } from "./pricing.ts";
import { fill, listJoin } from "./template.ts";

export type Competitor = StackConfig["competitors"][number];
export type Integration = StackConfig["integrations"][number];
export type StackMatch = { known: boolean; competitors: Competitor[]; integrations: Integration[] };

function escape(s: string) {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when any technology name contains the term as a whole word, ignoring case. */
function runs(technologies: string[], terms: string[]) {
	return terms.some((term) => {
		const re = new RegExp(`(^|[^a-z0-9])${escape(term.toLowerCase())}([^a-z0-9]|$)`);
		return technologies.some((t) => re.test(t.toLowerCase()));
	});
}

/** Which competitors and integrations the company runs. `technologies` is null when the stack is unknown. */
export function matchStack(technologies: string[] | null, cfg: StackConfig): StackMatch {
	if (technologies === null) return { known: false, competitors: [], integrations: [] };
	return {
		known: true,
		competitors: cfg.competitors.filter((c) => runs(technologies, c.match)),
		integrations: cfg.integrations.filter((i) => runs(technologies, i.match)),
	};
}

/** The vendor-facing label: a displacement, a greenfield account, or nothing when the stack is unknown. */
export function opportunityLabel(match: StackMatch, cfg: StackConfig, and: string): string | null {
	if (!match.known) return null;
	if (match.competitors.length) {
		return fill(cfg.opportunity.displacement, { competitors: listJoin(match.competitors.map((c) => c.name), and) });
	}
	return cfg.opportunity.greenfield;
}

export type SwitchOffer = {
	competitor: string;
	discount_percent: number;
	discount_months: number;
	total: number;
	discounted_total: number;
};

/** The quote's total with the competitor's switch discount. Worked in cents. */
export function switchOffer(q: Quote, c: Competitor): SwitchOffer {
	const cents = Math.round(q.total * 100);
	return {
		competitor: c.name,
		discount_percent: c.discount_percent,
		discount_months: c.discount_months,
		total: q.total,
		discounted_total: Math.round(cents * (1 - c.discount_percent / 100)) / 100,
	};
}
