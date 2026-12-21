import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";

export default defineConfig({
	site: "https://fwextensions.github.io",
	base: "/QuicKey",
	trailingSlash: "always",
	markdown: {
			// the only code block is the snippet on the ctrl-tab page, which
			// reads better in the page's own light and dark colors
		syntaxHighlight: false,
	},
	vite: {
		resolve: {
			alias: {
					// the search demo on the home page runs the extension's
					// own scoring code, which uses this alias in its imports
				"@": fileURLToPath(new URL("../src/js", import.meta.url)),
			},
		},
		server: {
			fs: {
					// let the dev server read the extension source one level up
				allow: [".."],
			},
		},
	},
});
