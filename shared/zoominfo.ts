// ZoomInfo adapter for the enrichment interface, using the GTM Data API with the client-credentials flow.
// Docs: https://docs.gtm.ai/docs/client-credentials-flow and https://docs.gtm.ai/reference/data-api-overview
import { z } from "zod";
import type { FitConfig } from "./config-schema.ts";
import { CompanySchema, UNKNOWN, type Buyer, type Company, type EnrichmentAdapter, type Intent, type Maybe } from "./enrich.ts";

const BASE = "https://api.zoominfo.com/gtm";
const TOKEN_URL = `${BASE}/oauth/v1/token`;
const JSON_API = "application/vnd.api+json";
const TOKEN_KEY = "zoominfo:token";

type Settings = FitConfig["enrichment"];

export type ZoomInfoOptions = {
	clientId: string;
	clientSecret: string;
	settings: Settings;
	/** Caches the access token and per-domain results so repeat calls don't spend credits. */
	kv: KVNamespace;
	fetch?: typeof fetch;
};

const TokenSchema = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() });

const CompanyEnrichSchema = z.object({
	data: z.array(
		z.object({
			type: z.string(),
			id: z.union([z.string(), z.number()]).optional(),
			attributes: z
				.object({
					id: z.union([z.string(), z.number()]).optional(),
					name: z.string().optional(),
					employeeCount: z.number().int().optional(),
					primaryIndustry: z.array(z.string()).optional(),
					industries: z.array(z.string()).optional(),
					city: z.string().optional(),
					state: z.string().optional(),
					country: z.string().optional(),
				})
				.optional(),
		}),
	),
});

const TechnologyEnrichSchema = z.object({
	data: z.array(z.object({ attributes: z.object({ product: z.string().optional(), vendor: z.string().optional() }) })),
});

const IntentEnrichSchema = z.object({
	data: z.array(
		z.object({ attributes: z.object({ topic: z.string().optional(), signalScore: z.number().optional() }) }),
	),
});

const ContactSearchSchema = z.object({
	data: z.array(
		z.object({
			attributes: z.object({
				firstName: z.string().optional(),
				lastName: z.string().optional(),
				jobTitle: z.string().optional(),
				hasEmail: z.boolean().optional(),
				hasDirectPhone: z.boolean().optional(),
			}),
		}),
	),
	meta: z.object({ totalResults: z.number().int() }).optional(),
});

/** ZoomInfo matches companies by website in http://www.example.com form. */
export function websiteFor(domain: string) {
	return `http://www.${domain}`;
}

/** Turns the strongest intent signal score into the configured level label. */
export function intentLevel(score: number, levels: Settings["intent_levels"]): string {
	if (score >= levels.high.min_score) return levels.high.label;
	if (score >= levels.medium.min_score) return levels.medium.label;
	return levels.low.label;
}

export class ZoomInfoAdapter implements EnrichmentAdapter {
	private readonly fetch: typeof fetch;

	constructor(private readonly opts: ZoomInfoOptions) {
		this.fetch = opts.fetch ?? fetch.bind(globalThis);
	}

	private get source() {
		return this.opts.settings.source_label;
	}

	/** A cached access token, or a new one when `fresh` (KV reads can lag a delete, so a retry skips the cache). */
	private async token(fresh = false): Promise<string> {
		const cached = fresh ? null : await this.opts.kv.get(TOKEN_KEY);
		if (cached) return cached;
		const res = await this.fetch(TOKEN_URL, {
			method: "POST",
			headers: {
				authorization: `Basic ${btoa(`${this.opts.clientId}:${this.opts.clientSecret}`)}`,
				"content-type": "application/x-www-form-urlencoded",
				accept: "application/json",
			},
			body: "grant_type=client_credentials",
		});
		if (!res.ok) throw new Error(`ZoomInfo token request failed: ${res.status}`);
		const token = TokenSchema.parse(await res.json());
		// Refresh a minute early; KV can't hold anything for less than 60 seconds.
		const ttl = Math.floor(token.expires_in) - 60;
		if (ttl >= 60) await this.opts.kv.put(TOKEN_KEY, token.access_token, { expirationTtl: ttl });
		return token.access_token;
	}

