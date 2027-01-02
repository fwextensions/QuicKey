import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "fs";
import reportShortcuts from "@/background/report-shortcuts";


	// use the real suggested keys, but the fake manifest's version
const { commands } = JSON.parse(readFileSync("src/manifest.json", "utf8"));
const Defaults = {
	_execute_action: "Alt+E",
	"010-open-popup-window": "Alt+Q",
	"020-focus-search": "Alt+W",
	"1-previous-tab": "",
	"2-next-tab": "",
	"30-toggle-recent-tabs": "Alt+Z"
};
let tracker;


function stubCommands(
	shortcuts = {})
{
	return vi.spyOn(chrome.commands, "getAll").mockResolvedValue(
		Object.entries({ ...Defaults, ...shortcuts })
			.map(([name, shortcut]) => ({ name, shortcut, description: "" }))
	);
}


async function report(
	shortcuts)
{
	stubCommands(shortcuts);
	await reportShortcuts(tracker);

	expect(tracker.exception).not.toHaveBeenCalled();
	expect(tracker.event).toHaveBeenCalledExactlyOnceWith("shortcuts", expect.any(Object));

	return tracker.event.mock.calls[0][1];
}


beforeEach(async () => {
	await chrome.storage.local.clear();
	tracker = { event: vi.fn(), exception: vi.fn() };
	vi.spyOn(chrome.runtime, "getManifest").mockReturnValue({ version: "2.0.2", commands });
});

afterEach(() => vi.restoreAllMocks());


describe("reportShortcuts", () => {
	it("reports a new install on Windows, where Chrome ignores alt-E", async () => {
		expect(await report({ _execute_action: "" })).toEqual({
			menu: "unset",
			popup: "default",
			search: "default",
			previous: "unset",
			next: "unset",
			toggle: "default",
			menu_modifiers: "unset",
			popup_modifiers: "alt",
			popup_is_ctrl_tab: false
		});
	});

	it("tells customized shortcuts from the defaults", async () => {
		expect(await report({
			"010-open-popup-window": "Ctrl+Tab",
			"020-focus-search": "",
			"1-previous-tab": "Alt+A"
		})).toMatchObject({
			menu: "default",
			popup: "custom",
			search: "unset",
			previous: "custom",
			popup_modifiers: "ctrl",
			popup_is_ctrl_tab: true
		});
	});

	it.each([
		["Alt+Shift+E", "alt+shift"],
		["Strg+Umschalttaste+Y", "ctrl+shift"],
		["Suche+Y", "other"],
		["Media Next Track", "none"],
	])("reports the modifiers of %s as %s", async (shortcut, expected) => {
		expect((await report({ _execute_action: shortcut })).menu_modifiers).toBe(expected);
	});

	it("never sends the keys", async () => {
		const values = Object.values(await report({ _execute_action: "Ctrl+Shift+Y", "1-previous-tab": "Alt+J" }));

		expect(values.join(" ")).not.toMatch(/\+?\b[yj]\b/i);
	});

	it("reports only once for each version", async () => {
		await report();
		await reportShortcuts(tracker);
		expect(tracker.event).toHaveBeenCalledOnce();

		await chrome.storage.local.set({ shortcutsReportedVersion: "2.0.1" });
		await reportShortcuts(tracker);
		expect(tracker.event).toHaveBeenCalledTimes(2);
	});

	it("doesn't send the event if saving the version fails", async () => {
		const error = new Error("FILE_ERROR_NO_SPACE");

		stubCommands();
		vi.spyOn(chrome.storage.local, "set").mockRejectedValue(error);
		await reportShortcuts(tracker);

		expect(tracker.event).not.toHaveBeenCalled();
		expect(tracker.exception).toHaveBeenCalledExactlyOnceWith(error);
	});
});


describe("reportShortcuts on a Mac", () => {
	it("compares against the suggested keys for the Mac", async () => {
		const platform = navigator.platform;

		vi.resetModules();
		navigator.platform = "MacIntel";
		navigator.userAgent = navigator.userAgent.replace("Windows NT 10.0; Win64; x64", "Macintosh; Intel Mac OS X 10_15_7");

		try {
			const { default: reportOnMac } = await import("@/background/report-shortcuts");

			stubCommands({
				_execute_action: "\u2303E",
				"010-open-popup-window": "\u2325\u21E7Q",
				"020-focus-search": "\u2303W",
				"30-toggle-recent-tabs": "\u2303S"
			});
			await reportOnMac(tracker);
		} finally {
			navigator.platform = platform;
		}

		expect(tracker.event).toHaveBeenCalledExactlyOnceWith("shortcuts", expect.objectContaining({
			menu: "default",
			popup: "custom",
			search: "default",
			toggle: "default",
			menu_modifiers: "ctrl",
			popup_modifiers: "opt+shift"
		}));
	});
});
