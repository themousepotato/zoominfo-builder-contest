// Builds the narration and timeline for the demo video from the real run's artifacts.
// Reads: run/turn1.jsonl (real Claude), run/prompts.json, run/feed-before.*, run/feed-after.*, run/trial.*,
// and the live feed API for the lead's facts. Writes narration.json, audio/*.wav, timeline.json, timeline.js.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const here = import.meta.dirname;
const run = join(here, "run");
const FEED = process.env.FEED ?? "https://queuewell-feed.navaneeths1998.workers.dev";
const DOMAIN = process.env.DOMAIN ?? "posthog.com";
const PAD = 0.5; // silence after each narration line, seconds

// ---- Real artifacts -------------------------------------------------------------------------
const transcript = readFileSync(join(run, "turn1.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const prompt = JSON.parse(readFileSync(join(run, "prompts.json"), "utf8"))[0];
const answer = transcript
	.filter((m) => m.type === "assistant")
	.flatMap((m) => m.message.content.filter((c) => c.type === "text").map((c) => c.text))
	.join("\n\n")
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
writeFileSync(join(here, "facts.json"), JSON.stringify({ company, intent, buyer: buyer ? { title: buyer.title } : null, quote, seatsBasis }, null, 1));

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
const spokenDomain = DOMAIN.replace(/\./g, " dot ");
const money = (n) => (Number.isInteger(n) ? n.toLocaleString("en-US") : n.toFixed(2));
const currencyWord = (c) => ({ USD: "dollars", EUR: "euros", GBP: "pounds" })[c] ?? c;

let wow;
if (company && quote) {
	const parts = [company.industry && company.industry.toLowerCase(), company.location && `based in ${company.location.split(",")[0]}`].filter(Boolean).join(", ");
	wow =
		`Here's the personal part. Queuewell looked ${spokenDomain} up in ZoomInfo. ` +
		`${company.name ?? spokenDomain}${parts ? `: ${parts}` : ""}` +
		`${company.employees ? `, about ${company.employees.toLocaleString("en-US")} employees` : ""}` +
		`${company.support_team ? `, with ${company.support_team} people in customer support` : ""}. ` +
		(seatsBasis === "support_team"
			? quote.minimum_applied
				? `So the quote is sized to their real support team. ${company.support_team} people, which the ${quote.min_seats}-seat ${quote.plan_name} minimum covers: ${money(quote.total)} ${currencyWord(quote.currency)} a month.`
				: `So instead of a generic plan minimum, it quoted the ${quote.plan_name} plan sized to their real support team: ${quote.seats_billed} seats, ${money(quote.total)} ${currencyWord(quote.currency)} a month.`
			: `So the quote fits the company: the ${quote.plan_name} plan, ${quote.seats_billed} seats, ${money(quote.total)} ${currencyWord(quote.currency)} a month.`);
} else {
	wow = `Queuewell answers with its real plan and price: the ${quote?.plan_name ?? "right"} plan, ${quote ? `${money(quote.total)} ${currencyWord(quote.currency)} a month` : ""}.`;
}
const zoominfoKnows = [
	intent && `${intent.level.toLowerCase()} buying intent on ${intent.topics[0]?.toLowerCase() ?? "help desk"} topics`,
	buyer && "the person most likely to buy",
].filter(Boolean);

const TYPE_LEAD = 0.9; // seconds before the buyer starts typing
const typing = typingTimes(prompt, 0, 7);
const typingDur = typing.at(-1);

const lines = [
	{ id: "hook", text: "Your next customer won't Google you. They'll ask an AI assistant. Gartner expects ninety percent of B-to-B buying to go through AI agents by 2028." },
	{ id: "g2a", text: "G2 found half of software buyers now start their research in an AI chatbot." },
	{ id: "g2b", text: "Sixty-nine percent switched vendors because of what a chatbot told them." },
	{ id: "g2c", text: "But sixty-four percent regularly get wrong recommendations. And the vendor never knows the buyer asked." },
	{ id: "title", text: "Agent Front Desk gives every vendor a front desk for AI agents." },
	{ id: "diagram", text: "The vendor publishes an M C P server. The buyer's assistant asks it directly for fit, plan and price. ZoomInfo turns the buyer's domain into a real company. And every question lands in the vendor's lead feed. Here it is for Queuewell, a fictional help desk vendor." },
	{ id: "ask", text: `Here's a buyer at a two-hundred person company. They ask Claude to check Queuewell's help desk and price it for their company, ${spokenDomain}. They need ticketing, live chat and a knowledge base, and they're happy to share their domain.`, minDur: TYPE_LEAD + typingDur + 0.7 },
	{ id: "calls", text: `Claude calls Queuewell's ${tools.map((t) => t.name.replace("_", " ")).join(", and ")} tools.` },
	{ id: "wow", text: wow },
	{ id: "feed", text: "On the other side, Queuewell's sales team has the lead feed open. The lead lands within seconds." },
	{ id: "evidence", text: `Every line says where it came from. What the agent claimed. What the pricing rules decided.${zoominfoKnows.length ? ` And what ZoomInfo knows, down to ${zoominfoKnows.join(", and ")}.` : " And what ZoomInfo knows about the company."}` },
	{ id: "trust", text: "Contacts and intent stay with the vendor. The agent only gets firmographics back, because any agent can claim any domain." },
	{ id: "trial", text: "And for the buyer, the next step is one click away." },
	{ id: "close", text: "Agent-led growth. The buyer's agent gets an accurate, personal answer. The vendor gets a ZoomInfo-enriched lead the moment the question is asked. That's Agent Front Desk." },
];
writeFileSync(join(here, "narration.json"), JSON.stringify(lines.map(({ id, text }) => ({ id, text })), null, 1));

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

push({
	...span("hook", "g2a"),
	type: "stats",
	items: [{ value: "90%", label: "of B2B buying will go through AI agents by 2028", at: 0.3, accent: true }],
	source: "Gartner, Top Strategic Predictions for 2026 and Beyond, October 2025",
});
const g2 = push({ ...span("g2a", "title"), type: "stats", items: [], source: "G2, The Answer Economy, April 2026 · survey of 1,076 B2B software buyers" });
g2.items.push(
	{ value: "51%", label: "start software research in an AI chatbot", was: "up from 29% a year earlier", at: rel(g2, "g2a", 0.4) },
	{ value: "69%", label: "chose a different vendor because of a chatbot", at: rel(g2, "g2b", 0.1) },
	{ value: "64%", label: "often get inaccurate AI recommendations", at: rel(g2, "g2c", 0.2), accent: true },
);
push({ ...span("title", "diagram"), type: "title", title: "Agent <span>Front Desk</span>" });

const diagram = push({
	...span("diagram", "ask"),
	type: "diagram",
	nodes: [
		{ id: "assistant", label: "Buyer's AI assistant", sub: "Claude", x: 330, y: 400, w: 460 },
		{ id: "mcp", label: "Queuewell MCP server", sub: "fit · plan · price", x: 960, y: 400, w: 500, accent: true },
		{ id: "zi", label: "ZoomInfo", sub: "company · contacts · intent", x: 1590, y: 400, w: 420 },
		{ id: "feed", label: "Vendor lead feed", sub: "every question, as a lead", x: 960, y: 800, w: 500 },
	],
	arrows: [{ from: "assistant", to: "mcp" }, { from: "mcp", to: "zi" }, { from: "mcp", to: "feed" }],
});
{
	const d = durations.diagram;
	Object.assign(diagram.nodes[0], { at: 0.3 });
	Object.assign(diagram.nodes[1], { at: 0.3 + d * 0.08 });
	Object.assign(diagram.arrows[0], { at: 0.3 + d * 0.2 });
	Object.assign(diagram.nodes[2], { at: 0.3 + d * 0.38 });
	Object.assign(diagram.arrows[1], { at: 0.3 + d * 0.38 });
	Object.assign(diagram.nodes[3], { at: 0.3 + d * 0.6 });
	Object.assign(diagram.arrows[2], { at: 0.3 + d * 0.6 });
}

// Terminal: the buyer types the real prompt, Claude Code calls the real tools and streams the real answer.
const TWIN = { x: 340, y: 60, w: 1240, h: 960 };
// The lower part of the terminal, where new output appears.
const termBottom = { x: TWIN.x, y: TWIN.y + TWIN.h - 700, w: TWIN.w, h: 700 };
const term = push({ ...span("ask", "feed"), type: "terminal", window: TWIN, tab: "posthog — claude", cwd: "~/posthog  ❯ claude", prompt, highlights: [], focus: [] });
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
	answerLines.find((l) => /zoominfo/i.test(l)) ??
	answerLines.find((l) => company?.support_team && new RegExp(`\\b${company.support_team}\\b`).test(l)) ??
	answerLines[0];
const wowText = wowLine.slice(0, 60);
const wowShownAt = term.answerAt + Math.max(0, answer.replace(/[*_`]/g, "").indexOf(wowText.slice(0, 20))) / term.answerCps + 0.6;
term.highlights.push({ id: "wow", text: wowText, on: wowShownAt + 0.4 });
term.focus.push(
	{ at: 0, target: "full" },
	{ at: typeStart - 0.4, target: ".input", zoom: 1.4 },
	{ at: term.tools[0].at - 0.3, target: ".calls", zoom: 1.4 },
	{ at: term.answerAt + 0.2, rect: termBottom, fit: true, pad: 30 },
	{ at: wowShownAt + 0.2, target: '[data-h="wow"]', fit: true, pad: 60, maxZoom: 1.5 },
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
