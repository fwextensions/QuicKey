import ShortcutManager from "./shortcut-manager";
import * as k from "@/background/constants";
import {areShortcutsIdentical} from "@/options/shortcut-utils";


const EmptyOrSpacePattern = /^(?:\s*|.*\s)$/;


const MenuBindings = [
	[["ArrowUp", "Ctrl+P", "Ctrl+K"], () => self.modifySelected(-1)],
	[["ArrowDown", "Ctrl+N", "Ctrl+J"], () => self.modifySelected(1)],
	["PageUp", () => self.resultsList.scrollByPage("up")],
	["PageDown", () => self.resultsList.scrollByPage("down")],
	[["Enter", "shift+Enter"], event => openItem(event, false)],
	[["mod+Enter", "mod+shift+Enter"], event => openItem(event, true)],
		// stop ctrl/cmd-F from closing the popup and opening the find menu
	["mod+F", () => {}],
		// stop tab from moving the focus out of the popup, which would close it.
		// other than the banner's close button, when that's showing, there's
		// nothing else in the popup for it to move to.
	[["Tab", "shift+Tab"], () => {}],
	["Escape", event => self.clearQuery(event.target.value)],
	[["Home", "End"], event => {
		if (self.settings[k.HomeEndBehavior.Key] == k.HomeEndBehavior.ResultsList) {
			if (event.key == "Home") {
				self.setSelectedIndex(0)
			} else {
				self.setSelectedIndex(self.state.matchingItems.length - 1);
			}
		} else {
				// return true to let the input field handle the keys
			return true;
		}
	}],
	[["ctrl+Space", "ctrl+shift+Space"], event => self.modifySelected(event.shiftKey ? -1 : 1)],
	[["Space", "shift+Space"], event => {
		const setting = self.settings[k.SpaceBehavior.Key];
		const isCommand = self.mode === "command";
			// when the mode is command, `query` will be empty, even though `/b`
			// has been typed in the search box.  the placeholder tells the user
			// to type a space to get into bookmark or history search, so always
			// insert one in that mode, whatever the spaceBehavior setting is.
			// command mode never has any results, so don't touch the selection
			// there either.  if there's selected text in the search box, don't
			// replace the text with a space and just move the selection instead.
		const allowSpace = !self.searchBox.getSelection()
			&& (isCommand
				|| (setting !== k.SpaceBehavior.Select
					&& !event.shiftKey
					&& !EmptyOrSpacePattern.test(self.state.query)));
		const currentSelection = self.state.selected;

		if (!isCommand && setting !== k.SpaceBehavior.Space) {
				// only the Space option prevents selection, so select the next
				// item either after inserting a space or immediately
			if (allowSpace) {
					// we're about to let the space be inserted, which will change
					// the searchBoxText and run setQuery(), resetting the selection
					// to the 0th item.  rather than racing that with a timeout,
					// tell setQuery() where to leave the selection instead.
				self.pendingSelectedIndex = currentSelection + 1;
			} else {
				self.modifySelected(event.shiftKey ? -1 : 1);
			}
		}

		return allowSpace;
	}]
];
const Manager = new ShortcutManager();
const Handlers = {
	[k.Shortcuts.CloseTab]: () => self.closeTab(selectedTab()),
	[k.Shortcuts.MoveTabLeft]: event => moveTab(-1, event.shiftKey),
	[k.Shortcuts.MoveTabRight]: event => moveTab(1, event.shiftKey),
	[k.Shortcuts.CopyURL]: () => self.copyItemURL(selectedTab(), false),
	[k.Shortcuts.CopyTitleURL]: () => self.copyItemURL(selectedTab(), true)
};
const ShiftShortcuts = {
	[k.Shortcuts.MoveTabLeft]: 1,
	[k.Shortcuts.MoveTabRight]: 1
};
const {
	OpenMenuCommand,
	OpenPopupCommand,
	FocusPopupCommand,
	PreviousTabCommand,
	NextTabCommand
} = k.CommandIDs;


	// the self module global will be set in handleEvent()
let self;


function selectedTab()
{
	return self.state.matchingItems[self.state.selected];
}


function openItem(
	event,
	modKey)
{
	self.openItem(selectedTab(), event.shiftKey, modKey);
}


function moveTab(
	direction,
	shiftKey)
{
	if (self.mode == "tabs") {
		self.moveTab(selectedTab(), direction, shiftKey);
	}
}


function joinKeys(
	modifiers,
	baseKey)
{
	return [].concat(modifiers).concat(baseKey).join("+");
}


function findShortcut(
	shortcuts,
	shortcutID)
{
	const {shortcut = ""} = shortcuts.find(({id}) => id == shortcutID) || {};

	return shortcut;
}


