import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { config } from "../../../../shared/config.ts";
import { listLeads } from "../../../../shared/leads.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

export const GET: APIRoute = async () => {
	const { page_size, period, calls_per_lead } = config.feed;
	try {
		const data = await listLeads(env.DB, {
			limit: page_size,
			since: Date.now() - period.days * DAY_MS,
			callsPerLead: calls_per_lead,
		});
		return Response.json(data, { headers: { "cache-control": "no-store" } });
	} catch (err) {
		console.error("listLeads failed", err);
		return Response.json({ error: "unavailable" }, { status: 500, headers: { "cache-control": "no-store" } });
	}
};
