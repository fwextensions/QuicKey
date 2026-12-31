import { describe, it, expect, vi } from "vitest";
import shortcuts from "@/popup/shortcuts/popup-shortcuts";
import * as k from "@/background/constants";


	// there's usually nothing after the search box for tab to move to, so an
	// unhandled tab moved the focus out of the popup, which closed it
function press(
	modifiers = {})
{
	const app = { modifySelected: vi.fn() };
	const event = {
		key: "Tab",
		keyCode: 9,
		altKey: false,
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
		preventDefault: vi.fn(),
		...modifiers
	};

	shortcuts.handleEvent(event, app);

	return { app, event };
}


function update(
	openPopupShortcut)
{
	shortcuts.update({
		shortcuts: { [k.Shortcuts.MRUSelect]: "q" },
		chrome: {
			popup: { modifiers: ["alt"] },
			shortcuts: [{ id: k.CommandIDs.OpenPopupCommand, shortcut: openPopupShortcut }]
		}
	});
}


describe("pressing tab in the search box", () => {
	it.each([
		["tab", {}],
		["shift-tab", { shiftKey: true }],
	])("keeps the focus there and the selection where it was with %s", (name, modifiers) => {
		update("alt+w");

		const { app, event } = press(modifiers);

		expect(event.preventDefault).toHaveBeenCalledOnce();
		expect(app.modifySelected).not.toHaveBeenCalled();
	});

	it("still moves the selection with ctrl-tab when that opens the popup", () => {
		update("ctrl+tab");

		expect(press({ ctrlKey: true }).app.modifySelected).toHaveBeenCalledExactlyOnceWith(1, true);
		expect(press({ ctrlKey: true, shiftKey: true }).app.modifySelected)
			.toHaveBeenCalledExactlyOnceWith(-1, true);
	});
});
