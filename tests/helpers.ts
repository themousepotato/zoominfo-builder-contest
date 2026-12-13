import type { FitConfig, Plan } from "../shared/config-schema.ts";

// Fixtures independent of /config, so the logic tests don't break when the demo config changes.
export const plans: Plan[] = [
	{
		id: "small",
		name: "Small",
		employees: { min: 1, max: 49 },
		per_seat_price: 10,
		min_seats: 3,
		currency: "USD",
		billing_period: "month",
		features: ["a"],
	},
	{
		id: "mid",
		name: "Mid",
		employees: { min: 50, max: 499 },
		per_seat_price: 20.5,
		min_seats: 10,
		currency: "USD",
		billing_period: "month",
		features: ["b"],
	},
	{
		id: "big",
		name: "Big",
		employees: { min: 500, max: 4999 },
		per_seat_price: 30,
		min_seats: 50,
		currency: "USD",
		billing_period: "year",
		features: ["c"],
	},
];

export const fit: FitConfig = {
	size_range: { min: 1, max: 4999 },
	covers: [
		{ label: "ticketing", keywords: ["help desk", "ticket"] },
		{ label: "SLA tracking", keywords: ["sla"] },
	],
	not_covered: [{ label: "telephony", keywords: ["phone system", "ivr"] }],
	reasons: {
		covered: "{vendor} covers {covered}.",
		not_covered: "{vendor} does not cover {not_covered}.",
		no_match: "unclear",
		size_in_range: "{size} in {min}-{max}",
		size_out_of_range: "{size} outside {min}-{max}",
		size_unknown: "size unknown: {plans}",
	},
	words: { and: "and", to: "to" },
	enrichment: {
		source_label: "ZoomInfo",
		intent_topics: ["Help Desk"],
		buyer_roles: ["Head of Support", "VP Customer Experience"],
		buyer_levels: ["VP Level Exec", "Director"],
		buyer_exclude: ["Assistant"],
		team_titles: ["SRE", "DevOps"],
		intent_levels: { high: { min_score: 90, label: "High" }, medium: { min_score: 75, label: "Medium" }, low: { label: "Low" } },
		cache_days: 30,
	},
};

/** A KVNamespace backed by a Map, enough for get/put/delete. */
export function memoryKv() {
	const store = new Map<string, string>();
	const kv = {
		get: async (k: string) => store.get(k) ?? null,
		put: async (k: string, v: string) => void store.set(k, v),
		delete: async (k: string) => void store.delete(k),
	} as unknown as KVNamespace;
	return { store, kv };
}
