// Prints the technologies ZoomInfo lists for companies (by domain). Never prints credentials.
// Usage: node zi-tech.mjs <.dev.vars> <domain> [<domain>...]
import { readFileSync } from "node:fs";
const [varsPath, ...domains] = process.argv.slice(2);
const vars = Object.fromEntries(readFileSync(varsPath, "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]));
const BASE = "https://api.zoominfo.com/gtm";
const t = await (await fetch(`${BASE}/oauth/v1/token`, { method: "POST", headers: { authorization: `Basic ${btoa(`${vars.ZOOMINFO_CLIENT_ID}:${vars.ZOOMINFO_CLIENT_SECRET}`)}`, "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: "grant_type=client_credentials" })).json();
const post = async (path, type, attributes) => {
	const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { authorization: `Bearer ${t.access_token}`, "content-type": "application/vnd.api+json", accept: "application/vnd.api+json" }, body: JSON.stringify({ data: { type, attributes } }) });
	return { status: r.status, body: await r.json().catch(() => ({})) };
};
for (const domain of domains) {
	const c = await post("/data/v1/companies/enrich", "CompanyEnrich", { matchCompanyInput: [{ companyWebsite: `http://www.${domain}` }], outputFields: ["id", "name", "employeeCount", "primaryIndustry"] });
	const co = c.body.data?.[0];
	if (!co || co.type !== "Company") { console.log(domain, "no match", c.status); continue; }
	const tech = await post("/data/v1/companies/technologies/enrich", "TechnologyEnrich", { companyId: Number(co.id) });
	const rows = (tech.body.data ?? []).map((d) => d.attributes);
	const obs = rows.filter((r) => /datadog|new relic|splunk|dynatrace|grafana|sentry|elastic|sumo|honeycomb|prometheus|pagerduty|amazon web services|google cloud|azure|kubernetes/i.test(`${r.vendor} ${r.product}`));
	console.log(`\n${domain} -> ${co.attributes.name}, ${co.attributes.employeeCount} employees, id ${co.id}; tech status ${tech.status}, ${rows.length} technologies`);
	console.log("  categories:", [...new Set(rows.map((r) => r.categoryParent))].slice(0, 15).join(" | "));
	console.log("  ops-related:", obs.map((r) => `${r.vendor}:${r.product} [${r.category}]`).slice(0, 40).join("; "));
	if (tech.status !== 200) console.log(JSON.stringify(tech.body).slice(0, 400));
}
