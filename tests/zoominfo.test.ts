import { describe, expect, it } from "vitest";
import { UNKNOWN } from "../shared/enrich.ts";
import { intentLevel, websiteFor, ZoomInfoAdapter } from "../shared/zoominfo.ts";
import { fit, memoryKv } from "./helpers.ts";

type Call = { url: string; init: RequestInit; body: any };

/** A fake ZoomInfo API. `routes` maps a path to the JSON it answers with. */
function fakeZoomInfo(routes: Record<string, (body: any) => unknown>) {
	const calls: Call[] = [];
	const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
		const url = String(input);
		const body = typeof init.body === "string" && url.includes("/data/") ? JSON.parse(init.body) : init.body;
		calls.push({ url, init, body });
		if (url.endsWith("/oauth/v1/token")) return Response.json({ access_token: "tok", expires_in: 3600, token_type: "Bearer" });
		const path = new URL(url).pathname.replace("/gtm", "");
		const route = routes[path];
		return route ? Response.json(route(body)) : new Response("not found", { status: 404 });
	}) as typeof globalThis.fetch;
	return { fetch, calls };
}

const company = {
	data: [
		{
			type: "Company",
			id: "1",
			attributes: {
				name: "PostHog",
				employeeCount: 210,
				primaryIndustry: ["Software"],
				city: "San Francisco",
				state: "California",
				country: "United States",
			},
		},
	],
};
const teamSearch = { data: [{ attributes: {} }], meta: { totalResults: 14, page: { total: 14, number: 1 } } };
const buyerSearch = {
	data: [{ attributes: { firstName: "Sam", lastName: "Lee", jobTitle: "Head of Support", hasEmail: true, hasDirectPhone: false } }],
	meta: { totalResults: 1, page: { total: 1, number: 1 } },
};

function adapter(routes: Record<string, (body: any) => unknown>) {
	const api = fakeZoomInfo(routes);
	const { kv, store } = memoryKv();
	const zi = new ZoomInfoAdapter({ clientId: "id", clientSecret: "secret", settings: fit.enrichment, kv, fetch: api.fetch });
	return { zi, api, store };
}

const contactsRoute = (body: any) => (body.data.attributes.jobTitle === "SRE OR DevOps" ? teamSearch : buyerSearch);
const techRoute = () => ({
	data: [
		{ attributes: { vendor: "Datadog, Inc.", product: "Datadog" } },
		{ attributes: { vendor: "Amazon Web Services, Inc.", product: "Amazon Web Services (AWS)" } },
		{ attributes: { vendor: "Datadog, Inc.", product: "Datadog" } },
	],
});

