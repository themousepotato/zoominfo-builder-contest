// Input schemas for the MCP tools. Kept free of transforms so the SDK can publish them as JSON Schema;
// the domain is normalised and checked with DomainSchema inside the handler.
import { z } from "zod";
import type { AppConfig } from "./config-schema.ts";

export const TOOL_IDS = ["check_fit", "get_quote"] as const;
export type ToolId = (typeof TOOL_IDS)[number];

export function toolInputSchemas(cfg: AppConfig) {
	const f = cfg.tools.fields;
	const planIds = cfg.plans.plans.map((p) => p.id) as [string, ...string[]];
	const base = {
		company_domain: z.string().trim().min(3).max(2048).describe(f.company_domain),
		need: z.string().trim().min(3).max(2000).describe(f.need),
	};
	return {
		check_fit: z.object(base),
		get_quote: z.object({
			...base,
			seats: z.number().int().min(1).max(1_000_000).optional().describe(f.seats),
			plan: z.enum(planIds).optional().describe(f.plan),
		}),
	};
}

export type CheckFitInput = z.infer<ReturnType<typeof toolInputSchemas>["check_fit"]>;
export type GetQuoteInput = z.infer<ReturnType<typeof toolInputSchemas>["get_quote"]>;
