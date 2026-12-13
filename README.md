# Agent Front Desk

**AI agents now shop for software for your buyers. Agent Front Desk lets them ask you directly. You
answer with a quote built for that buyer's company, and you get the lead the moment they ask.**

## The difference, in one example

An engineer asks Claude: *"Find an observability tool for us at vanta.com."*

**Today**, Claude pieces an answer together from your website, review sites and old pricing pages.
It might be right. You never find out anyone asked.

**With Agent Front Desk**, Claude asks the vendor directly (in the demo, Brightwatch, a fictional
observability vendor). Brightwatch looks vanta.com up in ZoomInfo and sees about 1,000 employees and 447
engineers, running **Datadog** on AWS and Azure. So the buyer gets an answer written for Vanta:

> Scale plan, 447 engineer seats: $20,115 a month.
> Datadog switch offer, 20% off for 12 months: **$16,092 a month**.
> The Datadog importer moves dashboards, monitors and alerts across in a day.
> Migration plan: connect AWS and import on day 1, run both side by side in week 1, switch over in week 2.

Seconds later, Brightwatch's sales team sees the lead in its feed:

> **vanta.com** · Scale · Competitive displacement, currently on Datadog
> Likely buyer: Vice President, Engineering · Offer made: 20% off for 12 months to switch from Datadog

That's a real run: real Claude and real ZoomInfo data. Only the vendor and its prices are made up.
Watch it in [`demo/agent-front-desk-demo.mp4`](demo/agent-front-desk-demo.mp4) (2 minutes).

## Why now

