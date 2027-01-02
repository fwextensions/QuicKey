import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, afterEach, vi } from "vitest";
import ShortcutsSection from "@/options/shortcuts-section";
import Shortcuts from "@/options/keyboard-shortcuts";
import { OptionsContext } from "@/options/options-provider";
import settings from "@/background/settings";
import * as k from "@/background/constants";


	// the label for the MRU key only used the menu's modifier, so it was blank
	// when the menu's shortcut wasn't set, as on a new install on Windows
const { OpenMenuCommand, OpenPopupCommand } = k.CommandIDs;
const MRUShortcut = Shortcuts.customizable.find(({ id }) => id == k.Shortcuts.MRUSelect);


async function render(
	menu,
	popup)
{
	vi.spyOn(chrome.commands, "getAll").mockResolvedValue([
		{ name: OpenMenuCommand, shortcut: menu },
		{ name: OpenPopupCommand, shortcut: popup }
	]);

	const createValidator = vi.spyOn(MRUShortcut, "createValidator");
	const value = { settings: await settings.get(), onChange: vi.fn(), openTab: vi.fn() };
	const html = renderToStaticMarkup(
		createElement(OptionsContext.Provider, { value }, createElement(ShortcutsSection))
	);

	return {
		modifier: html.match(/while\s+holding <b>(.*?)<\/b>/)[1],
		validate: createValidator.mock.results[0].value
	};
}


afterEach(() => vi.restoreAllMocks());


describe("the MRU key on the options page", () => {
	it.each([
		["the menu's modifier", "Ctrl+E", "Alt+Q", "ctrl"],
		["the popup's modifier when the menu's shortcut isn't set", "", "Ctrl+Q", "ctrl"],
		["the popup's modifier, not shift", "", "Ctrl+Shift+Q", "ctrl"],
		["the default modifier when neither is set", "", "", "alt"],
	])("shows %s", async (name, menu, popup, expected) => {
		expect((await render(menu, popup)).modifier).toBe(expected);
	});

	it("doesn't allow the key that opens the popup when the menu's shortcut isn't set", async () => {
		const { validate } = await render("", "Alt+Q");
		const result = validate("q", [], "q");

		expect(result.isKeyAllowed).toBe(false);
		expect(renderToStaticMarkup(result.errorMessage)).toContain("opening the QuicKey popup");
		expect(validate("w", [], "w").isKeyAllowed).toBe(true);
	});

	it("allows the letters in tab when ctrl-tab opens the popup", async () => {
		const { validate } = await render("", "Ctrl+Tab");

		expect(["t", "a", "b"].map(key => validate(key, [], key).isKeyAllowed)).toEqual([true, true, true]);
		expect(validate(" ", [], " ").isKeyAllowed).toBe(false);
	});
});
