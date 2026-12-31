import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import App from "@/popup/app";
import settings from "@/background/settings";
import shortcuts from "@/popup/shortcuts/popup-shortcuts";
import * as k from "@/background/constants";


	// the keys that move the selection while a modifier is held down used the
	// modifiers from the toolbar menu's shortcut, even in the popup.  so if the
	// menu's shortcut wasn't set, or used something other than alt, alt-down did
	// nothing after alt-Q opened the popup.  Chrome never assigns the default
	// alt-E on Windows, so that was the case on every new install.  see #185.
const { OpenMenuCommand, OpenPopupCommand, FocusPopupCommand, PreviousTabCommand, NextTabCommand } = k.CommandIDs;
const Down = ["ArrowDown", 40];
const Up = ["ArrowUp", 38];
const W = ["w", 87];
const Alt = { altKey: true };
const AltShift = { altKey: true, shiftKey: true };
const Ctrl = { ctrlKey: true };
const CtrlShift = { ctrlKey: true, shiftKey: true };


function stubCommands(
	shortcutsByID)
{
	vi.spyOn(chrome.commands, "getAll").mockResolvedValue(
		Object.entries({ [OpenMenuCommand]: "", ...shortcutsByID })
			.map(([name, shortcut]) => ({ name, shortcut, description: name }))
	);
}


async function update(
	shortcutsByID,
	commandID)
{
	stubCommands(shortcutsByID);
	shortcuts.update(await settings.get(), commandID);
}


	// return how far the key moved the selection, and whether it closed a tab
function press(
	[key, keyCode],
	modifiers = {})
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

	return { moved: app.modifySelected.mock.calls, closed: app.closeTab.mock.calls.length };
}


const MovedDown = { moved: [[1, true]], closed: 0 };
const MovedUp = { moved: [[-1, true]], closed: 0 };
const Nothing = { moved: [], closed: 0 };


afterEach(() => vi.restoreAllMocks());


describe("holding the popup's modifier", () => {
	it.each(["", "Alt+E", "Ctrl+E", "Alt+Shift+E", "Ctrl+Shift+E"])
	("moves the selection when the menu's shortcut is '%s'", async (menu) => {
		await update({ [OpenMenuCommand]: menu, [OpenPopupCommand]: "Alt+Q" }, OpenPopupCommand);

		expect(press(Down, Alt)).toEqual(MovedDown);
		expect(press(Up, Alt)).toEqual(MovedUp);
		expect(press(W, Alt)).toEqual(MovedDown);
		expect(press(W, AltShift)).toEqual(MovedUp);
	});

	it("uses ctrl when ctrl-tab opens the popup, but still closes a tab with ctrl-W", async () => {
		await update({ [OpenMenuCommand]: "Alt+E", [OpenPopupCommand]: "Ctrl+Tab" }, OpenPopupCommand);

		expect(press(Down, Ctrl)).toEqual(MovedDown);
		expect(press(Up, Ctrl)).toEqual(MovedUp);
		expect(press(W, Ctrl)).toEqual({ moved: [], closed: 1 });
		expect(press(W, CtrlShift)).toEqual(Nothing);
	});

	it("works with or without shift when the popup's shortcut includes it", async () => {
		await update({ [OpenPopupCommand]: "Alt+Shift+Q" }, OpenPopupCommand);

		expect(press(Down, AltShift)).toEqual(MovedDown);
		expect(press(Down, Alt)).toEqual(MovedDown);
		expect(press(Up, AltShift)).toEqual(MovedUp);
		expect(press(Up, Alt)).toEqual(MovedUp);
		expect(press(W, Alt)).toEqual(MovedDown);
		expect(press(W, AltShift)).toEqual(MovedUp);
	});

	it("falls back to alt when the popup's shortcut isn't set", async () => {
		await update({ [OpenMenuCommand]: "Ctrl+E" }, OpenPopupCommand);

		expect(press(Down, Alt)).toEqual(MovedDown);
		expect(press(Up, Alt)).toEqual(MovedUp);
	});
});


describe("holding the menu's modifier", () => {
	it("still uses the menu's own shortcut", async () => {
		await update({ [OpenMenuCommand]: "Ctrl+E", [OpenPopupCommand]: "Alt+Q" });

		expect(press(Down, Ctrl)).toEqual(MovedDown);
		expect(press(Down, Alt)).toEqual(Nothing);
			// in the menu, the MRU key takes precedence over closing the tab
		expect(press(W, Ctrl)).toEqual(MovedDown);
	});

	it("doesn't move the selection when typing a capital W with no shortcut set", async () => {
		await update({});

		expect(press(["W", 87], { shiftKey: true })).toEqual(Nothing);
		expect(press(W, Alt)).toEqual(MovedDown);
	});
});


describe("the app", () => {
	beforeEach(() => stubCommands({
		[OpenMenuCommand]: "Ctrl+Shift+E",
		[OpenPopupCommand]: "Alt+Q",
		[FocusPopupCommand]: "Ctrl+Y",
		[PreviousTabCommand]: "Alt+A",
		[NextTabCommand]: "Ctrl+S"
	}));

		// the component is constructed without rendering it, since only which
		// command it passes to the shortcuts module is under test
	async function createApp(
		props)
	{
		const app = new App({
			platform: "win",
			isPopup: true,
			navigatingRecents: false,
			focusSearch: false,
			initialQuery: "",
			initialShortcuts: [],
			tracker: { event: vi.fn(), set: vi.fn(), exception: vi.fn(), timing: vi.fn() },
			...props
		});

		app.setState = vi.fn();
		app.settings = await settings.get();

		return app;
	}

	it("switches keys when the same popup is reopened with a different shortcut", async () => {
		const app = await createApp();

		app.updateMRUModifier();
		expect(app.mruModifier).toBe("Alt");
		expect(press(Down, Alt)).toEqual(MovedDown);
		expect(press(Down, Ctrl)).toEqual(Nothing);

		app.openedForSearch = true;
		app.updateMRUModifier();
		expect(app.mruModifier).toBe("Control");
		expect(press(Down, Ctrl)).toEqual(MovedDown);
		expect(press(Down, Alt)).toEqual(Nothing);
	});

	it("uses the shortcut that's navigating the recent tabs", async () => {
		const app = await createApp({ navigatingRecents: true });

		app.updateMRUModifier(1);
		expect(press(Down, Ctrl)).toEqual(MovedDown);

		app.updateMRUModifier(-1);
		expect(press(Down, Alt)).toEqual(MovedDown);
		expect(press(Down, Ctrl)).toEqual(Nothing);
	});

	it("uses the menu's shortcut in the menu", async () => {
		const app = await createApp({ isPopup: false });

		app.updateMRUModifier();
		expect(press(Down, CtrlShift)).toEqual(MovedDown);
		expect(press(Down, Alt)).toEqual(Nothing);
	});
});
