// Screenshots a live page at 1920px wide (2x pixels, full height) and records element rects for the camera.
// Usage: node capture.mjs <url> <out.png> <rects.json> [waitForSelector]
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const [url, outPng, outRects, waitFor = "body"] = process.argv.slice(2);
const port = 9800 + Math.floor(Math.random() * 100);
const chrome = spawn("chromium", ["--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars", `--remote-debugging-port=${port}`, "about:blank"], { stdio: "ignore" });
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
	if (m.id && pending.has(m.id)) pending.get(m.id)(m.result), pending.delete(m.id);
};
const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expression) => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value;

await cdp("Page.enable");
await cdp("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 2, mobile: false });
await cdp("Page.navigate", { url });
for (let i = 0; i < 60; i++) {
	await sleep(250);
	if (await evaluate(`!!document.querySelector(${JSON.stringify(waitFor)})`)) break;
}
await evaluate("document.fonts.ready.then(() => true)");
await sleep(800);

const height = await evaluate("Math.max(1080, document.documentElement.scrollHeight)");
await cdp("Emulation.setDeviceMetricsOverride", { width: 1920, height, deviceScaleFactor: 2, mobile: false });
await sleep(500);

const rects = await evaluate(`(() => {
	const r = (el) => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; };
	const pick = (sel) => [...document.querySelectorAll(sel)].map((el) => ({ text: el.innerText.replace(/\\s+/g, " ").trim(), rect: r(el) }));
	return {
		height: ${height},
		headline: pick("h1"),
		rows: pick("tbody tr"),
		header: pick("thead tr"),
		panel: pick("aside"),
		blocks: pick("aside [class*=block]"),
		labels: pick("aside h3"),
		tables: pick("table"),
	};
})()`);

const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
writeFileSync(outPng, Buffer.from(data, "base64"));
writeFileSync(outRects, JSON.stringify(rects, null, 1));
console.log(`captured ${url} -> ${outPng} (${height}px tall, ${rects.rows.length} rows, ${rects.blocks.length} panel blocks)`);
ws.close();
chrome.kill();
process.exit(0);
