import { z } from "zod";

// One DNS label: letters, digits and inner hyphens, 1 to 63 characters.
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
// At least two labels, and a top-level label that isn't all digits (rules out IP addresses).
const HOSTNAME = new RegExp(`^(?:${LABEL}\\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$`);

/**
 * Turns what an agent says is the buyer's domain into a bare hostname.
 * Accepts "posthog.com", "www.posthog.com" and "https://posthog.com/about"; rejects emails, IPs and junk.
 * The result is still unverified: any agent can claim any domain.
 */
export const DomainSchema = z
	.string()
	.trim()
	.min(1)
	.max(2048)
	.refine((s) => !s.includes("@"), "Give a company domain, not an email address")
	.transform((s) =>
		s
			.toLowerCase()
			.replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
			.replace(/[/?#].*$/, "")
			.replace(/:\d+$/, "")
			.replace(/\.$/, "")
			.replace(/^www\./, ""),
	)
	.pipe(z.string().max(253).regex(HOSTNAME, "Not a valid company domain, expected something like posthog.com"));

export function parseDomain(input: string) {
	return DomainSchema.safeParse(input);
}
