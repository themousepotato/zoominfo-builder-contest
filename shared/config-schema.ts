import { z } from "zod";

const text = z.string().trim().min(1);
const keywordGroup = z.object({ label: text, keywords: z.array(text).min(1) });
const range = z
	.object({ min: z.number().int().nonnegative(), max: z.number().int().positive() })
	.refine((r) => r.min <= r.max, "min must not exceed max");

export const VendorSchema = z.object({
	name: text,
	category: text,
	description: text,
	disclaimer: text,
	next_step: z.object({ label: text, path: z.string().regex(/^\/[a-z0-9/_-]*$/) }),
});

export const PlanSchema = z.object({
	id: z.string().regex(/^[a-z][a-z0-9_-]*$/),
	name: text,
	employees: range,
	per_seat_price: z.number().positive(),
	min_seats: z.number().int().positive(),
	currency: z.string().regex(/^[A-Z]{3}$/),
	billing_period: z.enum(["month", "year"]),
	features: z.array(text).min(1),
});

export const PlansSchema = z
	.object({ plans: z.array(PlanSchema).min(1) })
	.superRefine(({ plans }, ctx) => {
		const sorted = [...plans].sort((a, b) => a.employees.min - b.employees.min);
		for (let i = 1; i < sorted.length; i++) {
			if (sorted[i].employees.min <= sorted[i - 1].employees.max) {
				ctx.addIssue({ code: "custom", message: `plan ${sorted[i].id} overlaps ${sorted[i - 1].id}` });
			}
		}
		if (new Set(plans.map((p) => p.id)).size !== plans.length) {
			ctx.addIssue({ code: "custom", message: "plan ids must be unique" });
		}
	});

export const FitSchema = z.object({
	size_range: range,
	covers: z.array(keywordGroup).min(1),
	not_covered: z.array(keywordGroup),
	reasons: z.object({
		covered: text,
		not_covered: text,
		no_match: text,
		size_in_range: text,
		size_out_of_range: text,
		size_unknown: text,
	}),
	words: z.object({ and: text, to: text }),
	enrichment: z.object({
		source_label: text,
		intent_topics: z.array(text),
		buyer_roles: z.array(text),
		buyer_levels: z.array(text),
		buyer_exclude: z.array(text),
		team_titles: z.array(text).min(1),
		intent_levels: z.object({
			high: z.object({ min_score: z.number().int().min(60).max(100), label: text }),
			medium: z.object({ min_score: z.number().int().min(60).max(100), label: text }),
			low: z.object({ label: text }),
		}),
		cache_days: z.number().int().min(0).max(365),
	}),
});

const toolText = z.object({ name: z.string().regex(/^[a-z_]+$/), title: text, description: text });

export const ToolsSchema = z.object({
	server: z.object({ name: text, version: text }),
	consent: text,
	tools: z.object({ check_fit: toolText, get_quote: toolText }),
	fields: z.object({ company_domain: text, need: text, seats: text, plan: text }),
	summaries: z.object({
		fit: text,
		quote: text,
		quote_min_note: text,
		quote_range_intro: text,
		next_step: text,
		seats_from_team: text,
		plan_mismatch: text,
		company: z.object({ intro: text, industry: text, location: text, employees: text, team: text }),
		stack: text,
		integration: text,
		switch_fit: text,
		switch: text,
		migration: text,
		disclaimer: text,
	}),
	errors: z.object({ rate_limited: text, invalid_input: text, unknown_plan: text }),
});

const limit = z.object({ limit: z.number().int().positive(), window_seconds: z.number().int().positive() });

export const FeedSchema = z.object({
	poll_interval_ms: z.number().int().min(1000),
	page_size: z.number().int().min(1).max(500),
	need_max_chars: z.number().int().min(10),
	calls_per_lead: z.number().int().min(1).max(100),
	period: z.object({ days: z.number().int().positive(), label: text }),
	rate_limits: z.object({ per_domain: limit, per_client: limit }),
	mask_buyer_names: z.boolean(),
});

export const CopySchema = z.object({
	page_title: text,
	top_line: text,
	headline: text,
	headline_one: text,
	ellipsis: text,
	loading: text,
	empty: text,
	error: text,
	select_prompt: text,
	columns: z.object({
		time: text,
		domain: text,
		need: text,
		tool: text,
		plan: text,
		fit: text,
		assistant: text,
		size: text,
		intent: text,
		buyer: text,
		opportunity: text,
	}),
	tools: z.object({ check_fit: text, get_quote: text }),
	fit: z.object({ good: text, partial: text, poor: text }),
	detail: z.object({ asked: text, answered: text, evidence: text, calls: text, call_one: text }),
	evidence: z.object({
		domain: text,
		need: text,
		seats: text,
		plan_asked: text,
		assistant: text,
		fit: text,
		plan: text,
		company: text,
		size: text,
		team: text,
		stack: text,
		opportunity: text,
		offer: text,
		industry: text,
		location: text,
		intent: text,
		buyer: text,
		buyer_reach: text,
	}),
	yes_no: z.object({ yes: text, no: text }),
	sources: z.object({ agent: text, client: text, plan_rules: text, stack_rules: text, fit_rules: text, enrichment: text }),
	trial: z.object({
		columns: z.object({ plan: text, employees: text, price: text, minimum: text, features: text }),
		employees: text,
		price: text,
		minimum: text,
		note: text,
	}),
	values: z.object({ seats_suffix: text, intent: text, buyer: text, size: text, offer: text }),
});

const toolMatch = z.object({ name: text, match: z.array(text).min(1) });

export const StackSchema = z.object({
	competitors: z.array(
		toolMatch.extend({
			importer: text,
			discount_percent: z.number().min(0).max(90),
			discount_months: z.number().int().min(1).max(36),
			migration: z.array(text).min(1),
		}),
	),
	integrations: z.array(toolMatch.extend({ note: text })),
	opportunity: z.object({ displacement: text, greenfield: text }),
});

export const AppConfigSchema = z.object({
	vendor: VendorSchema,
	plans: PlansSchema,
	fit: FitSchema,
	tools: ToolsSchema,
	feed: FeedSchema,
	copy: CopySchema,
	stack: StackSchema,
});

export type AppConfig = z.infer<typeof AppConfigSchema>;
export type Plan = z.infer<typeof PlanSchema>;
export type FitConfig = z.infer<typeof FitSchema>;
export type StackConfig = z.infer<typeof StackSchema>;

/** File name (without .yaml) for each top-level config key. */
export const CONFIG_FILES = ["vendor", "plans", "fit", "tools", "feed", "copy", "stack"] as const;
