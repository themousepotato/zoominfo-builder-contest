// Lead storage: the D1 row shapes, their zod parsers, and the queries both deployables run.
import { z } from "zod";
import { EnrichmentSchema, type Enrichment } from "./enrich.ts";
import { FIT_LEVELS, type FitLevel } from "./fit.ts";
import { TOOL_IDS, type ToolId } from "./tool-inputs.ts";

/** A TEXT column holding JSON, parsed and then validated with `schema`. */
function jsonColumn<T extends z.ZodType>(schema: T) {
	return z
		.string()
		.transform((s, ctx) => {
			try {
				return JSON.parse(s) as unknown;
			} catch {
				ctx.addIssue({ code: "custom", message: "column is not valid JSON" });
				return z.NEVER;
			}
		})
		.pipe(schema);
}

export const CLIENT_SOURCES = ["envelope", "initialize", "user_agent"] as const;
export type ClientSource = (typeof CLIENT_SOURCES)[number];

export const CallRequestSchema = z.object({
	company_domain: z.string(),
	need: z.string(),
	seats: z.number().nullable().optional(),
	plan: z.string().nullable().optional(),
});
export const CallResponseSchema = z.object({
	summary: z.string(),
	structured: z.record(z.string(), z.unknown()),
});

export const LeadRowSchema = z.object({
	id: z.string(),
	domain: z.string(),
	domain_source: z.literal("agent"),
	need: z.string(),
	last_tool: z.enum(TOOL_IDS),
	plan_quoted: z.string().nullable(),
	fit: z.enum(FIT_LEVELS).nullable(),
	client_name: z.string().nullable(),
	enrichment_json: jsonColumn(EnrichmentSchema),
	call_count: z.number().int().positive(),
	created_at: z.number().int(),
	updated_at: z.number().int(),
});

export const CallRowSchema = z.object({
	id: z.string(),
	lead_id: z.string(),
	tool: z.enum(TOOL_IDS),
	client_name: z.string().nullable(),
	client_source: z.enum(CLIENT_SOURCES).nullable(),
	request_json: jsonColumn(CallRequestSchema),
	response_json: jsonColumn(CallResponseSchema),
	created_at: z.number().int(),
});

/** What GET /api/leads returns for each lead. */
export const LeadViewSchema = z.object({
	id: z.string(),
	domain: z.string(),
	domain_source: z.literal("agent"),
	need: z.string(),
	last_tool: z.enum(TOOL_IDS),
	plan_quoted: z.string().nullable(),
	fit: z.enum(FIT_LEVELS).nullable(),
	client_name: z.string().nullable(),
	enrichment: EnrichmentSchema,
	call_count: z.number(),
	created_at: z.number(),
	updated_at: z.number(),
	calls: z.array(
		z.object({
			id: z.string(),
			tool: z.enum(TOOL_IDS),
			client_name: z.string().nullable(),
			client_source: z.enum(CLIENT_SOURCES).nullable(),
			request: CallRequestSchema,
			response: CallResponseSchema,
			created_at: z.number(),
		}),
	),
});
export const LeadsResponseSchema = z.object({ count: z.number().int(), leads: z.array(LeadViewSchema) });

export type LeadView = z.infer<typeof LeadViewSchema>;
export type LeadsResponse = z.infer<typeof LeadsResponseSchema>;

export function toLeadView(row: unknown, callRows: unknown[]): LeadView {
	const { enrichment_json, ...lead } = LeadRowSchema.parse(row);
	const calls = callRows.map((r) => {
		const { request_json, response_json, lead_id: _, ...call } = CallRowSchema.parse(r);
		return { ...call, request: request_json, response: response_json };
	});
	return { ...lead, enrichment: enrichment_json, calls };
}

export type RecordCall = {
	domain: string;
	need: string;
	tool: ToolId;
	plan_quoted: string | null;
	fit: FitLevel | null;
	client_name: string | null;
	client_source: ClientSource | null;
	enrichment: Enrichment;
	request: z.infer<typeof CallRequestSchema>;
	response: z.infer<typeof CallResponseSchema>;
	now: number;
};

/** Creates or updates the lead for the domain and logs the call, in one batch. */
export async function recordCall(db: D1Database, call: RecordCall): Promise<void> {
	await db.batch([
		db
			.prepare(
				`INSERT INTO leads (id, domain, domain_source, need, last_tool, plan_quoted, fit, client_name, enrichment_json, call_count, created_at, updated_at)
				 VALUES (?1, ?2, 'agent', ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9, ?9)
				 ON CONFLICT (domain) DO UPDATE SET
				   need = excluded.need,
				   last_tool = excluded.last_tool,
				   plan_quoted = COALESCE(excluded.plan_quoted, leads.plan_quoted),
				   fit = COALESCE(excluded.fit, leads.fit),
				   client_name = COALESCE(excluded.client_name, leads.client_name),
				   enrichment_json = excluded.enrichment_json,
				   call_count = leads.call_count + 1,
				   updated_at = excluded.updated_at`,
			)
			.bind(
				crypto.randomUUID(),
				call.domain,
				call.need,
				call.tool,
				call.plan_quoted,
				call.fit,
				call.client_name,
				JSON.stringify(call.enrichment),
				call.now,
			),
		db
			.prepare(
				`INSERT INTO lead_calls (id, lead_id, tool, client_name, client_source, request_json, response_json, created_at)
				 VALUES (?1, (SELECT id FROM leads WHERE domain = ?2), ?3, ?4, ?5, ?6, ?7, ?8)`,
			)
			.bind(
				crypto.randomUUID(),
				call.domain,
				call.tool,
				call.client_name,
				call.client_source,
				JSON.stringify(call.request),
				JSON.stringify(call.response),
				call.now,
			),
	]);
}

/** Newest leads first, each with its calls, plus how many companies asked since `since`. */
export async function listLeads(
	db: D1Database,
	opts: { limit: number; since: number; callsPerLead: number },
): Promise<LeadsResponse> {
	const [leadsResult, countResult] = await db.batch([
		db.prepare("SELECT * FROM leads ORDER BY updated_at DESC LIMIT ?1").bind(opts.limit),
		db.prepare("SELECT COUNT(*) AS n FROM leads WHERE updated_at >= ?1").bind(opts.since),
	]);
	const rows = leadsResult.results as Record<string, unknown>[];
	const count = z.object({ n: z.number().int() }).parse(countResult.results[0]).n;
	if (rows.length === 0) return { count, leads: [] };

	const ids = rows.map((r) => String(r.id));
	const calls = await db
		.prepare(
			`SELECT * FROM (
			   SELECT *, ROW_NUMBER() OVER (PARTITION BY lead_id ORDER BY created_at DESC) AS rn
			   FROM lead_calls WHERE lead_id IN (${ids.map((_, i) => `?${i + 1}`).join(",")})
			 ) WHERE rn <= ?${ids.length + 1} ORDER BY created_at DESC`,
		)
		.bind(...ids, opts.callsPerLead)
		.all<Record<string, unknown>>();

	const byLead = new Map<string, unknown[]>();
	for (const c of calls.results) {
		const { rn: _, ...call } = c;
		const list = byLead.get(String(call.lead_id)) ?? [];
		list.push(call);
		byLead.set(String(call.lead_id), list);
	}
	return { count, leads: rows.map((r) => toLeadView(r, byLead.get(String(r.id)) ?? [])) };
}
