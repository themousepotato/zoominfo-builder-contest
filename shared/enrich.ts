// Company enrichment behind one interface. Phase 1 ships NoEnrichment; Phase 2 swaps in ZoomInfo.
import { z } from "zod";

export const UNKNOWN = { status: "unknown" } as const;
export type Unknown = typeof UNKNOWN;
export type Known<T> = { status: "known"; value: T; source: string };
export type Maybe<T> = Known<T> | Unknown;

export const CompanySchema = z.object({
	name: z.string().nullable().default(null),
	employees: z.number().int().positive().nullable(),
	industry: z.string().nullable(),
	location: z.string().nullable(),
	/** People the data source lists in the roles that would use the product (sizes the seat count). */
	team_size: z.number().int().nonnegative().nullable().default(null),
	/** Product names the data source says the company runs. Null when the stack is unknown. */
	technologies: z.array(z.string()).nullable().default(null),
});
export const IntentSchema = z.object({
	level: z.string(),
	topics: z.array(z.string()),
	score: z.number().nullable().default(null),
});
export const BuyerSchema = z.object({
	name: z.string(),
	title: z.string(),
	email: z.string().nullable(),
	phone: z.string().nullable(),
	linkedin: z.string().nullable(),
	/** Whether the source holds an email or direct phone, even when it isn't revealed. */
	has_email: z.boolean().nullable().default(null),
	has_phone: z.boolean().nullable().default(null),
});

export type Company = z.infer<typeof CompanySchema>;
export type Intent = z.infer<typeof IntentSchema>;
export type Buyer = z.infer<typeof BuyerSchema>;

function maybe<T extends z.ZodType>(value: T) {
	return z.discriminatedUnion("status", [
		z.object({ status: z.literal("unknown") }),
		z.object({ status: z.literal("known"), value, source: z.string().min(1) }),
	]);
}

export const EnrichmentSchema = z.object({
	company: maybe(CompanySchema),
	intent: maybe(IntentSchema),
	buyer: maybe(BuyerSchema),
});
export type Enrichment = z.infer<typeof EnrichmentSchema>;

export interface EnrichmentAdapter {
	getCompany(domain: string): Promise<Maybe<Company>>;
	getIntent(domain: string, topics: string[]): Promise<Maybe<Intent>>;
	getBuyer(domain: string, roles: string[]): Promise<Maybe<Buyer>>;
}

/** Phase 1 adapter: knows nothing about any company. */
export const NoEnrichment: EnrichmentAdapter = {
	getCompany: async () => UNKNOWN,
	getIntent: async () => UNKNOWN,
	getBuyer: async () => UNKNOWN,
};

/** Looks a domain up through the adapter. A failing lookup counts as unknown, never as an error. */
export async function enrich(
	adapter: EnrichmentAdapter,
	domain: string,
	opts: { topics: string[]; roles: string[] },
): Promise<Enrichment> {
	const settle = async <T>(p: Promise<Maybe<T>>): Promise<Maybe<T>> =>
		p.catch((err: unknown) => {
			console.error("enrichment lookup failed", err);
			return UNKNOWN;
		});
	const [company, intent, buyer] = await Promise.all([
		settle(adapter.getCompany(domain)),
		settle(adapter.getIntent(domain, opts.topics)),
		settle(adapter.getBuyer(domain, opts.roles)),
	]);
	return { company, intent, buyer };
}

export function knownEmployees(e: Enrichment): number | null {
	return e.company.status === "known" ? e.company.value.employees : null;
}

export type CompanyInput = z.input<typeof CompanySchema>;
