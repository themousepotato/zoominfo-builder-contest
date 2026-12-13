# Agent Front Desk

A vendor publishes an MCP server. When a buyer asks their AI assistant to find and price a tool, the
assistant calls the vendor's server with the need and the buyer's company domain. The server checks fit,
returns a plan and price, and records a lead. The vendor watches leads arrive in a one-screen feed.

The demo vendor, **Brightwatch**, is fictional. Its plans and prices are invented and live in `/config`.

Phase 1: MCP server with `check_fit` and `get_quote`, lead storage in D1, and the lead feed.
Phase 2: ZoomInfo enrichment behind `shared/enrich.ts`, so answers and leads use the buyer's real company.

## Live demo

- MCP server (add this to Claude): `https://brightwatch-mcp.navaneeths1998.workers.dev/mcp`
- Lead feed: https://brightwatch-feed.navaneeths1998.workers.dev
- Next-step page that quotes link to: https://brightwatch-feed.navaneeths1998.workers.dev/trial

## Limits, stated plainly

- **The domain is unverified.** Any agent can claim any domain. The server checks only that it looks like
  a domain. It stores it as "stated by the agent", and the feed labels it that way.
- **Pricing is fictional.** Brightwatch, its plans, prices and features are invented for this demo. Every
  answer includes the disclaimer from `config/vendor.yaml`.
- **Buyers' assistants don't find vendor MCP servers on their own yet.** In the demo, the buyer adds
  Brightwatch's server to Claude as a custom connector first. No public directory routes "find me an
  observability tool" to it.
- **Nothing is behind a login.** The MCP endpoint and the feed (including `GET /api/leads`) are public.
  Put the feed behind Cloudflare Access before it holds real leads.
- **The assistant name is best effort.** MCP clients on the 2026-07-28 protocol send their name with
  every request. For older clients, the server remembers the name from their `initialize` call, keyed by
  IP and user agent, and falls back to the user agent.
- **Rate limits are approximate.** They are fixed windows counted in KV, which is eventually consistent.
  That's enough to stop one agent flooding the server, but not exact.

## Stack

| Part | Choice |
|---|---|
| MCP server (`mcp/`) | Cloudflare Worker, `createMcpHandler` from `agents` 0.36 with `@modelcontextprotocol/server` 2.4 (SDK v2), Streamable HTTP at `/mcp` |
| Lead feed (`web/`) | Astro 7, `@astrojs/cloudflare` 14.4.11, one Solid 2 island (`client:load`) |
| Shared logic (`shared/`) | Pure TypeScript: config schemas, fit, pricing, domain parsing, lead rows, rate limits, enrichment interface |
| Storage | D1 for leads (`db/migrations`), KV for rate limits |
| Validation | zod 4 for every config file, tool input, D1 row and API response |
| Tests | Vitest |

### Why `createMcpHandler` and not `McpAgent`

