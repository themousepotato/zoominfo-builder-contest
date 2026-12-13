// Runs ZoomInfo contact searches and prints result counts. Never prints credentials or names.
// Usage: node zi-search.mjs <.dev.vars> '<attributes json>' ['<attributes json>' ...]
import { readFileSync } from "node:fs";

const [varsPath, ...sets] = process.argv.slice(2);
const vars = Object.fromEntries(
	readFileSync(varsPath, "utf8")
		.split("\n")
		.filter((l) => /^[A-Z_]+=/.test(l))
		.map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
);
const BASE = "https://api.zoominfo.com/gtm";
const t = await (
	await fetch(`${BASE}/oauth/v1/token`, {
		method: "POST",
		headers: {
			authorization: `Basic ${btoa(`${vars.ZOOMINFO_CLIENT_ID}:${vars.ZOOMINFO_CLIENT_SECRET}`)}`,
			"content-type": "application/x-www-form-urlencoded",
			accept: "application/json",
		},
		body: "grant_type=client_credentials",
	})
).json();
for (const s of sets) {
	const res = await fetch(`${BASE}/data/v1/contacts/search?page[size]=5`, {
		method: "POST",
		headers: { authorization: `Bearer ${t.access_token}`, "content-type": "application/vnd.api+json", accept: "application/vnd.api+json" },
		body: JSON.stringify({ data: { type: "ContactSearch", attributes: JSON.parse(s) } }),
	});
	const b = await res.json();
	console.log(res.status, s, "total:", b.meta?.totalResults, "titles:", JSON.stringify((b.data ?? []).map((d) => d.attributes?.jobTitle)));
}
