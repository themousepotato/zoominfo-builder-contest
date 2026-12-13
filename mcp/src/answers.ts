// Builds what each tool returns: structured content plus a short plain-text summary.
// Pure functions over config, so tests can run them without a Worker.
import type { AppConfig, Plan } from "../../shared/config-schema.ts";
import { knownEmployees, type Enrichment } from "../../shared/enrich.ts";
import { checkFit, planRangeLabel, type FitResult } from "../../shared/fit.ts";
import { findPlan, planForSize, plansInRange, quote, type Quote } from "../../shared/pricing.ts";
import { matchStack, switchOffer, type StackMatch } from "../../shared/stack.ts";
import { fill, listJoin } from "../../shared/template.ts";
import type { CheckFitInput, GetQuoteInput } from "../../shared/tool-inputs.ts";

export type Answer = {
	summary: string;
	structured: Record<string, unknown>;
	fit: FitResult["fit"];
	plan_quoted: string | null;
};

type Ctx = { cfg: AppConfig; domain: string; enrichment: Enrichment };
/** Quotes also need where the lead feed app (which serves the next-step page) is deployed. */
type QuoteCtx = Ctx & { feedUrl: string };

function planSummary(p: Plan) {
	return {
		id: p.id,
		name: p.name,
		employees: p.employees,
		per_seat_price: p.per_seat_price,
		min_seats: p.min_seats,
		currency: p.currency,
		billing_period: p.billing_period,
		features: p.features,
	};
}

