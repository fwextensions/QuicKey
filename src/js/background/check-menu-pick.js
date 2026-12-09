	// how long after a pick to keep watching for the switch.  the menu sends
	// its two calls before its page goes away, and the browser usually carries
	// them out within a few ms, but the window only counts as focused once the
	// OS has activated it, which can take a few hundred ms on a Mac or a busy
	// machine.  since a switch that's been seen can't be undone by what the
	// user does next, there's no cost to giving it plenty of time.
export const WatchTime = 2000;


async function getTabAndWindow(
	tabID)
{
	const tab = await chrome.tabs.get(tabID);
	const window = await chrome.windows.get(tab.windowId);

	return { tab, window };
}


	// the menu can't tell whether picking a tab worked.  in #170 and #173,
	// focusing the tab's window closed the menu and destroyed its page before
	// the tab was activated, so nothing in the page ran afterwards, and the
	// focus event it had already sent made a failed pick look like a good one.
	// the background outlives the menu, so it watches from the moment the menu
	// says what it picked: if the picked tab is never activated, or its window
	// never focused, it sends focus-failed.  only failures are sent, to keep
	// the event volume down; the menu's focus and focus-mru events are the
	// denominator.
	//
	// this watches for the switch happening rather than looking once at the
	// end, so a user who picks a tab and then quickly moves on, with the toggle
	// shortcut, ctrl-tab or another app, isn't counted as a failure.
	//
	// pick is the tab the menu picked and the ID of the window that was
	// focused when the menu opened, or a promise of it.  resolves to the event's params if one was sent, so the
	// tests can check it.  wait is swappable so the tests can act during it.
export default async function checkMenuPick(
	{ tabID, menuWindowID },
	tracker,
	wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)))
{
	if (typeof tabID != "number") {
		return null;
	}

	let tabActivated = false;
	const focusedWindowIDs = new Set();
	const onActivated = ({ tabId }) => {
		if (tabId === tabID) {
			tabActivated = true;
		}
	};
	const onFocusChanged = (windowId) => focusedWindowIDs.add(windowId);

		// listen before looking at anything, since the switch may already be
		// under way by the time the first get() answers
	chrome.tabs.onActivated.addListener(onActivated);
	chrome.windows.onFocusChanged.addListener(onFocusChanged);

	try {
		let before;
		let after;

		try {
				// a tab that's already active in its window won't fire
				// onActivated, and in the same-window case the window is
				// already focused and won't fire onFocusChanged, so count what
				// already holds.  the pick message and the menu's calls take
				// separate routes, so the switch may have happened before the
				// listeners above were added.  this is read after they were,
				// so it sees that too.
			before = await getTabAndWindow(tabID);
			await wait(WatchTime);
				// only for where the tab is now and whether it still exists.
				// its state isn't counted, since a user whose pick failed may
				// have clicked the tab themselves by now.
			after = await getTabAndWindow(tabID);
		} catch (error) {
				// the tab or its window closed in the meantime, so there's no
				// telling whether the pick worked
			return null;
		}

		const windowID = after.tab.windowId;
			// this may be a promise that resolved long ago
		const menuWindow = await menuWindowID;
		const inMenuWindow = typeof menuWindow == "number" && windowID === menuWindow;
		const tabWasActive = tabActivated || before.tab.active;
			// a tab in the window the menu opened over doesn't need that window
			// to be focused again, since the user was already in it.  on some
			// macOS setups, possibly fullscreen windows, Chrome and Chromium
			// report that window as unfocused while the menu is open, and then
			// fire no onFocusChanged when the menu closes and it gets focus
			// back, which counted good picks as failures.
			// the same-window failure in #170 and #173 was the tab never being
			// activated, which tabWasActive still catches.
		const windowWasFocused = inMenuWindow
			|| focusedWindowIDs.has(windowID)
			|| (before.window.focused && before.tab.windowId === windowID);

		if (tabWasActive && windowWasFocused) {
			return null;
		}

		const params = {
			tab_active: tabWasActive,
			window_focused: windowWasFocused
		};

			// a fullscreen window on macOS lives in its own Space, which may
			// change how focusing it behaves, so say what state it was in
		if (typeof after.window.state == "string") {
			params.window_state = after.window.state;
		}

		if (typeof menuWindow == "number") {
				// whether the picked tab was in a different window from the one
				// the menu opened over.  the bug looked different on Windows and
				// macOS depending on this.  it's left out when unknown, since GA
				// would get a null as the string "null".
			params.other_window = windowID !== menuWindow;
		}

		tracker.event("focus-failed", params);

		return params;
	} finally {
		chrome.tabs.onActivated.removeListener(onActivated);
		chrome.windows.onFocusChanged.removeListener(onFocusChanged);
	}
}