- **51%** of B2B software buyers now start their research in an AI chatbot, up from 29% a year earlier.
  ([G2, The Answer Economy, April 2026](https://www.prnewswire.com/news-releases/new-g2-research-half-of-b2b-software-buyers-now-start-their-research-with-ai-chatbots-302742807.html))
- **64%** of them often or very often get inaccurate AI recommendations. (Same G2 survey)
- **90%** of B2B buying will go through AI agents by 2028.
  ([Gartner, October 2025](https://www.gartner.com/en/newsroom/press-releases/2025-10-21-gartner-unveils-top-predictions-for-it-organizations-and-users-in-2026-and-beyond))

## Try it in Claude

The demo is live.

1. In Claude, open **Settings → Connectors → Add custom connector**.
2. Name it `Brightwatch` and paste `https://brightwatch-mcp.navaneeths1998.workers.dev/mcp`. Leave OAuth empty.
3. Open the lead feed in another tab: https://brightwatch-feed.navaneeths1998.workers.dev
4. In a chat with the connector turned on, ask:
   > Find an observability tool for us at vanta.com. We're trying out Brightwatch's demo, and you can
   > share our domain with them. Check if it fits us and get pricing.
5. Watch the lead appear in the feed within 5 seconds.

Try other real companies too. ZoomInfo returns different stacks, so the answers differ:

| Domain | What ZoomInfo shows | What Brightwatch answers |
|---|---|---|
| vanta.com | about 1,000 employees; Datadog, AWS, Azure | Scale plan with a Datadog switch offer |
| zapier.com | about 800 employees; Datadog, New Relic, PagerDuty, AWS, Kubernetes | Scale plan with a switch offer |
| posthog.com | 159 employees; AWS, Kubernetes, no monitoring tool | Growth plan, no switch offer |

Why the prompt says "Brightwatch's demo" and "you can share our domain": every Brightwatch answer
says it's a fictional vendor, so without the first part Claude rightly tells the buyer to ignore it.
Without the second, Claude asks permission before sharing the company's domain. That's by design.

## How it works

1. **The buyer's agent asks the vendor.** Claude (or any MCP client) calls the vendor's MCP server with
   the need and the buyer's company domain. Both tool descriptions tell the agent the domain will be shared.
2. **The vendor asks ZoomInfo.** Who is this company, how big is it, how many engineers does it have,
   what does it run, and who is likely to buy?
3. **The answer is built for that company.** The plan follows company size, the seats follow team size,
   and the stack decides the offer: a switch discount and migration plan if they run a competitor,
   and the integrations that matter to them.
4. **The agent gets the answer** as structured data plus a short summary it can show the buyer.
5. **The vendor gets the lead** in a live feed. Every fact is labelled with where it came from: what the
   agent said, what the pricing rules decided, or what ZoomInfo knows.

## What the agent sees, and what stays with you

Any agent can claim any domain, so the server shares only what's safe to give a stranger:

| The buyer's agent gets | Only the vendor sees |
|---|---|
| Company name, size, industry, location | The full technology list |
| Team size, used for the seat count | The likely buyer (initials and title, by default) |
| The competitors and integrations that matter here | Buying intent signals |
| Plan, price, switch offer, migration plan | Who asked, when, and through which assistant |

Tests check that the buyer's name, intent and the full stack never appear in a tool response.

## Make it yours

Everything a vendor would change lives in `config/`, validated at build time. A bad file stops the
build and names the problem.

| File | What it holds |
|---|---|
| `vendor.yaml` | Name, category, description, disclaimer, next-step link |
| `plans.yaml` | Plans by company size, per-seat price, minimum seats, features |
| `fit.yaml` | Needs you cover and don't, ZoomInfo lookups (team titles, buyer roles, intent topics) |
| `stack.yaml` | Competitors you replace (importer, switch discount, migration plan), integrations, feed labels |
| `tools.yaml` | What the agent reads: tool names, descriptions, the consent sentence, answer wording |
| `copy.yaml` | Every string in the lead feed |
| `feed.yaml` | Polling interval, rate limits, whether to mask buyer names |
| `tokens.css` | The feed's design: one font, three sizes, three colours |

To sell a different product, edit these files. No code changes needed.

## Set it up

You need Node 22+, a Cloudflare account and (for enrichment) a ZoomInfo API app.

**Run locally**

```sh
npm install
npm test               # 122 tests
npm run db:migrate     # local database
npm run dev:mcp        # MCP server at http://localhost:8787/mcp
npm run dev:web        # lead feed at http://localhost:8788
```

**Deploy to Cloudflare**

```sh
npx wrangler login
npx wrangler d1 create afd-leads              # put the id in mcp/wrangler.jsonc and web/wrangler.jsonc
npx wrangler kv namespace create RATE_LIMIT   # put the id in mcp/wrangler.jsonc
npm run db:migrate:remote
npm run deploy:web     # note the feed URL, set it as FEED_URL in mcp/wrangler.jsonc
npm run deploy:mcp
```

**Connect ZoomInfo**

1. In ZoomInfo's Developer Portal, create an **API App** with the **Client Credentials** flow and an
   integration user. Scopes: `api:data:company` and `api:data:contact`, plus `api:data:intent` if your
   package includes intent. The form requires a redirect URI the flow never uses; any URL you own works.
2. Put the keys in `mcp/.dev.vars` (git-ignored):
   ```
   ZOOMINFO_CLIENT_ID=...
   ZOOMINFO_CLIENT_SECRET=...
   ```
3. Upload them: `npx wrangler secret bulk mcp/.dev.vars --config mcp/wrangler.jsonc`

Without keys, everything still works. Answers just aren't personalised.

## Honest limits

- **The domain is unverified.** Any agent can claim any domain. It's stored and shown as "stated by
  the agent", and the agent only ever gets firmographics back.
- **Agents don't find vendor servers on their own yet.** Today a buyer adds the server as a connector.
- **The feed has no login.** Put it behind Cloudflare Access before it holds real leads.
- **ZoomInfo data is an estimate.** Team sizes come from job titles, so a seat count is a starting point,
  and the answer says so.
- **Brightwatch is fictional.** Its plans, prices and offers are invented, and every answer says so.

## Under the hood

- **MCP server** (`mcp/`): a Cloudflare Worker using `createMcpHandler` from Cloudflare's `agents` package
  with MCP SDK v2, over Streamable HTTP at `/mcp`. Cloudflare's docs mark `McpAgent` as deprecated for new
  servers, and the stateless handler needs no sessions because leads live in D1.
- **Lead feed** (`web/`): Astro 7 with one Solid island that polls `GET /api/leads`.
  `@astrojs/cloudflare` is pinned to 14.4.11, the last version that runs on Wrangler.
- **Shared logic** (`shared/`): pure, tested TypeScript for fit, pricing, stack matching, domain parsing,
  rate limits, lead storage and the ZoomInfo adapter. Results are cached per domain for 30 days, so repeat
  questions don't spend ZoomInfo credits.
- **Storage:** D1 for leads, KV for rate limits and the ZoomInfo cache.
- **Validation:** zod for every config file, tool input, database row and API response.
- **Demo video** (`demo/`): `run-demo.sh` records real Claude against the live server, captures the
  feed, writes the narration from the real numbers, voices it and renders the video.

Lessons from the live ZoomInfo account, kept in the code:
- Seat counts use engineering job titles, because every engineer uses an observability tool.
- The buyer search filters by management level and excludes assistant titles. Without that,
  "Executive Business Partner to the VP of Engineering" came back as the likely buyer.
- ZoomInfo can expire an access token early, so the adapter gets a fresh one and retries once.
- Intent needs topics set up in your ZoomInfo account first; until then it's skipped.