I checked both before choosing. Cloudflare's current docs mark `McpAgent` as deprecated for new servers
and recommend `createMcpHandler`
([docs](https://developers.cloudflare.com/agents/model-context-protocol/apis/handler-api/)). It serves an
SDK v2 `McpServer` over Streamable HTTP, statelessly: each request builds a fresh server, so there's no
Durable Object or session to manage. Leads are durable in D1, so this server needs no session state. It
also accepts 2025-era clients through its legacy stateless lane, which matters because Claude may still
connect with an older protocol version.

### Why the Astro adapter is pinned to 14.4.11

`@astrojs/cloudflare` 15 replaced Wrangler with the new `cf` CLI. The brief asks for `wrangler dev` to
run both parts, so the adapter stays on 14.4.11, the last release that uses Wrangler and supports Astro 7.

## Layout

```
config/          vendor, plans, fit, tools, feed, copy (.yaml) and tokens.css: the only place for
                 prices, strings, colours, sizes and fonts
scripts/         build-config.ts: validates /config with zod, writes shared/generated/config.json
shared/          config schema, fit.ts, pricing.ts, domain.ts, enrich.ts, leads.ts, rate-limit.ts
mcp/             the MCP Worker (src/index.ts wires tools; src/answers.ts builds the answers)
web/             the Astro feed (pages/index.astro, pages/api/leads.ts, components/LeadFeed.tsx)
db/migrations/   D1 schema
tests/           Vitest
```

Config is validated at build time: `test`, `dev:*` and `deploy:*` all run `scripts/build-config.ts`
first, and a bad file stops the build with the path of each problem. The Workers parse the generated
config again on start, so a stale file fails fast as well.

## Run it locally

Node 22+ and either npm or pnpm. (The scripts work with both; I used pnpm.)

```sh
npm install
npm test               # 92 tests: pricing, fit, inputs, D1 rows, answers, rate limits, hardcoding lint
npm run db:migrate     # creates the local D1 tables in .wrangler/state
npm run dev:mcp        # terminal 1: MCP server at http://localhost:8787/mcp
npm run dev:web        # terminal 2: lead feed at http://localhost:8788
```

Both Workers point `--persist-to` at the same `.wrangler/state`, so they share one local D1 database.

Try a tool call without Claude:

```sh
H='-H content-type:application/json -H accept:application/json,text/event-stream -H mcp-protocol-version:2025-06-18'
curl -s localhost:8787/mcp $H -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_quote","arguments":{"company_domain":"vanta.com","need":"observability tool","plan":"scale","seats":60}}}'
```

The lead appears in the feed within one polling interval (`config/feed.yaml`, 5 seconds by default).

## Deploy

Claude connects from Anthropic's servers, so the MCP server needs a public URL.

```sh
npx wrangler login
npx wrangler d1 create afd-leads              # copy the database_id into mcp/wrangler.jsonc AND web/wrangler.jsonc
npx wrangler kv namespace create RATE_LIMIT   # copy the id into mcp/wrangler.jsonc
npx wrangler whoami                           # your workers.dev subdomain: put it in FEED_URL in mcp/wrangler.jsonc
npm run db:migrate:remote
npm run deploy:mcp     # prints https://brightwatch-mcp.<your-subdomain>.workers.dev
npm run deploy:web     # prints https://brightwatch-feed.<your-subdomain>.workers.dev
```

`FEED_URL` tells the MCP server where the feed lives, because the quote's next-step link points at the
feed's `/trial` page (plans and prices from config). Locally, `dev:mcp` sets it to `http://localhost:8788`.

The MCP handler accepts requests on `localhost` and `*.workers.dev` by default. For a custom domain, add
it to `allowedHostnames` in `createMcpHandler` (`mcp/src/index.ts`).

## Connect it to Claude as a custom connector

1. In Claude (claude.ai or the desktop app), open **Settings → Connectors**.
2. Choose **Add custom connector**.
3. Name it `Brightwatch`, and set the URL to `https://brightwatch-mcp.<your-subdomain>.workers.dev/mcp`
   (with the `/mcp` path). Leave the OAuth fields empty: the server has no auth.
4. Choose **Add**. In a chat, open the tools menu and make sure Brightwatch is turned on.

Team and Enterprise plans may need an owner to add the connector first.

## Demo script

1. Open the deployed feed. It shows "0 companies asked about Brightwatch…" and the empty state.
2. In Claude, with the connector on, ask:
   *"Find an observability tool for us at vanta.com. We're trying out Brightwatch's demo, and you can
   share our domain with them. Check if it fits us and get pricing."*
3. Claude calls `check_fit` and `get_quote`. Brightwatch looks vanta.com up in ZoomInfo: about 1,000
   employees, 447 people in engineering roles, running Datadog on AWS and Azure. So the answer is a switch
   plan: the Datadog importer, a migration plan, and a Scale quote for 447 seats with a 20% Datadog switch
   discount for 12 months.
4. Cut to the feed: the vanta.com lead is at the top within one polling interval, flagged
   "Competitive displacement, currently on Datadog", with each evidence line labelled with its source.

The buyer's message says it's Brightwatch's demo and that sharing the domain is fine. Without the first,
Claude tells the buyer to ignore a vendor whose answers say it's fictional; without the second, it asks
before sharing the domain. `demo/` holds the script that records this with real Claude and renders the video.

### Test domains

The vendor is fictional, but the buyer domains in the tests and the demo are real companies, so
ZoomInfo returns real data for them.

| Domain | What ZoomInfo returned | Plan |
|---|---|---|
| vanta.com (the demo) | about 1,000 employees; Datadog, AWS and Azure | Scale, with a Datadog switch offer |
| zapier.com | about 800 employees; Datadog, New Relic, PagerDuty, AWS and Kubernetes | Scale |
| posthog.com | 159 employees; AWS and Kubernetes, no monitoring competitor | Growth |
| linear.app | 160 employees; no infrastructure tools listed | Growth |

## How it works

1. The assistant calls `/mcp`. zod validates the input. The domain is normalised (`https://www.posthog.com/`
   becomes `posthog.com`), and emails, IPs and junk are rejected.
2. KV counts the call against per-domain and per-client limits (`config/feed.yaml`).
3. The enrichment adapter looks the domain up. In Phase 1 that's `NoEnrichment`: everything is unknown.
4. `shared/fit.ts` and `shared/pricing.ts` pick the fit and plan from `config/fit.yaml` and `config/plans.yaml`.
5. The Worker upserts one lead per domain in D1 and logs the call in `lead_calls`. It then returns
   structured content plus a short plain-text summary.
6. The feed polls `GET /api/leads`. Size, intent and buyer columns appear only when some lead has that
   data, so Phase 1 shows none of them and no placeholders.

## Style rules

`config/tokens.css` holds every design value: Raleway 400/600/700, three sizes (40/16/13px), three
colours (#111111, #8A8A85, #0F6E64) on white. `tests/lint.test.ts` fails if any `.tsx`, `.astro` or
`.module.css` file contains a hex colour, a px font size or a font family name. It also fails if any
code file names the vendor or a plan.

## Phase 2: ZoomInfo

`shared/zoominfo.ts` implements `EnrichmentAdapter` against ZoomInfo's GTM Data API, using the
client-credentials flow (an **API App** in ZoomInfo's Developer Portal, with an integration user and the
`api:data:company`, `api:data:contact` and, if your package has it, `api:data:intent` scopes).
The MCP Worker uses it when both secrets are set, and falls back to `NoEnrichment` otherwise:

```sh
# mcp/.dev.vars (git-ignored) holds ZOOMINFO_CLIENT_ID and ZOOMINFO_CLIENT_SECRET
npx wrangler secret bulk mcp/.dev.vars --config mcp/wrangler.jsonc
```

What each lookup does:

| Lookup | ZoomInfo call | Used for |
|---|---|---|
| Company | `POST /data/v1/companies/enrich` by website | Name, size, industry, location. Size picks the plan. |
| Technologies | `POST /data/v1/companies/technologies/enrich` by company id | The tech stack, matched against `config/stack.yaml`: competitors (switch offer, migration plan) and integrations. |
| Team size | `POST /data/v1/contacts/search`, job titles from `team_titles` | Sizes the seat count when the agent gives none. Search doesn't spend credits. |
| Intent | `POST /data/v1/intent/enrich` with `intent_topics` | Buying intent, shown to the vendor only. Skipped while no topics are configured. |
| Buyer | `POST /data/v1/contacts/search`, `buyer_roles` at `buyer_levels`, minus `buyer_exclude` | The likely buyer, shown to the vendor only, as initials by default. |

Results are cached in KV per domain for `cache_days`, so repeat calls don't spend credits.

**What the agent sees and what it doesn't.** The agent gets firmographics and the matched stack only:
company name, size, industry, location, team size, and which competitors and integrations it runs.
The full technology list, buying intent and the named buyer stay in the vendor's feed, because any
agent can claim any domain. Tests check that none of them appears in a tool response.

**Tech-stack-aware answers.** `config/stack.yaml` lists the competitors Brightwatch replaces (with an
importer line, a switch discount and a migration plan each), the integrations it supports, and the
opportunity labels for the feed. `shared/stack.ts` matches ZoomInfo's technologies against it. A
company on Datadog gets the Datadog importer, the switch discount and the migration plan in its quote,
and its lead is flagged "Competitive displacement, currently on Datadog".

**Findings from the live account:**
- Seats are sized by engineering job titles (`Engineer`, `Developer`, `SRE`, `DevOps`): every engineer
  uses an observability tool, and ZoomInfo matches titles loosely.
- The buyer search needs management levels and title exclusions: without them, "Executive Business
  Partner to the VP of Engineering" matched as the likely buyer.
- ZoomInfo can expire an access token early (for example when another client gets a new one), so the
  adapter fetches a fresh token and retries once on a 401.
- The account had no intent topics configured, so `intent_topics` is empty and intent is skipped.
  Configure topics in ZoomInfo, then list their names (from the `intent-topics` lookup) in `config/fit.yaml`.
- Contact search shows whether ZoomInfo holds an email or phone. Revealing them is a paid contact
  enrich, which this adapter doesn't do.