function createShiftedShortcut(
	shortcuts,
	shortcutID)
{
	const keys = findShortcut(shortcuts, shortcutID).split("+");
	const modifier = keys[0];
	const baseKey = keys.pop();

	return baseKey && joinKeys([modifier, "shift"], baseKey);
}


	// return the modifiers the user is holding down after pressing the shortcut
	// for commandID.  Chrome doesn't always have a shortcut for it (it never
	// assigns our default of alt-E for the menu on Windows, for instance, since
	// that opens its own menu), so fall back to the platform's default modifier.
	// without one, just pressing shift-W would move the selection.
function getHeldModifiers(
	{popup, shortcuts},
	commandID)
{
	const {modifiers = []} = (commandID == OpenMenuCommand)
		? popup
		: shortcuts.find(({id}) => id == commandID) || {};

	return modifiers.length ? modifiers : [k.DefaultPopupModifier];
}


	// return the shortcuts for moving down and up with the MRU key
function getMRUKeyShortcuts(
	shortcuts,
	modifiers,
	commandID)
{
	const mruSelectKey = shortcuts[k.Shortcuts.MRUSelect];
	const down = joinKeys(modifiers, mruSelectKey);
	const up = joinKeys(modifiers.concat("shift"), mruSelectKey);

		// when ctrl-tab opens the popup, ctrl-W has to keep closing the selected
		// tab, so don't override any of the customizable shortcuts there.  in
		// the menu, the MRU key takes precedence.
	if (commandID != OpenMenuCommand
			&& Object.keys(Handlers).some(id => shortcuts[id]
				&& areShortcutsIdentical(shortcuts[id], down))) {
		return [];
	}

	return [down, up];
}


export default {
		// commandID is the command whose shortcut opened the menu or popup
	update: function(
		settings,
		commandID = OpenMenuCommand)
	{
		const {shortcuts, chrome: {shortcuts: chromeShortcuts}} = settings;
		const heldModifiers = getHeldModifiers(settings.chrome, commandID);
			// shift reverses the direction of the MRU key, so if the popup's
			// shortcut includes it, the arrows should work with or without it
		const unshiftedModifiers = heldModifiers.filter(modifier => modifier != "shift");
		const [mruDown, mruUp] = getMRUKeyShortcuts(
			shortcuts,
			commandID == OpenMenuCommand ? heldModifiers : unshiftedModifiers,
			commandID
		);
		const selectDownShortcuts = [
			joinKeys(heldModifiers, "ArrowDown"),
			joinKeys(unshiftedModifiers, "ArrowDown"),
			mruDown,
			findShortcut(chromeShortcuts, PreviousTabCommand),
			findShortcut(chromeShortcuts, OpenPopupCommand),
			findShortcut(chromeShortcuts, FocusPopupCommand)
		];
		const selectUpShortcuts = [
			joinKeys(heldModifiers, "ArrowUp"),
			joinKeys(unshiftedModifiers, "ArrowUp"),
			mruUp,
			findShortcut(chromeShortcuts, NextTabCommand),
			createShiftedShortcut(chromeShortcuts, OpenPopupCommand),
			createShiftedShortcut(chromeShortcuts, FocusPopupCommand)
		];

			// first reset all the bindings, in case we're getting called
			// with updated settings, then bind the non-customizable keys
		Manager.unbindAll();
		Manager.bindAll(MenuBindings);

			// bind the customizable shortcuts
		Object.keys(shortcuts).forEach(id => {
			const handler = Handlers[id];
			const shortcut = [shortcuts[id]];

			if (handler) {
					// some customizable shortcuts use shift to unsuspend
					// the tab when performing the action
				if (id in ShiftShortcuts) {
					shortcut.push("shift+" + shortcut[0]);
				}

				Manager.bind(shortcut, handler);
			}
		});

			// add handlers for navigating up and down with the MRU key,
			// plus the modifiers used to open the window.  pass true to let
			// the app know the MRU key was used, so that when the modifier
			// up event happens, the selected tab will be switched to
			// (unlike the plain up/down arrow keys bound above).
		Manager.bind(selectDownShortcuts, () => self.modifySelected(1, true));
		Manager.bind(selectUpShortcuts, () => self.modifySelected(-1, true));
	},


	handleEvent: function(
		event,
		context)
	{
		self = context;

			// we only need to check for shortcuts if there's a modifier key
			// pressed or event.key is more than 1 char (ArrowUp, etc.)
		if (event.key.length > 1 || event.altKey || event.ctrlKey || event.metaKey ||
				event.shiftKey || event.key == " ") {
			return Manager.handleKeyEvent(event);
		}
	}
};
