// Builds the narration and timeline for the demo video from the real run's artifacts.
// Reads: run/turn1.jsonl (real Claude), run/prompts.json, run/feed-before.*, run/feed-after.*, run/trial.*,
// and the live feed API for the lead's facts. Writes narration.json, audio/*.wav, timeline.json, timeline.js.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { matchStack } from "../shared/stack.ts";

const here = import.meta.dirname;
const run = join(here, "run");
const FEED = process.env.FEED ?? "https://brightwatch-feed.navaneeths1998.workers.dev";
const DOMAIN = process.env.DOMAIN ?? "vanta.com";
const cfg = JSON.parse(readFileSync(join(here, "..", "shared", "generated", "config.json"), "utf8"));
const VENDOR = cfg.vendor.name;
const MCP_NAME = VENDOR.toLowerCase();
const PAD = 0.5; // silence after each narration line, seconds

// ---- Real artifacts -------------------------------------------------------------------------
const transcript = readFileSync(join(run, "turn1.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const prompt = JSON.parse(readFileSync(join(run, "prompts.json"), "utf8"))[0];
// Claude's final answer: the last text it wrote, after the tool calls.
const answer = transcript
	.filter((m) => m.type === "assistant")
	.flatMap((m) => m.message.content.filter((c) => c.type === "text").map((c) => c.text))
	.at(-1)
	.trim();
const results = new Map(
	transcript
		.filter((m) => m.type === "user")
		.flatMap((m) => (Array.isArray(m.message.content) ? m.message.content : []))
		.filter((c) => c.type === "tool_result")
		.map((c) => [c.tool_use_id, Array.isArray(c.content) ? c.content.map((x) => x.text ?? "").join("") : String(c.content)]),
);
const tools = transcript
	.filter((m) => m.type === "assistant")
	.flatMap((m) => m.message.content.filter((c) => c.type === "tool_use" && c.name.startsWith("mcp__")))
	.map((c) => ({
		name: c.name.replace(/^mcp__\w+__/, ""),
		args: Object.entries(c.input).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", "),
		result: (results.get(c.id) ?? "").replace(/\s+/g, " ").slice(0, 160),
	}));

const api = await (await fetch(`${FEED}/api/leads`, { cache: "no-store" })).json();
const lead = api.leads.find((l) => l.domain === DOMAIN);
if (!lead) throw new Error(`no lead for ${DOMAIN} in the feed`);
const quoteCall = lead.calls.find((c) => c.tool === "get_quote");
const quote = quoteCall?.response.structured.quotes?.[0];
const company = lead.enrichment.company.status === "known" ? lead.enrichment.company.value : null;
const intent = lead.enrichment.intent.status === "known" ? lead.enrichment.intent.value : null;
const buyer = lead.enrichment.buyer.status === "known" ? lead.enrichment.buyer.value : null;
const seatsBasis = quoteCall?.response.structured.seats_basis;
writeFileSync(join(here, "facts.json"), JSON.stringify({ company: company && { ...company, technologies: company.technologies?.length ?? null }, intent, buyer: buyer ? { title: buyer.title } : null, quote, seatsBasis }, null, 1));

const rects = (name) => JSON.parse(readFileSync(join(run, `${name}.json`), "utf8"));
const before = rects("feed-before");
const after = rects("feed-after");
const trial = rects("trial");

// ---- Human typing -----------------------------------------------------------------------------
/** Seeded random, so every render types identically. */
function rng(seed) {
	return () => {
		seed |= 0;
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
/** Key times for typing `text` starting at `start`: a quick typist, slower around punctuation, with small hesitations. */
function typingTimes(text, start, seed, cps = 21) {
	const r = rng(seed);
	const times = [];
	let t = start;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		let d = (1 / cps) * (0.55 + r() * 0.9);
		if (ch === " ") d *= 1.25;
		if (/[.,;:]/.test(text[i - 1] ?? "")) d += 0.12 + r() * 0.18;
		if (r() < 0.025) d += 0.25 + r() * 0.35; // a short think
		t += d;
		times.push(+t.toFixed(3));
	}
	return times;
}

// ---- Narration ------------------------------------------------------------------------------
const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
/** 16092 -> "sixteen thousand ninety-two". Whole numbers below a billion. */
function words(n) {
	if (n < 20) return ONES[n];
	if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "");
	if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${words(n % 100)}` : ""}`;
	for (const [size, name] of [[1e6, "million"], [1e3, "thousand"]]) {
		if (n >= size) return `${words(Math.floor(n / size))} ${name}${n % size ? ` ${words(n % size)}` : ""}`;
	}
	return String(n);
}
/** Spells out numbers so the voice reads them naturally: years, prices with cents, percentages, counts. */
function spoken(text) {
	return text
		.replace(/\b(19|20)(\d{2})\b(?![,.]\d)/g, (_, a, b) => `${words(Number(a))} ${b === "00" ? "hundred" : Number(b) < 10 ? `oh ${words(Number(b))}` : words(Number(b))}`)
		.replace(/(\d[\d,]*)\.(\d{2}) dollars/g, (_, d, c) => `${words(Number(d.replace(/,/g, "")))} dollars and ${words(Number(c))} cents`)
		.replace(/(\d+(?:\.\d+)?)%/g, (_, d) => `${d} percent`)
		.replace(/\d[\d,]*(?:\.\d+)?/g, (m) => {
			const [whole, frac] = m.replace(/,/g, "").split(".");
			return words(Number(whole)) + (frac ? ` point ${[...frac].map((c) => ONES[Number(c)]).join(" ")}` : "");
		});
}

const spokenDomain = DOMAIN.replace(/\./g, " dot ");
const money = (n) => (Number.isInteger(n) ? n.toLocaleString("en-US") : n.toFixed(2));
const currencyWord = (c) => ({ USD: "dollars", EUR: "euros", GBP: "pounds" })[c] ?? c;

const stack = matchStack(company?.technologies ?? null, cfg.stack);
const competitor = stack.competitors[0];
const offer = quoteCall?.response.structured.switch_offer;
const spokenList = (xs) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
let wow;
if (company && competitor && offer) {
	const where = stack.integrations.length ? ` on ${spokenList(stack.integrations.map((i) => i.name))}` : "";
	wow =
		`Here's the personal part. ${VENDOR} looked ${spokenDomain} up in ZoomInfo. ` +
		`${company.name ?? spokenDomain}${company.employees ? `, about ${company.employees.toLocaleString("en-US")} employees` : ""}, running ${competitor.name}${where}. ` +
		`So the answer isn't a generic price list. It's a switch plan. The ${competitor.name} importer moves their dashboards and monitors across in a day, there's a step-by-step migration plan, ` +
		`and the quote comes with a ${competitor.name} switch discount: ${money(offer.discounted_total)} ${currencyWord(quote.currency)} a month instead of ${money(offer.total)} ${currencyWord(quote.currency)}.`;
} else if (company && quote) {
	wow = `Here's the personal part. ${VENDOR} looked ${spokenDomain} up in ZoomInfo, and priced the ${quote.plan_name} plan for ${company.name ?? spokenDomain}: ${money(quote.total)} ${currencyWord(quote.currency)} a month.`;
} else {
	wow = `${VENDOR} answers with its real plan and price${quote ? `: ${money(quote.total)} ${currencyWord(quote.currency)} a month` : ""}.`;
}
const zoominfoKnows = [
	competitor && `they run ${competitor.name} today. That's a competitive displacement, flagged before anyone from sales says hello`,
	intent && `${intent.level.toLowerCase()} buying intent on ${intent.topics[0]?.toLowerCase()}`,
	buyer && "and who's likely to buy",
].filter(Boolean);

const TYPE_LEAD = 0.9; // seconds before the buyer starts typing
const typing = typingTimes(prompt, 0, 7);
const typingDur = typing.at(-1);

const lines = [
	{ id: "hookA", text: "Software buyers have a new first stop: their AI agent. Half of them now start their research in an AI chatbot." },
	{ id: "hookB", text: "And Gartner expects ninety percent of B-to-B buying to go through AI agents by 2028." },
	{ id: "flow1", text: "Agent Front Desk gives vendors a front door for those agents. Instead of guessing from old web pages, the buyer's agent asks the vendor directly." },
	{ id: "flow2", text: "The vendor looks the company up in ZoomInfo, and learns its size and the tools it already runs." },
	{ id: "flow3", text: `So the agent gets an answer written for that company, and the vendor's sales team gets the lead. Here it is for ${VENDOR}, a fictional observability vendor.` },
	{ id: "ask", text: `Here's an engineer asking Claude to find an observability tool for their company, ${spokenDomain}. They're trying ${VENDOR}'s demo, and they're happy to share the domain.`, minDur: TYPE_LEAD + typingDur + 0.7 },
	{ id: "calls", text: `Claude calls ${VENDOR}'s ${tools.map((t) => t.name.replace("_", " ")).join(", and ")} tools.` },
	{ id: "wow", text: wow },
	{ id: "feed", text: `On the other side, ${VENDOR}'s sales team has the lead feed open. The lead lands within seconds.` },
	{ id: "evidence", text: `Every line says where it came from. What the agent claimed. What the pricing rules decided.${zoominfoKnows.length ? ` And what ZoomInfo knows: ${zoominfoKnows.join(". ")}.` : " And what ZoomInfo knows about the company."}` },
	{ id: "trust", text: "Contacts stay with the vendor. The agent only gets firmographics and the parts of the stack that matter, because any agent can claim any domain." },
	{ id: "trial", text: "And for the buyer, the next step is one click away." },
	{ id: "close", text: "Agent-led growth. The buyer's agent gets an accurate, personal answer. The vendor gets a ZoomInfo-enriched lead the moment the question is asked. That's Agent Front Desk." },
];
writeFileSync(join(here, "narration.json"), JSON.stringify(lines.map(({ id, text }) => ({ id, text: spoken(text) })), null, 1));

if (!process.env.SKIP_TTS) {
	execFileSync(join(here, "tts-venv/bin/python"), ["-I", join(here, "tts.py"), join(here, "narration.json"), join(here, "audio"), process.env.VOICE ?? "af_heart", process.env.SPEED ?? "1.0"], { stdio: "inherit" });
}
const durations = JSON.parse(readFileSync(join(here, "audio", "durations.json"), "utf8"));

// ---- Timeline -------------------------------------------------------------------------------
let clock = 0.4;
const beats = {};
for (const l of lines) {
	beats[l.id] = { start: clock, dur: durations[l.id] };
	clock += Math.max(durations[l.id] + PAD, l.minDur ?? 0);
}
const end = clock + 0.8;
const span = (a, b) => ({ start: beats[a].start - 0.4, end: b === null ? end : beats[b].start - 0.4 });
const rel = (scene, id, offset = 0) => beats[id].start - scene.start + offset;
const scenes = [];
const push = (s) => (scenes.push(s), s);
const union = (rs) => {
	const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y));
	return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y };
};

