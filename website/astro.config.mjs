import { fileURLToPath } from "node:url";
import { satteri } from "@astrojs/markdown-satteri";
import { defineConfig } from "astro/config";

const base = "/QuicKey";

	// let the markdown pages refer to images in public/ as img/foo.png,
	// regardless of the page's URL
const publicImages = {
	name: "public-images",
		// ![alt](img/foo.png)
	image(node, ctx) {
		if (/^(\.\.\/)?img\//.test(node.url)) {
			ctx.setProperty(node, "url", node.url.replace(/^(\.\.\/)?/, `${base}/`));
		}
	},
		// <img src="img/foo.png">
	html(node, ctx) {
		const value = node.value.replace(
			/(<img\b[^>]*?\bsrc=")(?:\.\.\/)?(?=img\/)/g,
			`$1${base}/`
		);

		if (value !== node.value) {
			ctx.setProperty(node, "value", value);
		}
	},
};

export default defineConfig({
	site: "https://fwextensions.github.io",
	base,
	trailingSlash: "always",
	markdown: {
			// the only code block is the snippet on the ctrl-tab page, which
			// reads better in the page's own light and dark colors
		syntaxHighlight: false,
		processor: satteri({ mdastPlugins: [publicImages] }),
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
