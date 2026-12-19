	// move a tab next to the active tab, to its right when direction is 1 and
	// its left when it's -1, resolving to the moved tab, or to null when an open
	// tab is already where it would go, or when there's no tab, as when the move
	// shortcut is pressed with nothing selected in the results.
	//
	// a closed tab from chrome.sessions has no tab ID, and passing tabs.move()
	// an undefined ID throws "No matching signature".  so restore a closed tab
	// first and move the tab that comes back.  the restored tab can land to the
	// active tab's left, which shifts the active tab's index, so get the
	// active tab again before working out where to put it.
export default async function moveTabNextTo(
	tab,
	direction,
	activeTab)
{
	if (!tab) {
		return null;
	}

	let movingTab = tab;
	let targetTab = activeTab;

	if (tab.sessionId) {
		const session = await chrome.sessions.restore(tab.sessionId);

		if (!session?.tab) {
				// the session was a whole window, which can't be moved into
				// the active tab's window as one tab
			return null;
		}

		movingTab = session.tab;
		targetTab = await chrome.tabs.get(activeTab.id);
	}

		// if the active tab is at 0, and we want to move another tab to the
		// left of it, force that index to be 0, which shifts the active tab to
		// index: 1
	let index = Math.max(0, targetTab.index + direction);

	if (movingTab.windowId == targetTab.windowId) {
		if (index == movingTab.index) {
				// the tab's already where the user is trying to move it.  a
				// restored tab still needs to be focused, so return it.
			return tab.sessionId ? movingTab : null;
		} else if ((movingTab.index < targetTab.index && direction > 0) ||
				(movingTab.index > targetTab.index && direction < 0)) {
				// the moved tab is in the same window and is to the left of the
				// active one and the user wants to move it to the right, or the
				// tab is to the right and they want to move it to the left, so
				// just set index to the active tab's position, since removing
				// the moved tab will shift the active one's index to the left
				// before the moved one is re-inserted
			index = targetTab.index;
		}
	} else if (direction < 0) {
			// the user wants to move a tab from another window to the active
			// tab's left, so use its index, which will shift it to the right of
			// the moved tab
		index = targetTab.index;
	}

	const movedTab = await chrome.tabs.move(movingTab.id, {
		windowId: targetTab.windowId,
		index
	});

		// annoyingly, this is returned as an array in FF
	return Array.isArray(movedTab)
		? movedTab[0]
		: movedTab;
}