describe("ZoomInfoAdapter", () => {
	it("authenticates with client credentials and HTTP Basic auth", async () => {
		const { zi, api } = adapter({ "/data/v1/companies/enrich": () => company, "/data/v1/contacts/search": contactsRoute, "/data/v1/companies/technologies/enrich": techRoute });
		await zi.getCompany("posthog.com");
		const token = api.calls[0];
		expect(token.url).toBe("https://api.zoominfo.com/gtm/oauth/v1/token");
		expect(token.init.body).toBe("grant_type=client_credentials");
		expect((token.init.headers as Record<string, string>).authorization).toBe(`Basic ${btoa("id:secret")}`);
	});

	it("enriches a company by website and maps the fields", async () => {
		const { zi, api } = adapter({ "/data/v1/companies/enrich": () => company, "/data/v1/contacts/search": contactsRoute, "/data/v1/companies/technologies/enrich": techRoute });
		const result = await zi.getCompany("posthog.com");
		expect(result).toEqual({
			status: "known",
			source: "ZoomInfo",
			value: {
				name: "PostHog",
				employees: 210,
				industry: "Software",
				location: "San Francisco, California, United States",
				team_size: 14,
				technologies: ["Datadog", "Amazon Web Services (AWS)"],
			},
		});
		const enrichCall = api.calls.find((c) => c.url.includes("/companies/enrich"))!;
		expect(enrichCall.body.data.type).toBe("CompanyEnrich");
		expect(enrichCall.body.data.attributes.matchCompanyInput).toEqual([{ companyWebsite: "http://www.posthog.com" }]);
		expect((enrichCall.init.headers as Record<string, string>).authorization).toBe("Bearer tok");
		const teamCall = api.calls.find((c) => c.body?.data?.attributes?.jobTitle === "SRE OR DevOps");
		expect(teamCall).toBeDefined();
	});

	it("looks technologies up by the matched company id", async () => {
		const { zi, api } = adapter({ "/data/v1/companies/enrich": () => company, "/data/v1/contacts/search": contactsRoute, "/data/v1/companies/technologies/enrich": techRoute });
		await zi.getCompany("posthog.com");
		const call = api.calls.find((c) => c.url.includes("/technologies/enrich"))!;
		expect(call.body.data).toEqual({ type: "TechnologyEnrich", attributes: { companyId: 1 } });
	});

	it("treats a failed technologies lookup as an unknown stack, not a failed company", async () => {
		const { zi } = adapter({ "/data/v1/companies/enrich": () => company, "/data/v1/contacts/search": contactsRoute });
		const result = await zi.getCompany("posthog.com");
		expect(result).toMatchObject({ status: "known", value: { name: "PostHog", technologies: null } });
	});

	it("caches the token and the company, so a second lookup makes no calls", async () => {
		const { zi, api } = adapter({ "/data/v1/companies/enrich": () => company, "/data/v1/contacts/search": contactsRoute, "/data/v1/companies/technologies/enrich": techRoute });
		await zi.getCompany("posthog.com");
		const before = api.calls.length;
		await zi.getCompany("posthog.com");
		expect(api.calls.length).toBe(before);
		expect(api.calls.filter((c) => c.url.endsWith("/token"))).toHaveLength(1);
	});

	it("returns unknown when ZoomInfo has no match", async () => {
		const { zi } = adapter({ "/data/v1/companies/enrich": () => ({ data: [{ type: "NoMatch", id: "x" }] }) });
		expect(await zi.getCompany("nobody.example")).toEqual(UNKNOWN);
	});

	it("throws on an API error, which enrich() turns into unknown", async () => {
		const { zi } = adapter({});
		await expect(zi.getCompany("posthog.com")).rejects.toThrow(/404/);
	});

	it("summarises intent as the strongest signal's level and its topics", async () => {
		const { zi, api } = adapter({
			"/data/v1/intent/enrich": () => ({
				data: [
					{ attributes: { topic: "Customer Support", signalScore: 78 } },
					{ attributes: { topic: "Help Desk", signalScore: 93 } },
				],
			}),
		});
		expect(await zi.getIntent("posthog.com", ["Help Desk", "Customer Support"])).toEqual({
			status: "known",
			source: "ZoomInfo",
			value: { level: "High", topics: ["Help Desk", "Customer Support"], score: 93 },
		});
		const call = api.calls.find((c) => c.url.includes("/intent/enrich"))!;
		expect(call.body.data).toMatchObject({ type: "IntentEnrich", attributes: { companyWebsite: "http://www.posthog.com" } });
	});

	it("skips the intent call when no topics are configured", async () => {
		const { zi, api } = adapter({});
		expect(await zi.getIntent("posthog.com", [])).toEqual(UNKNOWN);
		expect(api.calls).toHaveLength(0);
	});

	it("returns unknown intent when there are no signals", async () => {
		const { zi } = adapter({ "/data/v1/intent/enrich": () => ({ data: [] }) });
		expect(await zi.getIntent("posthog.com", ["Help Desk"])).toEqual(UNKNOWN);
	});

	it("finds the buyer by job title, without revealing paid contact details", async () => {
		const { zi, api } = adapter({ "/data/v1/contacts/search": contactsRoute, "/data/v1/companies/technologies/enrich": techRoute });
		const buyer = await zi.getBuyer("posthog.com", ["Head of Support", "VP Customer Experience"]);
		expect(buyer).toMatchObject({
			status: "known",
			value: { name: "Sam Lee", title: "Head of Support", email: null, has_email: true, has_phone: false },
		});
		expect(api.calls.at(-1)!.body.data.attributes).toMatchObject({
			jobTitle: "Head of Support OR VP Customer Experience",
			managementLevel: "VP Level Exec,Director",
			excludeJobTitle: "Assistant",
		});
	});
});

describe("helpers", () => {
	it("formats the website the way ZoomInfo matches it", () => {
		expect(websiteFor("posthog.com")).toBe("http://www.posthog.com");
	});

	it.each([
		[95, "High"],
		[90, "High"],
		[89, "Medium"],
		[75, "Medium"],
		[74, "Low"],
	])("intent score %i is %s", (score, label) => {
		expect(intentLevel(score, fit.enrichment.intent_levels)).toBe(label);
	});
});

describe("expired tokens", () => {
	it("gets a fresh token and retries once when ZoomInfo answers 401", async () => {
		let tokens = 0;
		let enrichCalls = 0;
		const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
			const url = String(input);
			if (url.endsWith("/oauth/v1/token")) return Response.json({ access_token: `tok${++tokens}`, expires_in: 3600 });
			enrichCalls++;
			const auth = (init.headers as Record<string, string>).authorization;
			return auth === "Bearer tok1" ? new Response("expired", { status: 401 }) : Response.json({ data: [{ type: "NoMatch", id: "x" }] });
		}) as typeof globalThis.fetch;
		const { kv } = memoryKv();
		const zi = new ZoomInfoAdapter({ clientId: "id", clientSecret: "secret", settings: fit.enrichment, kv, fetch });
		expect(await zi.getCompany("vanta.com")).toEqual(UNKNOWN);
		expect(tokens).toBe(2);
		expect(enrichCalls).toBe(2);
	});
});
