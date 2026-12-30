import { describe, it, expect } from "vitest";
import getShortcutAction, { Action } from "@/shared/shortcutActions";
import { CommandIDs } from "@/background/constants";

	// what each shortcut does, for every state that makes a difference.  the
	// rest of the state is left as it is when nothing's open.

const {
	OpenPopupCommand,
	FocusPopupCommand,
	PreviousTabCommand,
	NextTabCommand,
	ToggleTabsCommand,
} = CommandIDs;

const NothingOpen = {
	popupExists: false,
	popupFocused: false,
	popupOpening: false,
	popupConnected: false,
	popupVisible: false,
	menuConnected: false,
	navigatingRecents: false,
	navigateWithPopup: false,
	isIconNormal: true,
};
const showing = { popupConnected: true, popupVisible: true };


	// a misspelled Action is undefined, which would equal the same mistake in the
	// code, so make sure the ones used here exist
it("every action has its own name", () => {
	const { CreatePopup, ShowPopup, MoveSelection, NavigateRecents, NavigateRecentsInPopup, Nothing } = Action;
	const names = [CreatePopup, ShowPopup, MoveSelection, NavigateRecents, NavigateRecentsInPopup, Nothing];

	expect(names.every((name) => typeof name === "string")).toBe(true);
	expect(new Set(names)).toEqual(new Set(Object.values(Action)));
	expect(new Set(names).size).toBe(names.length);
});


describe.each([
	["open the popup", OpenPopupCommand, false],
	["focus the search box", FocusPopupCommand, true],
])("the shortcut to %s", (name, command, focusSearch) => {
	it.each([
		["creates a popup if there isn't one",
			{},
			{ type: Action.CreatePopup, focusSearch }],
		["creates a popup if there isn't one, even with the menu open",
			{ menuConnected: true },
			{ type: Action.CreatePopup, focusSearch }],
		["shows the popup if it doesn't have the focus",
			{ popupExists: true },
			{ type: Action.ShowPopup, focusSearch }],
		["moves the popup's selection down if it has the focus",
			{ popupExists: true, popupFocused: true },
			{ type: Action.MoveSelection, direction: 1, closeIfUndelivered: true }],
		["moves the popup's selection down if it's still opening",
			{ popupExists: true, popupOpening: true },
			{ type: Action.MoveSelection, direction: 1, closeIfUndelivered: true }],
		["moves the menu's selection down rather than show a popup behind it",
			{ popupExists: true, menuConnected: true },
			{ type: Action.MoveSelection, direction: 1 }],
	])("%s", (description, state, action) => {
		expect(getShortcutAction(command, { ...NothingOpen, ...state })).toEqual(action);
	});
});


describe("the previous and next tab shortcuts", () => {
		// what previous and next each do.  previous moves the selection down.
	const both = (type) => [{ type, direction: 1 }, { type, direction: -1 }];
	const nothing = { type: Action.Nothing };

	it.each([
		["move the menu's selection",
			{ menuConnected: true },
			both(Action.MoveSelection)],
		["move the menu's selection, even with the setting on",
			{ menuConnected: true, navigateWithPopup: true, navigatingRecents: true },
			both(Action.MoveSelection)],
		["move the selection in a popup that's showing",
			showing,
			both(Action.MoveSelection)],
		["move the selection in a popup the user opened, even with the setting on",
			{ ...showing, navigateWithPopup: true },
			both(Action.MoveSelection)],
		["keep navigating in a popup that's showing for that",
			{ ...showing, navigateWithPopup: true, navigatingRecents: true },
			both(Action.NavigateRecentsInPopup)],
		["only start navigating in the popup when going back",
			{ navigateWithPopup: true },
			[{ type: Action.NavigateRecentsInPopup, direction: 1 }, nothing]],
		["treat a hidden popup like a closed one",
			{ popupConnected: true, navigateWithPopup: true },
			[{ type: Action.NavigateRecentsInPopup, direction: 1 }, nothing]],
		["only start switching tabs when going back",
			{},
			[{ type: Action.NavigateRecents, direction: -1 }, nothing]],
		["switch tabs either way soon after a switch",
			{ isIconNormal: false },
			[{ type: Action.NavigateRecents, direction: -1 }, { type: Action.NavigateRecents, direction: 1 }]],
	])("%s", (description, state, [previous, next]) => {
		expect(getShortcutAction(PreviousTabCommand, { ...NothingOpen, ...state })).toEqual(previous);
		expect(getShortcutAction(NextTabCommand, { ...NothingOpen, ...state })).toEqual(next);
	});
});


it("leaves the toggle shortcut to commandHandlers.js", () => {
	expect(getShortcutAction(ToggleTabsCommand, NothingOpen)).toEqual({ type: Action.Nothing });
});