	private async post<T extends z.ZodType>(path: string, type: string, attributes: object, schema: T, query = "") {
		const send = async (token: string) =>
			this.fetch(`${BASE}${path}${query}`, {
				method: "POST",
				headers: { authorization: `Bearer ${token}`, "content-type": JSON_API, accept: JSON_API },
				body: JSON.stringify({ data: { type, attributes } }),
			});
		let res = await send(await this.token());
		// ZoomInfo can expire a token early (for example when another client gets a new one). Retry once.
		if (res.status === 401) res = await send(await this.token(true));
		if (!res.ok) throw new Error(`ZoomInfo ${path} failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
		return schema.parse(await res.json()) as z.infer<T>;
	}

	/** Reads `key` from the KV cache, or computes and caches it. Unknown results are cached too. */
	private async cached<T>(key: string, compute: () => Promise<Maybe<T>>): Promise<Maybe<T>> {
		const hit = await this.opts.kv.get(key);
		if (hit) return JSON.parse(hit) as Maybe<T>;
		const value = await compute();
		const ttl = this.opts.settings.cache_days * 24 * 60 * 60;
		if (ttl >= 60) await this.opts.kv.put(key, JSON.stringify(value), { expirationTtl: ttl });
		return value;
	}

	getCompany(domain: string): Promise<Maybe<Company>> {
		return this.cached(`zoominfo:company:${domain}`, async () => {
			const res = await this.post(
				"/data/v1/companies/enrich",
				"CompanyEnrich",
				{
					matchCompanyInput: [{ companyWebsite: websiteFor(domain) }],
					outputFields: ["id", "name", "employeeCount", "primaryIndustry", "industries", "city", "state", "country"],
				},
				CompanyEnrichSchema,
			);
			const hit = res.data.find((d) => d.type === "Company");
			const match = hit?.attributes;
			if (!hit || !match) return UNKNOWN;
			const companyId = Number(hit.id ?? match.id);
			const location = [match.city, match.state, match.country].filter(Boolean).join(", ");
			const value: Company = CompanySchema.parse({
				name: match.name ?? null,
				employees: match.employeeCount && match.employeeCount > 0 ? match.employeeCount : null,
				industry: match.primaryIndustry?.[0] ?? match.industries?.[0] ?? null,
				location: location || null,
				team_size: await this.teamSize(domain),
				technologies: Number.isFinite(companyId) ? await this.technologies(companyId) : null,
			});
			return { status: "known", value, source: this.source };
		});
	}

	/** Product names ZoomInfo says the company runs. Charges one credit per company (cached with it). */
	private async technologies(companyId: number): Promise<string[] | null> {
		try {
			const res = await this.post("/data/v1/companies/technologies/enrich", "TechnologyEnrich", { companyId }, TechnologyEnrichSchema);
			const names = res.data.map((d) => d.attributes.product ?? d.attributes.vendor).filter((n): n is string => !!n);
			return [...new Set(names)].slice(0, 400);
		} catch (err) {
			console.error("ZoomInfo technologies lookup failed", err);
			return null;
		}
	}

	/** How many people ZoomInfo lists in the roles that would use the product. Contact search doesn't spend credits. */
	private async teamSize(domain: string): Promise<number | null> {
		try {
			const res = await this.post(
				"/data/v1/contacts/search",
				"ContactSearch",
				{ companyWebsite: websiteFor(domain), jobTitle: this.opts.settings.team_titles.join(" OR ") },
				ContactSearchSchema,
				"?page[size]=1",
			);
			return res.meta?.totalResults ?? null;
		} catch (err) {
			console.error("ZoomInfo team size lookup failed", err);
			return null;
		}
	}

	getIntent(domain: string, topics: string[]): Promise<Maybe<Intent>> {
		// ZoomInfo rejects intent requests without topics configured in the account.
		if (topics.length === 0) return Promise.resolve(UNKNOWN);
		return this.cached(`zoominfo:intent:${domain}`, async () => {
			const res = await this.post(
				"/data/v1/intent/enrich",
				"IntentEnrich",
				{ companyWebsite: websiteFor(domain), topics, findRecommendedContacts: false },
				IntentEnrichSchema,
			);
			const signals = res.data
				.map((d) => d.attributes)
				.filter((a): a is { topic: string; signalScore: number } => !!a.topic && typeof a.signalScore === "number")
				.sort((a, b) => b.signalScore - a.signalScore);
			if (signals.length === 0) return UNKNOWN;
			const score = signals[0].signalScore;
			return {
				status: "known",
				source: this.source,
				value: {
					level: intentLevel(score, this.opts.settings.intent_levels),
					topics: [...new Set(signals.map((s) => s.topic))].slice(0, 3),
					score,
				},
			};
		});
	}

	getBuyer(domain: string, roles: string[]): Promise<Maybe<Buyer>> {
		return this.cached(`zoominfo:buyer:${domain}`, async () => {
			const res = await this.post(
				"/data/v1/contacts/search",
				"ContactSearch",
				{
					companyWebsite: websiteFor(domain),
					jobTitle: roles.join(" OR "),
					...(this.opts.settings.buyer_levels.length && { managementLevel: this.opts.settings.buyer_levels.join(",") }),
					...(this.opts.settings.buyer_exclude.length && { excludeJobTitle: this.opts.settings.buyer_exclude.join(",") }),
				},
				ContactSearchSchema,
				"?page[size]=5",
			);
			const person = res.data[0]?.attributes;
			if (!person?.firstName || !person.jobTitle) return UNKNOWN;
			// Search returns whether an email or phone exists; revealing them is a paid enrich, so it's left off.
			return {
				status: "known",
				source: this.source,
				value: {
					name: [person.firstName, person.lastName].filter(Boolean).join(" "),
					title: person.jobTitle,
					email: null,
					phone: null,
					linkedin: null,
					has_email: person.hasEmail ?? null,
					has_phone: person.hasDirectPhone ?? null,
				},
			};
		});
	}
}
