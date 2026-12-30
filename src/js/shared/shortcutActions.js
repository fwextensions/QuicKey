import { CommandIDs } from "@/background/constants";

const {
	OpenPopupCommand,
	FocusPopupCommand,
	PreviousTabCommand,
	NextTabCommand,
} = CommandIDs;

	// the steps commandHandlers.js can take in response to a command.  a command
	// is what the user asks for by pressing a shortcut, like opening the popup.
	// an action is how to do that, given what's open at the time.  the user never
	// chooses between creating the popup and showing it, for instance.
export const Action = {
		// make a popup window, since there isn't one.  focusSearch is true if
		// it's being opened to search, so the first item shouldn't be selected.
	CreatePopup: "create-popup",
		// tell the page of the popup window that already exists, but doesn't
		// have the focus, to show it.  this has focusSearch too.
	ShowPopup: "show-popup",
		// move the selection in the menu or the popup.  a direction of 1 is
		// down.  closeIfUndelivered says to close the popup if it can't be told.
	MoveSelection: "move-selection",
		// step to the next or previous recent tab, without the popup.
		// direction is for recentTabs.navigate(), where -1 is further back.
	NavigateRecents: "navigate-recents",
		// step through the recent tabs in the popup, opening it if needed.
		// direction is for the popup's selection, as in MoveSelection.
	NavigateRecentsInPopup: "navigate-recents-in-popup",
	Nothing: "nothing",
};


function getOpenAction(
	focusSearch,
	{ popupExists, popupFocused, popupOpening, menuConnected })
{
	if (!popupExists) {
		return { type: Action.CreatePopup, focusSearch };
	}

	if (menuConnected) {
			// the menu is open, so route the shortcut to it as a selection
			// change instead of showing the popup window.  messages go to the
			// menu first, and it can't handle showWindow (it has no popupWindow
			// connection), so sending it would just throw in the menu and
			// nothing would appear.
		return { type: Action.MoveSelection, direction: 1 };
	}

	if (!popupFocused && !popupOpening) {
		return { type: Action.ShowPopup, focusSearch };
	}

		// the popup is open and focused, or is about to be, so use the shortcut
		// to move the selection DOWN
	return { type: Action.MoveSelection, direction: 1, closeIfUndelivered: true };
}


function getNavigateAction(
	direction,
	{ popupConnected, popupVisible, menuConnected, navigatingRecents, navigateWithPopup, isIconNormal })
{
		// for recentTabs.navigate(), -1 is further back in the stack, but for
		// the menu and popup, 1 is moving the selection down, which is
		// equivalent to going further back in the stack, so negate the value
	const selectionDirection = -direction;

	if ((popupConnected && popupVisible && !navigatingRecents) || menuConnected) {
		return { type: Action.MoveSelection, direction: selectionDirection };
	}

	if (navigateWithPopup) {
			// when navigating with recents, we want to ignore the "next"
			// direction if the window isn't currently visible, since that
			// would just mean navigating to the currently active tab
		return direction == -1 || popupVisible
			? { type: Action.NavigateRecentsInPopup, direction: selectionDirection }
			: { type: Action.Nothing };
	}

		// we only want to invert the icon and start navigating if the user is
		// going backwards or is going forwards before the cooldown ends
	return direction == -1 || !isIconNormal
		? { type: Action.NavigateRecents, direction }
		: { type: Action.Nothing };
}


	// decide which action a command calls for, given the state of the popup and
	// the menu when it's handled.  this only decides, and has no effects, so every
	// case can be tested as a table.  nothing here remembers the state from one
	// command to the next, since a copy could go stale.
	//
	// the toggle shortcut isn't here, since it always does the same thing.  nor
	// is ignoring the shortcuts while the menu is open, since handleCommand()
	// does that for all of them before they're queued.
	//
	// the state for opening the popup:
	//   popupExists - whether there's a popup window, even a hidden one
	//   popupFocused - whether it has the focus.  only matters if it exists.
	//   popupOpening - whether it's showing, but its page is still loading.  it
	//     can look like it doesn't have the focus then, since a new tab doesn't
	//     have a URL at first.
	//   menuConnected - whether messages will go to the menu
	//
	// and for the previous and next tab shortcuts:
	//   popupConnected - whether the popup's page has connected its port
	//   popupVisible - whether the popup window is showing
	//   menuConnected - as above
	//   navigatingRecents - whether the user is already stepping through them
	//   navigateWithPopup - the setting for doing that in the popup
	//   isIconNormal - false for a short time after switching tabs this way
export default function getShortcutAction(
	command,
	state)
{
	switch (command) {
		case OpenPopupCommand:
		case FocusPopupCommand:
			return getOpenAction(command === FocusPopupCommand, state);

		case PreviousTabCommand:
			return getNavigateAction(-1, state);

		case NextTabCommand:
			return getNavigateAction(1, state);

		default:
			return { type: Action.Nothing };
	}
}
