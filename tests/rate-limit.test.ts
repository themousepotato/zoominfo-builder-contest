import { describe, expect, it } from "vitest";
import { hitLimits, windowKey } from "../shared/rate-limit.ts";

function memoryKv() {
	const store = new Map<string, string>();
	return {
		store,
		kv: {
			get: async (k: string) => store.get(k) ?? null,
			put: async (k: string, v: string) => void store.set(k, v),
		} as unknown as KVNamespace,
	};
}

describe("rate limit", () => {
	const limit = { limit: 2, window_seconds: 60 };

	it("allows up to the limit, then refuses until the window ends", async () => {
		const { kv } = memoryKv();
		const checks = [{ kind: "domain", id: "posthog.com", limit }];
		const t = 120_000;
		expect((await hitLimits(kv, checks, t)).ok).toBe(true);
		expect((await hitLimits(kv, checks, t + 1000)).ok).toBe(true);
		const third = await hitLimits(kv, checks, t + 2000);
		expect(third).toEqual({ ok: false, retry_after_seconds: 58 });
		expect((await hitLimits(kv, checks, t + 60_000)).ok).toBe(true);
	});

	it("refuses when any one of several limits is used up", async () => {
		const { kv } = memoryKv();
		const t = 0;
		await hitLimits(kv, [{ kind: "client", id: "c", limit }], t);
		await hitLimits(kv, [{ kind: "client", id: "c", limit }], t);
		const r = await hitLimits(kv, [{ kind: "domain", id: "zapier.com", limit }, { kind: "client", id: "c", limit }], t);
		expect(r.ok).toBe(false);
	});

	it("keys by kind, id and window", () => {
		expect(windowKey("domain", "posthog.com", 60, 125_000)).toBe("rl:domain:posthog.com:2");
	});
});
