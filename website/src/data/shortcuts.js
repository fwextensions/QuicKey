// Every default shortcut shown on the site lives in this file.  The home page
// cards and the cheat sheet at /shortcuts/ are both generated from it, so a
// changed default only needs to be updated here (and in the guide's prose).
//
// A combo is the keys pressed together.  keys() takes the combo for Windows,
// then optionally the ones for macOS and Linux, when they're different.  Linux
// falls back to the Windows combo.

function keys(
	win,
	mac,
	linux)
{
	return { win, ...(mac && { mac }), ...(linux && { linux }) };
}

export const OSNames = [
	["win", "Windows"],
	["mac", "macOS"],
	["linux", "Linux"],
];

export const shortcuts = {
	openPopup: keys(["alt", "Q"], ["ctrl", "Q"]),
	popupModifier: keys(["alt"], ["ctrl"]),
	focusSearch: keys(["alt", "W"], ["ctrl", "W"]),
	toggleRecent: keys(["alt", "Z"], ["ctrl", "S"]),
	closeTab: keys(["ctrl", "W"], ["cmd", "ctrl", "W"], ["ctrl", "alt", "W"]),
	deleteItem: keys(["ctrl", "W"], ["cmd", "ctrl", "W"]),
	moveTabLeft: keys(["ctrl", "["]),
	moveTabRight: keys(["ctrl", "]"]),
	copyURL: keys(["ctrl", "C"], ["cmd", "C"]),
	copyTitleURL: keys(["ctrl", "shift", "C"], ["cmd", "shift", "C"]),
	openInNewTab: keys(["ctrl", "enter"], ["cmd", "enter"]),
	openInNewWindow: keys(["shift", "enter"]),
	searchBookmarks: keys(["/", "b", "space"]),
	searchHistory: keys(["/", "h", "space"]),
	ctrlTab: keys(["ctrl", "tab"]),
};

const s = shortcuts;

// Each row lists one or more alternative combos that do the same thing.
export const groups = [
	{
		id: "recent",
		title: "Recent tabs",
		blurb: "A menu of the last 50 tabs you visited, in order of recency.",
		guide: "mru",
		rows: [
			{ combos: [s.openPopup], action: "Open the recent tabs menu.  Keep holding the modifier key." },
			{ combos: [keys(["Q"]), keys(["↓"])], action: "Move down through the list" },
			{ combos: [keys(["shift", "Q"]), keys(["↑"])], action: "Move up through the list" },
			{ combos: [s.popupModifier], action: "Release to switch to the selected tab" },
			{ combos: [s.toggleRecent], action: "Switch between the two most recent tabs" },
		],
	},
	{
		id: "search",
		title: "Search",
		blurb: "Quicksilver-style ranking, so a few letters find the right tab.",
		guide: "search-for-a-tab-quickly",
		rows: [
			{ combos: [s.focusSearch], action: "Open the search box" },
			{ combos: [keys(["↓"]), keys(["space"]), keys(["ctrl", "N"]), keys(["ctrl", "J"])], action: "Move down the list" },
			{ combos: [keys(["↑"]), keys(["shift", "space"]), keys(["ctrl", "P"]), keys(["ctrl", "K"])], action: "Move up the list" },
			{ combos: [keys(["pg dn"]), keys(["pg up"])], action: "Page down or up the list" },
			{ combos: [keys(["home"]), keys(["end"])], action: "Go to the top or bottom of the list" },
			{ combos: [keys(["enter"])], action: "Switch to the selected tab" },
			{ combos: [keys(["esc"])], action: "Clear the search or close the popup" },
		],
	},
	{
		id: "manage",
		title: "Manage tabs",
		blurb: "Close, move and copy without reaching for the mouse.",
		guide: "close-and-reopen-tabs",
		rows: [
			{ combos: [s.closeTab], action: "Close the selected tab" },
			{ combos: [s.moveTabLeft], action: "Move the selected tab to the left of the current one" },
			{ combos: [s.moveTabRight], action: "Move it to the right" },
			{ combos: [s.copyURL], action: "Copy the URL" },
			{ combos: [s.copyTitleURL], action: "Copy the title and URL" },
		],
	},
	{
		id: "bookmarks",
		title: "Bookmarks and history",
		blurb: "Search bookmarks or the last 2000 pages of history from the same box.",
		guide: "bookmarks",
		rows: [
			{ combos: [s.searchBookmarks], action: "Search bookmarks" },
			{ combos: [s.searchHistory], action: "Search the browser history" },
			{ combos: [keys(["enter"])], action: "Open in the current tab" },
			{ combos: [s.openInNewTab], action: "Open in a new tab" },
			{ combos: [s.openInNewWindow], action: "Open in a new window" },
			{ combos: [s.deleteItem], action: "Delete the selected bookmark or history item" },
		],
	},
];
