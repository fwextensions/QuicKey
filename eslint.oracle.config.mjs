	// lints only the oracle files and the production code they own, with the
	// @tanstack/oracles rules.  the rest of the repo is not linted.
import oracles from "@tanstack/eslint-plugin-oracles";

export default [
	{
		ignores: ["**/*", "!test/", "!test/oracle/", "!test/oracle/**", "!src/", "!src/js/", "!src/js/popup/", "!src/js/popup/score/", "!src/js/popup/score/**"],
	},
	{
		languageOptions: { ecmaVersion: "latest", sourceType: "module" },
	},
	oracles.configs.recommended,
	{
		files: ["src/js/**"],
		plugins: { oracle: oracles },
		rules: { "oracle/probe-form": "error" },
	},
];
