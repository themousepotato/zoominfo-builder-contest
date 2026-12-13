import type { FitConfig, Plan } from "./config-schema.ts";
import { plansInRange, planForSize } from "./pricing.ts";
import { fill, listJoin } from "./template.ts";

export const FIT_LEVELS = ["good", "partial", "poor"] as const;
export type FitLevel = (typeof FIT_LEVELS)[number];

export type FitResult = {
	fit: FitLevel;
	reasons: string[];
	covered: string[];
	not_covered: string[];
	/** One plan when the size is known, every plan in range when it isn't, none when out of range. */
	plans: Plan[];
	size_known: boolean;
};

function escape(s: string) {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Labels of the groups whose keywords appear in the need as whole words. */
export function matchNeeds(need: string, groups: FitConfig["covers"]): string[] {
	const text = need.toLowerCase();
	return groups
		.filter((g) =>
			g.keywords.some((k) => new RegExp(`(^|[^a-z0-9])${escape(k.toLowerCase())}([^a-z0-9]|$)`).test(text)),
		)
		.map((g) => g.label);
}

/** Names a set of plans: one plan's name, or "first to last". */
export function planRangeLabel(plans: Plan[], to: string): string {
	if (plans.length === 0) return "";
	if (plans.length === 1) return plans[0].name;
	return `${plans[0].name} ${to} ${plans[plans.length - 1].name}`;
}

export function checkFit(input: {
	need: string;
	employees: number | null;
	fit: FitConfig;
	plans: Plan[];
	vendor: string;
}): FitResult {
	const { need, employees, fit, plans, vendor } = input;
	const join = (xs: string[]) => listJoin(xs, fit.words.and);
	const vars = { vendor, min: fit.size_range.min, max: fit.size_range.max };

	const covered = matchNeeds(need, fit.covers);
	const notCovered = matchNeeds(need, fit.not_covered);
	const reasons: string[] = [];

	let level: FitLevel;
	if (covered.length && !notCovered.length) level = "good";
	else if (covered.length) level = "partial";
	else if (notCovered.length) level = "poor";
	else level = "partial";

	if (covered.length) reasons.push(fill(fit.reasons.covered, { ...vars, covered: join(covered) }));
	if (notCovered.length) reasons.push(fill(fit.reasons.not_covered, { ...vars, not_covered: join(notCovered) }));
	if (!covered.length && !notCovered.length) reasons.push(fill(fit.reasons.no_match, vars));

	let recommended: Plan[];
	if (employees === null) {
		recommended = plansInRange(plans, fit.size_range);
		reasons.push(fill(fit.reasons.size_unknown, { ...vars, plans: planRangeLabel(recommended, fit.words.to) }));
	} else if (employees < fit.size_range.min || employees > fit.size_range.max) {
		level = "poor";
		recommended = [];
		reasons.push(fill(fit.reasons.size_out_of_range, { ...vars, size: employees }));
	} else {
		const plan = planForSize(plans, employees);
		recommended = plan ? [plan] : [];
		reasons.push(fill(fit.reasons.size_in_range, { ...vars, size: employees }));
	}

	return { fit: level, reasons, covered, not_covered: notCovered, plans: recommended, size_known: employees !== null };
}