// Agents are now the first stop: two numbers, each shown as it's spoken.
const intro = push({
	...span("hookA", "flow1"),
	type: "stats",
	items: [],
	source: "G2, The Answer Economy, April 2026 (1,076 B2B software buyers) · Gartner, Top Strategic Predictions for 2026 and Beyond",
});
intro.items.push(
	{ value: "51%", label: "of software buyers start research in an AI chatbot", at: rel(intro, "hookA", durations.hookA * 0.55) },
	{ value: "90%", label: "of B2B buying will go through AI agents by 2028", at: rel(intro, "hookB", 0.4), accent: true },
);

// How it works: the real messages of this run, numbered, each drawn as the narration reaches it.
const flow = push({
	...span("flow1", "ask"),
	type: "flow",
	title: "Agent <span>Front Desk</span>",
	nodes: [
		{ id: "agent", label: "Buyer's AI agent", role: "the buyer's AI", x: 270, y: 520, w: 400, at: 0.2 },
		{ id: "vendor", label: VENDOR, role: "the vendor's MCP server", x: 960, y: 520, w: 420, accent: true, at: 0.5 },
		{ id: "zi", label: "ZoomInfo", role: "company data", x: 1650, y: 520, w: 400 },
		{ id: "feed", label: "Lead feed", role: "the vendor's sales team", x: 960, y: 900, w: 420, at: 0.5 },
	],
	messages: [],
});
// ZoomInfo appears when the narration gets to it.
flow.nodes[2].at = rel(flow, "flow2", 0);
const ziFacts = [
	company?.name,
	company?.employees && `${company.employees.toLocaleString("en-US")} employees`,
	stack.competitors.length || stack.integrations.length
		? `runs ${[...stack.competitors, ...stack.integrations].slice(0, 2).map((t) => t.name).join(", ")}`
		: null,
].filter(Boolean);
flow.messages.push(
	{ from: "agent", to: "vendor", lane: -40, labelDy: -72, text: `${DOMAIN} · needs an observability tool`, at: rel(flow, "flow1", durations.flow1 * 0.55) },
	{ from: "vendor", to: "zi", lane: -40, labelDy: -72, text: `Who is ${DOMAIN}?`, at: rel(flow, "flow2", 0.3) },
	{ from: "zi", to: "vendor", lane: 40, labelDy: 72, text: ziFacts.join(" · "), at: rel(flow, "flow2", durations.flow2 * 0.5) },
	{ from: "vendor", to: "agent", lane: 40, labelDy: 72, text: competitor ? `${competitor.name} switch plan + quote` : "Plan and quote for this company", at: rel(flow, "flow3", 0.3) },
	{ from: "vendor", to: "feed", lane: 0, labelDx: 0, labelDy: 0, text: `New lead: ${company?.name ?? DOMAIN}${competitor ? `, on ${competitor.name}` : ""}`, at: rel(flow, "flow3", durations.flow3 * 0.38) },
);

