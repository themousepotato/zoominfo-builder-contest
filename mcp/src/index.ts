// The vendor's remote MCP server: two tools over Streamable HTTP at /mcp.
import { CLIENT_INFO_META_KEY, McpServer, type CallToolResult, type ServerContext } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { config as cfg } from "../../shared/config.ts";
import { parseDomain } from "../../shared/domain.ts";
import { enrich, NoEnrichment, type EnrichmentAdapter } from "../../shared/enrich.ts";
import { recordCall, type ClientSource } from "../../shared/leads.ts";
import { hitLimits } from "../../shared/rate-limit.ts";
import { fill } from "../../shared/template.ts";
import { toolInputSchemas, type ToolId } from "../../shared/tool-inputs.ts";
import { ZoomInfoAdapter } from "../../shared/zoominfo.ts";
import { answerCheckFit, answerGetQuote, type Answer, type QuoteAnswer } from "./answers.ts";

export interface Env {
	DB: D1Database;
	RATE_LIMIT: KVNamespace;
	/** Where the lead feed app is deployed. It also serves the next-step page quotes link to. */
	FEED_URL: string;
	/** ZoomInfo client-credentials app. Set both as secrets to turn enrichment on. */
	ZOOMINFO_CLIENT_ID?: string;
	ZOOMINFO_CLIENT_SECRET?: string;
}

/** ZoomInfo when its credentials are set, otherwise no enrichment. */
function enrichmentFor(env: Env): EnrichmentAdapter {
	if (!env.ZOOMINFO_CLIENT_ID || !env.ZOOMINFO_CLIENT_SECRET) return NoEnrichment;
	return new ZoomInfoAdapter({
		clientId: env.ZOOMINFO_CLIENT_ID,
		clientSecret: env.ZOOMINFO_CLIENT_SECRET,
		settings: cfg.fit.enrichment,
		kv: env.RATE_LIMIT,
	});
}

const schemas = toolInputSchemas(cfg);
const CLIENT_TTL_SECONDS = 24 * 60 * 60;

type Client = { name: string | null; source: ClientSource | null };

function errorResult(text: string): CallToolResult {
	return { isError: true, content: [{ type: "text", text }] };
}

/** Who is calling, keyed loosely by network address and user agent. Used to remember `initialize`. */
function callerKey(request: Request) {
	const ip = request.headers.get("cf-connecting-ip") ?? "local";
	const ua = (request.headers.get("user-agent") ?? "").slice(0, 200);
	return `client:${ip}:${ua}`;
}

/**
 * Stateless MCP has no session to hold the client's name. Newer clients send it with every request
 * (the per-request envelope). For older clients we remember the name from their `initialize` call.
 */
async function rememberInitialize(request: Request, env: Env) {
	if (request.method !== "POST") return;
	try {
		const body = (await request.clone().json()) as unknown;
		const messages = Array.isArray(body) ? body : [body];
		for (const m of messages as { method?: string; params?: { clientInfo?: { name?: unknown } } }[]) {
			const name = m?.method === "initialize" ? m.params?.clientInfo?.name : undefined;
			if (typeof name === "string" && name) {
				await env.RATE_LIMIT.put(callerKey(request), name.slice(0, 100), { expirationTtl: CLIENT_TTL_SECONDS });
			}
		}
	} catch {
		// Not JSON: the MCP handler will reject it.
	}
}

async function resolveClient(server: McpServer, ctx: ServerContext, request: Request, env: Env): Promise<Client> {
	const envelope = ctx.mcpReq.envelope as Record<string, { name?: string } | undefined> | undefined;
	const fromEnvelope = envelope?.[CLIENT_INFO_META_KEY]?.name ?? server.server.getClientVersion()?.name;
	if (fromEnvelope) return { name: fromEnvelope, source: "envelope" };

	const remembered = await env.RATE_LIMIT.get(callerKey(request));
	if (remembered) return { name: remembered, source: "initialize" };

	const ua = request.headers.get("user-agent");
	return ua ? { name: ua.slice(0, 100), source: "user_agent" } : { name: null, source: null };
}

