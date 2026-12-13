import type { Plan } from "./config-schema.ts";

export type Quote = {
	plan_id: string;
	plan_name: string;
	per_seat_price: number;
	currency: string;
	billing_period: Plan["billing_period"];
	seats_requested: number | null;
	seats_billed: number;
	min_seats: number;
	minimum_applied: boolean;
	total: number;
};

/** The plan whose employee range contains the size, inclusive at both ends. */
export function planForSize(plans: Plan[], employees: number): Plan | undefined {
	return plans.find((p) => employees >= p.employees.min && employees <= p.employees.max);
}

/** Plans that overlap the employee range the vendor serves, smallest first. */
export function plansInRange(plans: Plan[], range: { min: number; max: number }): Plan[] {
	return plans
		.filter((p) => p.employees.max >= range.min && p.employees.min <= range.max)
		.sort((a, b) => a.employees.min - b.employees.min);
}

export function findPlan(plans: Plan[], id: string): Plan | undefined {
	const key = id.trim().toLowerCase();
	return plans.find((p) => p.id === key || p.name.toLowerCase() === key);
}

/** Price for a plan. Missing seats quote the plan minimum; fewer seats than the minimum bill the minimum. */
export function quote(plan: Plan, seats?: number | null): Quote {
	const requested = seats ?? null;
	const billed = Math.max(requested ?? plan.min_seats, plan.min_seats);
	return {
		plan_id: plan.id,
		plan_name: plan.name,
		per_seat_price: plan.per_seat_price,
		currency: plan.currency,
		billing_period: plan.billing_period,
		seats_requested: requested,
		seats_billed: billed,
		min_seats: plan.min_seats,
		minimum_applied: requested !== null && requested < plan.min_seats,
		// Work in cents so 0.1-style prices don't drift.
		total: (Math.round(plan.per_seat_price * 100) * billed) / 100,
	};
}
