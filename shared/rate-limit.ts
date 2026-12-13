// Fixed-window counters in KV. KV is eventually consistent, so limits are approximate:
// good enough to stop one agent flooding the server, not a billing-grade meter.

export type Limit = { limit: number; window_seconds: number };
export type LimitResult = { ok: true } | { ok: false; retry_after_seconds: number };

/** The KV key for the window `now` falls in. */
export function windowKey(kind: string, id: string, windowSeconds: number, now: number): string {
	return `rl:${kind}:${id}:${Math.floor(now / 1000 / windowSeconds)}`;
}

export function secondsLeftInWindow(windowSeconds: number, now: number): number {
	return windowSeconds - (Math.floor(now / 1000) % windowSeconds);
}

/** Counts one hit against each limit. Fails if any limit is already used up. */
export async function hitLimits(
	kv: KVNamespace,
	checks: { kind: string; id: string; limit: Limit }[],
	now: number,
): Promise<LimitResult> {
	const keys = checks.map((c) => windowKey(c.kind, c.id, c.limit.window_seconds, now));
	const counts = await Promise.all(keys.map(async (k) => Number((await kv.get(k)) ?? 0)));

	const over = checks.findIndex((c, i) => counts[i] >= c.limit.limit);
	if (over >= 0) return { ok: false, retry_after_seconds: secondsLeftInWindow(checks[over].limit.window_seconds, now) };

	await Promise.all(
		checks.map((c, i) =>
			// KV's minimum TTL is 60 seconds.
			kv.put(keys[i], String(counts[i] + 1), { expirationTtl: Math.max(60, c.limit.window_seconds * 2) }),
		),
	);
	return { ok: true };
}