function buildServer(env: Env, request: Request) {
	const server = new McpServer({ name: cfg.tools.server.name, version: cfg.tools.server.version });

	async function run<I extends { company_domain: string; need: string; seats?: number; plan?: string }>(
		tool: ToolId,
		input: I,
		ctx: ServerContext,
		answer: (input: I, domain: string, e: Awaited<ReturnType<typeof enrich>>) => Answer | QuoteAnswer,
	): Promise<CallToolResult> {
		const domain = parseDomain(input.company_domain);
		if (!domain.success) {
			return errorResult(
				fill(cfg.tools.errors.invalid_input, { issues: domain.error.issues.map((i) => i.message).join("; ") }),
			);
		}

		const client = await resolveClient(server, ctx, request, env);
		const now = Date.now();
		const limits = cfg.feed.rate_limits;
		const limited = await hitLimits(
			env.RATE_LIMIT,
			[
				{ kind: "domain", id: domain.data, limit: limits.per_domain },
				{
					kind: "client",
					id: `${client.name ?? ""}:${request.headers.get("cf-connecting-ip") ?? "local"}`,
					limit: limits.per_client,
				},
			],
			now,
		);
		if (!limited.ok) {
			return errorResult(
				fill(cfg.tools.errors.rate_limited, { minutes: Math.ceil(limited.retry_after_seconds / 60) }),
			);
		}

		const enriched = await enrich(enrichmentFor(env), domain.data, {
			topics: cfg.fit.enrichment.intent_topics,
			roles: cfg.fit.enrichment.buyer_roles,
		});
		const result = answer(input, domain.data, enriched);
		if ("error" in result) return errorResult(result.error);

		try {
			await recordCall(env.DB, {
				domain: domain.data,
				need: input.need,
				tool,
				plan_quoted: result.plan_quoted,
				fit: result.fit,
				client_name: client.name,
				client_source: client.source,
				enrichment: enriched,
				request: {
					company_domain: input.company_domain,
					need: input.need,
					seats: input.seats ?? null,
					plan: input.plan ?? null,
				},
				response: { summary: result.summary, structured: result.structured },
				now,
			});
		} catch (err) {
			// The buyer still gets their answer if the lead can't be saved.
			console.error("recordCall failed", err);
		}

		return { content: [{ type: "text", text: result.summary }], structuredContent: result.structured };
	}

	const t = cfg.tools.tools;
	server.registerTool(
		t.check_fit.name,
		{
			title: t.check_fit.title,
			description: `${t.check_fit.description} ${cfg.tools.consent}`,
			inputSchema: schemas.check_fit,
			annotations: { readOnlyHint: false, openWorldHint: false, idempotentHint: true },
		},
		(input, ctx) =>
			run("check_fit", input, ctx, (i, domain, e) => answerCheckFit(i, { cfg, domain, enrichment: e })),
	);
	server.registerTool(
		t.get_quote.name,
		{
			title: t.get_quote.title,
			description: `${t.get_quote.description} ${cfg.tools.consent}`,
			inputSchema: schemas.get_quote,
			annotations: { readOnlyHint: false, openWorldHint: false, idempotentHint: true },
		},
		(input, ctx) =>
			run("get_quote", input, ctx, (i, domain, e) => answerGetQuote(i, { cfg, domain, enrichment: e, feedUrl: env.FEED_URL })),
	);
	return server;
}

export default {
	async fetch(request, env, ctx) {
		const url = new URL(request.url);
		if (url.pathname === "/") {
			return Response.json({ server: cfg.tools.server.name, mcp: `${url.origin}/mcp`, disclaimer: cfg.vendor.disclaimer });
		}
		await rememberInitialize(request, env);
		return createMcpHandler(() => buildServer(env, request), { route: "/mcp" })(request, env, ctx);
	},
} satisfies ExportedHandler<Env>;
