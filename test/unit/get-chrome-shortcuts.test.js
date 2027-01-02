import { describe, it, expect, afterEach, vi } from "vitest";
import getShortcuts from "@/background/get-chrome-shortcuts";
import { isShortcutKey } from "@/background/double-press";
import settings from "@/background/settings";
import shortcuts from "@/popup/shortcuts/popup-shortcuts";
import * as k from "@/background/constants";


	// chrome.commands.getAll() returns each shortcut as display text in the
	// browser's language, so a ctrl shortcut never matched in German.  releasing
	// ctrl didn't switch to the selected tab, and ctrl-W closed that tab instead
	// of moving the selection down.
function stubCommands(
	shortcutsByID)
{
	vi.spyOn(chrome.commands, "getAll").mockResolvedValue(
		Object.entries({ _execute_action: "", ...shortcutsByID })
			.map(([name, shortcut]) => ({ name, shortcut, description: name }))
	);
}


async function parse(
	shortcut)
{
	stubCommands({ [k.CommandIDs.OpenPopupCommand]: shortcut });

	return (await getShortcuts()).find(({id}) => id == k.CommandIDs.OpenPopupCommand);
}


function press(
	key,
	keyCode,
	modifiers)
{
	const app = { modifySelected: vi.fn(), closeTab: vi.fn(), state: { matchingItems: [], selected: 0 } };

	shortcuts.handleEvent({
		key,
		keyCode,
		altKey: false,
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
		preventDefault: vi.fn(),
		...modifiers
	}, app);

	return app;
}


afterEach(() => vi.restoreAllMocks());


describe("getShortcuts", () => {
	it.each([
		["English", "Ctrl+Tab", "ctrl+tab", "Control"],
		["German Chrome", "Strg+Tab", "ctrl+tab", "Control"],
		["German Edge", "STRG+TAB", "ctrl+tab", "Control"],
		["German Chrome with shift", "Strg+Umschalttaste+Y", "ctrl+shift+y", "Control"],
		["German Edge with shift", "ALT+UMSCHALTTASTE+Y", "alt+shift+y", "Alt"],
		["French with shift", "Ctrl+Maj+Y", "ctrl+shift+y", "Control"],
		["Spanish with shift", "Alt+Mayús+Y", "alt+shift+y", "Alt"],
		["Canadian French Edge", "Alternatif+Q", "alt+q", "Alt"],
		["Canadian French Edge with shift", "Alternatif+Maj+U", "alt+shift+u", "Alt"],
		["Basque Edge", "Ktrl+Maius+Y", "ctrl+shift+y", "Control"],
		["Maori Edge", "Mana+Neke+Y", "ctrl+shift+y", "Control"],
		["Georgian Edge", "Ctrl \u10DB\u10D0\u10E0\u10D7\u10D5\u10D8\u10E1+Shift+Y", "ctrl+shift+y", "Control"],
		["Catalan Edge", "Control+Maj+Y", "ctrl+shift+y", "Control"],
		["Norwegian Edge", "Ctrl + Skift + Y", "ctrl+shift+y", "Control"],
		["Estonian Edge", "Alt+T\u00F5stuklahv (Shift)+U", "alt+shift+u", "Alt"],
		["English with shift", "Alt+Shift+Y", "alt+shift+y", "Alt"],
		["English with alt and ctrl", "Alt+Ctrl+Y", "alt+ctrl+y", "Alt"],
		["Mac", "\u2303Q", "ctrl+q", "Control"],
		["Mac with tab", "\u2303\u21E5", "ctrl+tab", "Control"],
		["Mac with shift and tab", "\u2303\u21E7\u21E5", "ctrl+shift+tab", "Control"],
	])("returns English names for a shortcut in %s", async (name, text, shortcut, modifierEventName) => {
		expect(await parse(text)).toMatchObject({ shortcut, modifierEventName });
	});

		// Edge only capitalizes the first word of a key's name
	it.each([
		["Left", "arrowleft"],
		["Right", "arrowright"],
		["Up", "arrowup"],
		["Down", "arrowdown"],
	])("returns the event's name for the %s arrow in Chrome and Edge", async (name, key) => {
		expect((await parse(`Alt+${name} Arrow`)).shortcut).toBe(`alt+${key}`);
		expect((await parse(`Alt+${name} arrow`)).shortcut).toBe(`alt+${key}`);
	});

	it.each(["Up", "Down"])("returns the event's name for page %s in Chrome and Edge", async (name) => {
		const shortcut = `alt+page${name.toLowerCase()}`;

		expect((await parse(`Alt+Page ${name}`)).shortcut).toBe(shortcut);
		expect((await parse(`Alt+Page ${name.toLowerCase()}`)).shortcut).toBe(shortcut);
	});

	it("leaves an unset shortcut, a media key and an unknown lone modifier alone", async () => {
		expect((await parse("")).shortcut).toBe("");
		expect((await parse("Media Next Track")).shortcut).toBe("mediatracknext");
		expect((await parse("Suche+Y")).shortcut).toBe("suche+y");
	});

	it("lets the worker recognize a second press of a German menu shortcut", async () => {
		const shortcut = await parse("Strg+Umschalttaste+Y");
		const event = { type: "keydown", key: "Y", code: "KeyY", ctrlKey: true, shiftKey: true };

		expect(isShortcutKey(event, shortcut)).toBe(true);
	});
});


describe("popup keys when the browser is in German", () => {
	it("moves down on ctrl-W instead of closing the tab when ctrl opens the menu", async () => {
		stubCommands({ _execute_action: "STRG+E" });
		shortcuts.update(await settings.get());

		const app = press("w", 87, { ctrlKey: true });

		expect(app.modifySelected).toHaveBeenCalledExactlyOnceWith(1, true);
		expect(app.closeTab).not.toHaveBeenCalled();
	});

	it("moves up on ctrl-shift-tab when ctrl-tab opens the popup", async () => {
		stubCommands({ [k.CommandIDs.OpenPopupCommand]: "STRG+TAB" });
		shortcuts.update(await settings.get());

		expect(press("Tab", 9, { ctrlKey: true, shiftKey: true }).modifySelected)
			.toHaveBeenCalledExactlyOnceWith(-1, true);
	});
});
