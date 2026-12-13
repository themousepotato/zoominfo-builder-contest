import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import solid from "@astrojs/solid-js";

export default defineConfig({
	output: "server",
	adapter: cloudflare({ imageService: "passthrough" }),
	integrations: [solid()],
	session: false,
	vite: {
		// /config and /shared live outside the Astro root.
		server: { fs: { allow: [".."] } },
	},
});
