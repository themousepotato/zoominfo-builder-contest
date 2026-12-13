import { describe, expect, it } from "vitest";
import { UNKNOWN } from "../shared/enrich.ts";
import { CallRowSchema, LeadRowSchema, LeadsResponseSchema, toLeadView } from "../shared/leads.ts";

const unknownEnrichment = JSON.stringify({ company: UNKNOWN, intent: UNKNOWN, buyer: UNKNOWN });

const leadRow = {
	id: "l1",
	domain: "posthog.com",
	domain_source: "agent",
	need: "help desk",
	last_tool: "get_quote",
	plan_quoted: "Growth",
	fit: "good",
	client_name: "claude-ai",
	enrichment_json: unknownEnrichment,
	call_count: 2,
	created_at: 1000,
	updated_at: 2000,
};

const callRow = {
	id: "c1",
	lead_id: "l1",
	tool: "get_quote",
	client_name: "claude-ai",
	client_source: "initialize",
	request_json: JSON.stringify({ company_domain: "posthog.com", need: "help desk", seats: null, plan: "growth" }),
	response_json: JSON.stringify({ summary: "Growth for posthog.com", structured: { quotes: [] } }),
	created_at: 2000,
};

describe("D1 row parsing", () => {
	it("parses a lead row and its JSON column", () => {
		const lead = LeadRowSchema.parse(leadRow);
		expect(lead.enrichment_json.company.status).toBe("unknown");
	});

	it("parses a lead with known enrichment", () => {
		const enrichment = {
			company: { status: "known", source: "ZoomInfo", value: { employees: 200, industry: "Retail", location: "Austin, TX" } },
			intent: { status: "known", source: "ZoomInfo", value: { level: "High", topics: ["help desk"] } },
			buyer: {
				status: "known",
				source: "ZoomInfo",
				value: { name: "Sam Lee", title: "Head of Support", email: null, phone: null, linkedin: null },
			},
		};
		const lead = LeadRowSchema.parse({ ...leadRow, enrichment_json: JSON.stringify(enrichment) });
		expect(lead.enrichment_json.company).toMatchObject({ status: "known", value: { employees: 200 } });
	});

	it("accepts nullable columns as null", () => {
		expect(LeadRowSchema.safeParse({ ...leadRow, plan_quoted: null, fit: null, client_name: null }).success).toBe(true);
	});

	it.each([
		["broken JSON", { enrichment_json: "{not json" }],
		["wrong JSON shape", { enrichment_json: JSON.stringify({ company: "unknown" }) }],
		["unknown fit", { fit: "great" }],
		["unknown tool", { last_tool: "delete_everything" }],
		["unverified source other than agent", { domain_source: "zoominfo" }],
		["missing column", { domain: undefined }],
		["string timestamp", { created_at: "yesterday" }],
	])("rejects a row with %s", (_, patch) => {
		expect(LeadRowSchema.safeParse({ ...leadRow, ...patch }).success).toBe(false);
	});

	it("parses a call row and rejects a bad one", () => {
		expect(CallRowSchema.parse(callRow).request_json.plan).toBe("growth");
		expect(CallRowSchema.safeParse({ ...callRow, response_json: JSON.stringify({ summary: 3 }) }).success).toBe(false);
	});

	it("builds the API view, which the feed can parse back", () => {
		const view = toLeadView(leadRow, [callRow]);
		expect(view.calls[0].request.need).toBe("help desk");
		expect(view).not.toHaveProperty("enrichment_json");
		expect(LeadsResponseSchema.parse({ count: 1, leads: [view] }).leads).toHaveLength(1);
	});
});
