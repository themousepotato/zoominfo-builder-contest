import { createMemo, createSignal, For, onCleanup, onSettled, Show } from "solid-js";
import { config } from "../../../shared/config.ts";
import { LeadsResponseSchema, type LeadView, type LeadsResponse } from "../../../shared/leads.ts";
import { matchStack, opportunityLabel } from "../../../shared/stack.ts";
import { fill, shorten } from "../../../shared/template.ts";
import styles from "./LeadFeed.module.css";

const { copy, vendor, feed } = config;
type Call = LeadView["calls"][number];

function formatTime(ms: number) {
	const d = new Date(ms);
	const sameDay = d.toDateString() === new Date().toDateString();
	return new Intl.DateTimeFormat(undefined, sameDay ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" }).format(d);
}

// Enrichment values in display form, or null when the adapter didn't know.
function sizeOf(l: LeadView) {
	const c = l.enrichment.company;
	return c.status === "known" && c.value.employees !== null ? fill(copy.values.size, { n: c.value.employees }) : null;
}
/** The competitive situation from the company's stack, or null when the stack is unknown. */
function opportunityOf(l: LeadView) {
	const c = l.enrichment.company;
	if (c.status !== "known") return null;
	return opportunityLabel(matchStack(c.value.technologies, config.stack), config.stack, config.fit.words.and);
}
function intentOf(l: LeadView) {
	const i = l.enrichment.intent;
	return i.status === "known" ? fill(copy.values.intent, { level: i.value.level, topics: i.value.topics.join(", ") }) : null;
}
/** "Sam Lee" becomes "S. L." when the feed masks buyer names. */
function displayName(name: string) {
	if (!feed.mask_buyer_names) return name;
	return name
		.split(/\s+/)
		.filter(Boolean)
		.map((part) => `${part[0].toUpperCase()}.`)
		.join(" ");
}

function buyerOf(l: LeadView) {
	const b = l.enrichment.buyer;
	return b.status === "known" ? fill(copy.values.buyer, { name: displayName(b.value.name), title: b.value.title }) : null;
}

type Evidence = { text: string; source: string };

function evidenceFor(lead: LeadView): Evidence[] {
	const latest: Call | undefined = lead.calls[0];
	const e = copy.evidence;
	const s = copy.sources;
	const lines: Evidence[] = [
		{ text: fill(e.domain, { value: lead.domain }), source: s.agent },
		{ text: fill(e.need, { value: lead.need }), source: s.agent },
	];
	if (latest?.request.seats) lines.push({ text: fill(e.seats, { value: latest.request.seats }), source: s.agent });
	if (latest?.request.plan) lines.push({ text: fill(e.plan_asked, { value: latest.request.plan }), source: s.agent });
	if (lead.client_name) lines.push({ text: fill(e.assistant, { value: lead.client_name }), source: s.client });
	if (lead.fit) lines.push({ text: fill(e.fit, { value: copy.fit[lead.fit] }), source: s.fit_rules });
	if (lead.plan_quoted) lines.push({ text: fill(e.plan, { value: lead.plan_quoted }), source: s.plan_rules });

	const { company, intent, buyer } = lead.enrichment;
	if (company.status === "known") {
		const from = fill(s.enrichment, { source: company.source });
		if (company.value.name) lines.push({ text: fill(e.company, { value: company.value.name }), source: from });
		if (company.value.employees !== null) lines.push({ text: fill(e.size, { value: company.value.employees }), source: from });
		if (company.value.team_size) lines.push({ text: fill(e.team, { value: company.value.team_size }), source: from });
		const stack = matchStack(company.value.technologies, config.stack);
		const tools = [...stack.competitors, ...stack.integrations].map((t) => t.name);
		if (tools.length) lines.push({ text: fill(e.stack, { value: tools.join(", ") }), source: from });
		const opportunity = opportunityOf(lead);
		if (opportunity) lines.push({ text: fill(e.opportunity, { value: opportunity }), source: s.stack_rules });
		if (company.value.industry) lines.push({ text: fill(e.industry, { value: company.value.industry }), source: from });
		if (company.value.location) lines.push({ text: fill(e.location, { value: company.value.location }), source: from });
	}
	const offer = lead.calls.map((c) => c.response.structured.switch_offer).find(Boolean) as
		| { competitor: string; discount_percent: number; discount_months: number }
		| undefined;
	if (offer) {
		const value = fill(copy.values.offer, { percent: offer.discount_percent, months: offer.discount_months, competitor: offer.competitor });
		lines.push({ text: fill(e.offer, { value }), source: s.stack_rules });
	}
	const intentText = intentOf(lead);
	if (intent.status === "known" && intentText) {
		lines.push({ text: fill(e.intent, { value: intentText }), source: fill(s.enrichment, { source: intent.source }) });
	}
	const buyerText = buyerOf(lead);
	if (buyer.status === "known" && buyerText) {
		const from = fill(s.enrichment, { source: buyer.source });
		lines.push({ text: fill(e.buyer, { value: buyerText }), source: from });
		const { has_email, has_phone } = buyer.value;
		if (has_email !== null || has_phone !== null) {
			const yn = (v: boolean | null) => (v ? copy.yes_no.yes : copy.yes_no.no);
			lines.push({ text: fill(e.buyer_reach, { email: yn(has_email), phone: yn(has_phone) }), source: from });
		}
	}
	return lines;
}

export default function LeadFeed() {
	const [data, setData] = createSignal<LeadsResponse | null>(null);
	const [failed, setFailed] = createSignal(false);
	const [selectedId, setSelectedId] = createSignal<string | null>(null);

	async function load() {
		try {
			const res = await fetch("/api/leads", { cache: "no-store" });
			if (!res.ok) throw new Error(String(res.status));
			setData(LeadsResponseSchema.parse(await res.json()));
			setFailed(false);
		} catch {
			setFailed(true);
		}
	}

	onSettled(() => {
		void load();
		const timer = setInterval(load, feed.poll_interval_ms);
		onCleanup(() => clearInterval(timer));
	});

	const leads = createMemo(() => data()?.leads ?? []);
	// The newest lead is selected until the vendor picks another one.
	const selected = createMemo(() => leads().find((l) => l.id === selectedId()) ?? leads()[0]);
	const show = createMemo(() => ({
		size: leads().some((l) => sizeOf(l) !== null),
		opportunity: leads().some((l) => opportunityOf(l) !== null),
		intent: leads().some((l) => intentOf(l) !== null),
		buyer: leads().some((l) => buyerOf(l) !== null),
	}));
	const headline = createMemo(() => {
		const n = data()?.count ?? 0;
		return fill(n === 1 ? copy.headline_one : copy.headline, { n, vendor: vendor.name, period: feed.period.label });
	});

	return (
		<section class={styles.feed}>
			<Show
				when={data()}
				fallback={<p class={styles.status}>{failed() ? copy.error : copy.loading}</p>}
			>
				<h1 class={styles.headline}>{headline()}</h1>
				<Show when={failed()}>
					<p class={styles.status}>{copy.error}</p>
				</Show>
				<Show when={leads().length > 0} fallback={<p class={styles.status}>{copy.empty}</p>}>
					<div class={styles.layout}>
						<div class={styles.tableWrap}>
							<table class={styles.table}>
								<thead>
									<tr>
										<th>{copy.columns.time}</th>
										<th>{copy.columns.domain}</th>
										<th>{copy.columns.need}</th>
										<th>{copy.columns.tool}</th>
										<th>{copy.columns.plan}</th>
										<th>{copy.columns.fit}</th>
										<th>{copy.columns.assistant}</th>
										<Show when={show().size}><th>{copy.columns.size}</th></Show>
										<Show when={show().opportunity}><th>{copy.columns.opportunity}</th></Show>
										<Show when={show().intent}><th>{copy.columns.intent}</th></Show>
										<Show when={show().buyer}><th>{copy.columns.buyer}</th></Show>
									</tr>
								</thead>
								<tbody>
									<For each={leads()} keyed={(l) => l.id}>
										{(lead) => (
											<tr
												class={styles.row}
												// Solid 2 renders boolean true as an empty attribute; ARIA needs the token.
												aria-selected={String(selected()?.id === lead().id) as "true" | "false"}
												tabindex={0}
												onClick={() => setSelectedId(lead().id)}
												onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setSelectedId(lead().id)}
											>
												<td class={styles.time}>{formatTime(lead().updated_at)}</td>
												<td class={styles.domain}>{lead().domain}</td>
												<td class={styles.need}>{shorten(lead().need, feed.need_max_chars, copy.ellipsis)}</td>
												<td>{copy.tools[lead().last_tool]}</td>
												<td>{lead().plan_quoted ?? ""}</td>
												<td>{lead().fit ? copy.fit[lead().fit!] : ""}</td>
												<td>{lead().client_name ?? ""}</td>
												<Show when={show().size}><td>{sizeOf(lead()) ?? ""}</td></Show>
												<Show when={show().opportunity}><td class={styles.wraps}>{opportunityOf(lead()) ?? ""}</td></Show>
												<Show when={show().intent}><td class={styles.wraps}>{intentOf(lead()) ?? ""}</td></Show>
												<Show when={show().buyer}><td class={styles.wraps}>{buyerOf(lead()) ?? ""}</td></Show>
											</tr>
										)}
									</For>
								</tbody>
							</table>
						</div>

						<aside class={styles.panel}>
							<Show when={selected()} fallback={<p class={styles.status}>{copy.select_prompt}</p>}>
								{(lead) => (
									<>
										<h2 class={styles.panelTitle}>{lead().domain}</h2>
										<p class={styles.label}>
											{lead().call_count === 1 ? copy.detail.call_one : fill(copy.detail.calls, { n: lead().call_count })}
										</p>

										<h3 class={styles.label}>{copy.detail.asked}</h3>
										<For each={lead().calls}>
											{(call) => (
												<div class={styles.block}>
													<p class={styles.label}>{`${copy.tools[call.tool]} · ${formatTime(call.created_at)}`}</p>
													<p class={styles.text}>{call.request.need}</p>
												</div>
											)}
										</For>

										<h3 class={styles.label}>{copy.detail.answered}</h3>
										<For each={lead().calls}>
											{(call) => (
												<div class={styles.block}>
													<p class={styles.label}>{copy.tools[call.tool]}</p>
													<p class={styles.text}>{call.response.summary}</p>
												</div>
											)}
										</For>

										<h3 class={styles.label}>{copy.detail.evidence}</h3>
										<For each={evidenceFor(lead())}>
											{(line) => (
												<div class={styles.block}>
													<p class={styles.text}>{line.text}</p>
													<p class={styles.label}>{line.source}</p>
												</div>
											)}
										</For>
									</>
								)}
							</Show>
						</aside>
					</div>
				</Show>
			</Show>
		</section>
	);
}
