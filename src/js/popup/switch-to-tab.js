	// make a tab active and bring its window forward, resolving to the updated
	// tab.  how the two calls are made depends on which UI is asking.
	//
	// the toolbar menu is an action popup, and Chrome closes it and destroys
	// its page as soon as it loses focus.  focusing a browser window takes focus
	// from it, so a tabs.update() chained behind windows.update() may never be
	// sent: the menu closes and the user is left on the tab they started from
	// (#170, #173).  v2.0.2 didn't have this problem because the background made
	// both calls, and it outlives the menu.  so from the menu, send both calls
	// before waiting on either, since the browser carries out a call it has
	// already received even if the page that sent it is gone.
	//
	// either way, the window comes first: bring the tab's window forward
	// *before* focusing the tab, since activating the window can sometimes put
	// keyboard focus on the very first tab button on macOS 10.14 (could never
	// repro on 10.12).  then focus the tab, which should fix any focus issues.
	// the browser handles the menu's two calls in the order they were sent, so
	// it still sees that sequence.
	//
	// the popup window is only hidden, never destroyed, so it can go on waiting
	// for the window to be focused before it activates the tab.
export default function switchToTab(
	tab,
	options,
	fromMenu)
{
	const tabUpdate = { active: true, ...options };

	if (fromMenu) {
		const windowFocused = chrome.windows.update(tab.windowId, { focused: true });
		const tabActivated = chrome.tabs.update(tab.id, tabUpdate);

		return Promise.all([windowFocused, tabActivated])
			.then(([, activeTab]) => activeTab);
	}

	return chrome.windows.update(tab.windowId, { focused: true })
		.then(() => chrome.tabs.update(tab.id, tabUpdate));
}