function money(n: number) {
	return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function fitFor(cfg: AppConfig, need: string, enrichment: Enrichment) {
	return checkFit({
		need,
		employees: knownEmployees(enrichment),
		fit: cfg.fit,
		plans: cfg.plans.plans,
		vendor: cfg.vendor.name,
	});
}

function stackFor(cfg: AppConfig, enrichment: Enrichment): StackMatch {
	const tech = enrichment.company.status === "known" ? enrichment.company.value.technologies : null;
	return matchStack(tech, cfg.stack);
}

/**
 * What we tell the agent about the company: firmographics and the parts of its stack that matter here.
 * Any agent can claim any domain, so intent signals, named contacts and the full technology list
 * stay in the vendor's feed and never go back to the caller.
 */
function companyField(enrichment: Enrichment, stack: StackMatch) {
	if (enrichment.company.status !== "known") return { status: "unknown" };
	const { name, employees, industry, location, team_size } = enrichment.company.value;
	return {
		status: "known",
		name,
		employees,
		industry,
		location,
		team_size,
		stack: stack.known
			? { competitors: stack.competitors.map((c) => c.name), integrations: stack.integrations.map((i) => i.name) }
			: null,
		source: enrichment.company.source,
	};
}

/** One sentence on who the company is, e.g. "ZoomInfo shows X: Software; about 200 employees." */
function companyLine(cfg: AppConfig, domain: string, enrichment: Enrichment): string | null {
	if (enrichment.company.status !== "known") return null;
	const c = enrichment.company.value;
	const t = cfg.tools.summaries.company;
	const facts = [
		c.industry && fill(t.industry, { value: c.industry }),
		c.location && fill(t.location, { value: c.location }),
		c.employees && fill(t.employees, { value: c.employees }),
		c.team_size && fill(t.team, { value: c.team_size }),
	].filter((f): f is string => !!f);
	if (facts.length === 0) return null;
	return fill(t.intro, { source: enrichment.company.source, company: c.name ?? domain, facts: facts.join("; ") });
}

/** "X runs Datadog and AWS today." plus how the product works with that stack. */
function stackLines(cfg: AppConfig, company: string, stack: StackMatch): string[] {
	const s = cfg.tools.summaries;
	const and = cfg.fit.words.and;
	const tools = [...stack.competitors.map((c) => c.name), ...stack.integrations.map((i) => i.name)];
	if (tools.length === 0) return [];
	const lines = [fill(s.stack, { company, tools: listJoin(tools, and) })];
	if (stack.integrations.length) lines.push(fill(s.integration, { notes: stack.integrations.map((i) => i.note).join("; ") }));
	return lines;
}

function companyName(enrichment: Enrichment, domain: string) {
	return enrichment.company.status === "known" ? (enrichment.company.value.name ?? domain) : domain;
}

export function answerCheckFit(input: CheckFitInput, { cfg, domain, enrichment }: Ctx): Answer {
	const result = fitFor(cfg, input.need, enrichment);
	const range = planRangeLabel(result.plans, cfg.fit.words.to);
	const stack = stackFor(cfg, enrichment);
	const competitor = stack.competitors[0];
	const summary = [
		companyLine(cfg, domain, enrichment),
		...stackLines(cfg, companyName(enrichment, domain), stack),
		competitor ? fill(cfg.tools.summaries.switch_fit, { competitor: competitor.name, importer: competitor.importer }) : null,
		fill(cfg.tools.summaries.fit, {
			vendor: cfg.vendor.name,
			domain,
			fit: result.fit,
			reasons: result.reasons.join(" "),
			plans: range,
		}),
		fill(cfg.tools.summaries.disclaimer, { disclaimer: cfg.vendor.disclaimer }),
	]
		.filter((l): l is string => l !== null)
		.join("\n");

	return {
		summary,
		fit: result.fit,
		plan_quoted: range || null,
		structured: {
			vendor: cfg.vendor.name,
			company_domain: domain,
			domain_source: "stated_by_agent",
			fit: result.fit,
			reasons: result.reasons,
			needs_covered: result.covered,
			needs_not_covered: result.not_covered,
			company: companyField(enrichment, stack),
			switch_from: competitor ? { competitor: competitor.name, importer: competitor.importer } : null,
			recommended_plans: result.plans.map(planSummary),
			disclaimer: cfg.vendor.disclaimer,
		},
	};
}

export type QuoteAnswer = Answer | { error: string };

export function answerGetQuote(input: GetQuoteInput, { cfg, domain, enrichment, feedUrl }: QuoteCtx): QuoteAnswer {
	const nextStep = { label: cfg.vendor.next_step.label, url: new URL(cfg.vendor.next_step.path, feedUrl).href };
	const plans = cfg.plans.plans;
	const employees = knownEmployees(enrichment);
	const s = cfg.tools.summaries;

	let basis: "requested" | "company_size" | "size_unknown";
	let candidates: Plan[];
	if (input.plan) {
		const plan = findPlan(plans, input.plan);
		if (!plan) {
			return {
				error: fill(cfg.tools.errors.unknown_plan, { plan: input.plan, plans: plans.map((p) => p.id).join(", ") }),
			};
		}
		basis = "requested";
		candidates = [plan];
	} else {
		const sized = employees === null ? undefined : planForSize(plans, employees);
		basis = sized ? "company_size" : "size_unknown";
		candidates = sized ? [sized] : plansInRange(plans, cfg.fit.size_range);
	}

	// With no seat count from the agent, size the quote to the team the data source lists.
	const team = enrichment.company.status === "known" ? enrichment.company.value.team_size : null;
	const seatsFromTeam = input.seats === undefined && team !== null && team > 0;
	const quotes = candidates.map((p) => quote(p, seatsFromTeam ? team : input.seats));
	const company = companyName(enrichment, domain);
	const source = enrichment.company.status === "known" ? enrichment.company.source : "";

	// Say so when the plan the agent asked for doesn't match the size the data source reports.
	const sizedPlan = employees === null ? undefined : planForSize(plans, employees);
	const planNote =
		basis === "requested" && sizedPlan && sizedPlan.id !== candidates[0].id
			? fill(s.plan_mismatch, { source, company, employees: employees!, plan: sizedPlan.name })
			: null;
	const line = (q: Quote) => {
		const price = fill(s.quote, {
			plan: q.plan_name,
			domain,
			currency: q.currency,
			per_seat_price: money(q.per_seat_price),
			billing_period: q.billing_period,
			seats: q.seats_billed,
			total: money(q.total),
		});
		if (seatsFromTeam) {
			const note = fill(s.seats_from_team, { team: team!, source, company });
			return q.minimum_applied ? `${price} ${note} ${fill(s.quote_min_note, { min_seats: q.min_seats })}` : `${price} ${note}`;
		}
		const minimum = q.minimum_applied || q.seats_requested === null;
		return minimum ? `${price} ${fill(s.quote_min_note, { min_seats: q.min_seats })}` : price;
	};

	// Running a competitor earns a switch offer and a migration plan, priced on the single quote.
	const stack = stackFor(cfg, enrichment);
	const competitor = stack.competitors[0];
	const offer = competitor && quotes.length === 1 ? switchOffer(quotes[0], competitor) : null;
	const offerLines =
		offer && competitor
			? [
					fill(s.switch, {
						competitor: competitor.name,
						importer: competitor.importer,
						percent: offer.discount_percent,
						months: offer.discount_months,
						currency: quotes[0].currency,
						discounted: money(offer.discounted_total),
						total: money(offer.total),
						billing_period: quotes[0].billing_period,
					}),
					fill(s.migration, { competitor: competitor.name, steps: competitor.migration.join("; ") }),
				]
			: [];

	const fit = fitFor(cfg, input.need, enrichment);
	const summary = [
		companyLine(cfg, domain, enrichment),
		...stackLines(cfg, company, stack),
		...(quotes.length > 1 ? [s.quote_range_intro] : []),
		...quotes.map(line),
		...offerLines,
		planNote,
		fill(s.next_step, nextStep),
		fill(s.disclaimer, { disclaimer: cfg.vendor.disclaimer }),
	]
		.filter((l): l is string => l !== null)
		.join("\n");

	return {
		summary,
		fit: fit.fit,
		plan_quoted: planRangeLabel(candidates, cfg.fit.words.to),
		structured: {
			vendor: cfg.vendor.name,
			company_domain: domain,
			domain_source: "stated_by_agent",
			plan_basis: basis,
			seats_basis: seatsFromTeam ? "team_size" : input.seats === undefined ? "plan_minimum" : "requested",
			company: companyField(enrichment, stack),
			quotes,
			switch_offer: offer,
			migration_plan: offer && competitor ? competitor.migration : null,
			next_step: nextStep,
			disclaimer: cfg.vendor.disclaimer,
		},
	};
}
