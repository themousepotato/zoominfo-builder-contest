// Joins rendered frames with the narration clips (each delayed to its beat) into an MP4.
// Usage: node mux.mjs <framesDir> <out.mp4>
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const here = import.meta.dirname;
const [frames = join(here, "frames"), out = join(here, "agent-front-desk-demo.mp4"), fpsArg] = process.argv.slice(2);
const tl = JSON.parse(readFileSync(join(here, "timeline.json"), "utf8"));
const ids = Object.keys(tl.beats);

const args = ["-y", "-framerate", fpsArg ?? String(tl.fps), "-i", join(frames, "%06d.jpg")];
for (const id of ids) args.push("-i", join(here, "audio", `${id}.wav`));
const delays = ids.map((id, i) => `[${i + 1}:a]adelay=${Math.round(tl.beats[id].start * 1000)}:all=1[a${i}]`);
const mix = `${ids.map((_, i) => `[a${i}]`).join("")}amix=inputs=${ids.length}:normalize=0,apad[aout]`;
args.push(
	"-filter_complex", [...delays, mix].join(";"),
	"-map", "0:v", "-map", "[aout]",
	"-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
	"-c:a", "aac", "-b:a", "192k", "-ar", "48000",
	"-shortest", out,
);
execFileSync("ffmpeg", args, { stdio: ["ignore", "ignore", "inherit"] });
console.log(`wrote ${out}`);
