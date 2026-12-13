// Renders stage.html frame by frame (window.render(t)) to JPEGs with headless Chromium over CDP.
// Usage: node render.mjs <framesDir> [fps] [fromSeconds] [toSeconds]
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const here = import.meta.dirname;
const out = process.argv[2] ?? join(here, "frames");
const fps = Number(process.argv[3] ?? 30);
const timeline = JSON.parse(readFileSync(join(here, "timeline.json"), "utf8"));
const from = Number(process.argv[4] ?? 0);
const to = Number(process.argv[5] ?? timeline.duration);
mkdirSync(out, { recursive: true });

const port = 9400 + Math.floor(Math.random() * 400);
const chrome = spawn(
	"chromium",
	["--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars", "--allow-file-access-from-files", `--remote-debugging-port=${port}`, "--window-size=1920,1080", "about:blank"],
	{ stdio: "ignore" },
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let target;
for (let i = 0; i < 100 && !target; i++) {
	await sleep(150);
	try {
		target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page");
	} catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (e) => {
	const m = JSON.parse(e.data);
	if (m.id && pending.has(m.id)) {
		pending.get(m.id)(m);
		pending.delete(m.id);
	}
};
const cdp = (method, params = {}) =>
	new Promise((resolve, reject) => {
		const i = ++id;
		pending.set(i, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
		ws.send(JSON.stringify({ id: i, method, params }));
	});
const evaluate = async (expression) => {
	const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
	if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
	return r.result.value;
};

await cdp("Page.enable");
await cdp("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await cdp("Page.navigate", { url: `file://${join(here, "stage.html")}` });
await sleep(1500);
await evaluate("window.stageReady");

const first = Math.round(from * fps);
const last = Math.round(to * fps);
const started = Date.now();
for (let f = first; f < last; f++) {
	await evaluate(`window.render(${f / fps})`);
	const { data } = await cdp("Page.captureScreenshot", { format: "jpeg", quality: 92 });
	writeFileSync(join(out, `${String(f).padStart(6, "0")}.jpg`), Buffer.from(data, "base64"));
	if (f % (fps * 10) === 0) console.log(`frame ${f}/${last} (${((Date.now() - started) / 1000).toFixed(0)}s)`);
}
console.log(`rendered ${last - first} frames in ${((Date.now() - started) / 1000).toFixed(0)}s`);
ws.close();
chrome.kill();
process.exit(0);