// Terminal: the buyer types the real prompt, Claude Code calls the real tools and streams the real answer.
const TWIN = { x: 340, y: 60, w: 1240, h: 960 };
// The lower part of the terminal, where new output appears.
const termBottom = { x: TWIN.x, y: TWIN.y + TWIN.h - 700, w: TWIN.w, h: 700 };
const term = push({ ...span("ask", "feed"), type: "terminal", window: TWIN, tab: "infra — claude", cwd: "~/infra  ❯ claude", mcpName: MCP_NAME, vendor: VENDOR, prompt, highlights: [], focus: [] });
const typeStart = rel(term, "ask", TYPE_LEAD);
term.typing = typing.map((t) => +(t + typeStart).toFixed(3));
term.submitAt = typeStart + typingDur + 0.45;
term.tools = tools.map((t, i) => {
	const at = Math.max(term.submitAt + 1.6, rel(term, "calls", 0.6)) + i * 2.2;
	return { ...t, at, doneAt: at + 1.3 };
});
term.answerAt = Math.max(term.tools.at(-1).doneAt + 0.8, rel(term, "wow", 0));
term.answerCps = 95;
term.answerDoneAt = term.answerAt + answer.length / term.answerCps + 0.3;
term.answer = answer;
const answerLines = answer.split(/\n+/).map((l) => l.replace(/[*_`#>|-]+/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
const wowLine =
	(competitor && answerLines.find((l) => l.includes(competitor.name) && /\d/.test(l))) ??
	(competitor && answerLines.find((l) => l.includes(competitor.name))) ??
	answerLines.find((l) => /zoominfo/i.test(l)) ??
	answerLines.find((l) => company?.team_size && new RegExp(`\\b${company.team_size}\\b`).test(l)) ??
	answerLines[0];
const wowText = wowLine.slice(0, 60);
const wowShownAt = term.answerAt + Math.max(0, answer.replace(/[*_`]/g, "").indexOf(wowText.slice(0, 20))) / term.answerCps + 0.6;
term.highlights.push({ id: "wow", text: wowText, on: wowShownAt + 0.4 });
// The switch offer, highlighted when the narration reaches the discount.
const offerLine = competitor && answerLines.find((l) => /switch|discount/i.test(l) && l.includes(competitor.name) && l !== wowLine);
const offerText = offerLine?.slice(0, 40);
const offerAt = Math.max(
	offerText ? term.answerAt + Math.max(0, answer.replace(/[*_`|]/g, "").indexOf(offerText.slice(0, 15))) / term.answerCps + 0.6 : 0,
	rel(term, "wow", durations.wow * 0.62),
);
if (offerText) term.highlights.push({ id: "offer", text: offerText, on: offerAt });
term.focus.push(
	{ at: 0, target: "full" },
	{ at: typeStart - 0.4, target: ".input", zoom: 1.4 },
	{ at: term.tools[0].at - 0.3, target: ".calls", zoom: 1.4 },
	{ at: term.answerAt + 0.2, rect: termBottom, fit: true, pad: 30 },
	{ at: wowShownAt + 0.2, target: '[data-h="wow"]', fit: true, pad: 60, maxZoom: 1.5 },
	...(offerText ? [{ at: offerAt - 0.2, target: '[data-h="offer"]', fit: true, pad: 160, maxZoom: 1.5 }] : []),
	{ at: term.answerDoneAt + 0.3, target: "full", dur: 1.4 },
);

// Feed in a browser: it's open, the lead arrives on the next poll, the rep clicks it and scrolls the evidence.
const WIN = { x: 100, y: 46, w: 1720, h: 988 };
const k = WIN.w / 1920;
const visible = (WIN.h - 56) / k;
const feedHeight = Math.max(before.height, after.height);
const row = after.rows.find((r) => r.text.includes(DOMAIN)) ?? after.rows[0];
const evidence = (re) => after.blocks.filter((b) => re.test(b.text)).map((b) => b.rect);
const agentBlocks = evidence(/Stated by the agent$/);
const ruleBlocks = evidence(/from config$/);
const ziBlocks = evidence(/ZoomInfo$/);
const panel = after.panel[0].rect;
const evScroll = Math.max(0, Math.min(feedHeight - visible, (agentBlocks[0]?.y ?? panel.y) - 140));
const feed = push({
	...span("feed", "trial"),
	type: "browser",
	url: `${FEED}/`,
	window: WIN,
	page: { width: 1920, height: feedHeight },
	images: [{ src: "run/feed-before.png", at: 0 }],
	rings: [],
	cursor: [],
	scroll: [],
	focus: [],
});
const fRel = (id, o = 0) => rel(feed, id, o);
const arrives = fRel("feed", 2.6);
feed.images.push({ src: "run/feed-after.png", at: arrives });
const rowCenter = { x: row.rect.x + 260, y: row.rect.y + row.rect.h / 2 };
feed.cursor.push(
	{ at: 0, x: 1100, y: 720 },
	{ at: 0.6, x: 980, y: 620, dur: 1.2 },
	{ at: arrives + 0.9, x: rowCenter.x, y: rowCenter.y, dur: 1.0, click: true },
	{ at: fRel("evidence", 0), x: panel.x + 200, y: evScroll + 420, dur: 1.0 },
	{ at: fRel("evidence", durations.evidence * 0.55), x: panel.x + 220, y: (ziBlocks[0]?.y ?? panel.y) + 30, dur: 1.2 },
);
feed.rings.push({ ...row.rect, on: arrives + 0.3, off: fRel("evidence", 0) });
feed.scroll.push({ at: 0, y: 0 }, { at: fRel("evidence", 0.3), y: evScroll, dur: 1.6 });
feed.focus.push(
	{ at: 0, target: "full" },
	{ at: arrives + 0.4, rect: union([row.rect, after.headline[0].rect]), fit: true, pad: 50, maxZoom: 1.6 },
	{ at: fRel("evidence", 0.4), rect: union(agentBlocks.length ? agentBlocks : [panel]), fit: true, maxZoom: 2.0, dur: 1.6 },
	{ at: fRel("evidence", durations.evidence * 0.3), rect: union(ruleBlocks.length ? ruleBlocks : [panel]), fit: true, maxZoom: 2.0 },
);
if (ziBlocks.length) {
	const zr = union(ziBlocks);
	feed.focus.push({ at: fRel("evidence", durations.evidence * 0.55), rect: zr, fit: true, maxZoom: 1.9 });
	feed.rings.push({ ...zr, on: fRel("trust", 0.3) });
	feed.focus.push({ at: fRel("trust", 0.2), rect: zr, fit: true, pad: 90, maxZoom: 1.6 });
}

// Trial page opens in a new tab.
const tr = push({
	...span("trial", "close"),
	type: "browser",
	url: `${FEED}/trial`,
	window: WIN,
	page: { width: 1920, height: Math.max(trial.height, 1080) },
	images: [{ src: "run/trial.png", at: 0 }],
	loadAt: 0.7,
	cursor: [],
	focus: [],
});
const growthRow = { x: 40, y: (trial.tables[0]?.rect.y ?? 175) + 60, w: 1000, h: 60 };
tr.cursor.push({ at: 0.2, x: 1500, y: 500 }, { at: 1.2, x: growthRow.x + 120, y: growthRow.y + 40, dur: 1.2 });
tr.focus.push({ at: 0, target: "full" }, { at: 1.0, rect: { x: 0, y: 0, w: 1300, h: 560 }, fit: true, pad: 20, maxZoom: 1.5, dur: 1.6 });

push({ ...span("close", null), type: "title", title: "Agent <span>Front Desk</span>", subtitle: "An MCP front desk for vendors, enriched by ZoomInfo" });

const timeline = { fps: 30, width: 1920, height: 1080, duration: end, beats, scenes };
writeFileSync(join(here, "timeline.json"), JSON.stringify(timeline, null, 1));
writeFileSync(join(here, "timeline.js"), `window.TIMELINE = ${JSON.stringify(timeline)};\n`);
console.log(`timeline: ${end.toFixed(1)}s, ${scenes.length} scenes; typing ${typingDur.toFixed(1)}s`);
console.log("wow line:", wow);
