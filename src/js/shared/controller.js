import control from "@/shared/control";
import state from "@/shared/state";
import { addTab } from "@/shared/addTab";
import initTabEvents from "@/shared/tabEventHandlers";
import initCommands, { toggleRecentTabs } from "@/shared/commandHandlers";
import popupWindow from "@/background/popup-window";
import { isPopupWindow } from "@/background/popup-utils";

	// the methods the popup calls on whichever context holds control, through
	// createControllerClient().  add any new ones to ControllerApiNames in
	// controller-api.js.  a call that comes over ipc gets its channel as an
	// extra last argument, so don't rely on an argument being undefined.
const api = {
	getActiveTab: () => state.activeTab,

		// the user picked a tab, so add it to recents now instead of waiting
		// for the dwell time
	flushAddTab: () => {
		addTab.flush();
	},

	stopNavigatingRecents: () => {
		state.navigatingRecents = false;
	},
};


	// start from what the popup page knows about itself, instead of the
	// defaults in state.js and popup-window.js.  the worker that died had kept
	// its own copy of all this, and it's gone.  this runs before any events that
	// were waiting for control are handled.
function applyHandoff({
	visible,
	size,
	activeTab,
	navigatingRecents})
{
	state.navigatingRecents = navigatingRecents;
	state.activeTab = activeTab;
	popupWindow.takeOver({ visible, size });

	if (!activeTab) {
			// a hidden popup doesn't know which tab is active, since the user
			// has probably moved on from the one it was opened over.  nothing
			// waits for this, and a tab that's recorded meanwhile is newer.
		chrome.tabs.query({ active: true, lastFocusedWindow: true })
			.then(([tab]) => {
				if (tab && !isPopupWindow(tab)) {
					state.activeTab ??= tab;
				}
			})
			.catch(() => {});
	}
}


	// the controller handles the browser's tab events and the keyboard
	// commands.  the worker and the hidden popup page each start one, but only
	// the context holding the control lock acts on events; the other's
	// listeners stay attached and do nothing.  if the worker dies, the popup
	// inherits the lock and its controller takes over.
	//
	// popupLink is how the controller reaches the popup or toolbar menu:
	//   isPopupConnected() - whether the popup window's page is open, or is
	//     about to be, because its window was just created
	//   isPopupReady() - whether that page has loaded and can act on messages
	//   isMenuConnected() - whether the toolbar menu is open
	//   notify(name, payload) - send a message to the menu, if it's open, or
	//     else the popup.  returns a promise for whether it was delivered, or
	//     will be, when it's from a shortcut and the popup isn't ready yet.
	//
	// getHandoff is only passed by the popup page.  it's called when the page
	// takes control, and returns what the page knows that the worker had been
	// keeping track of:
	//   visible - whether the popup is showing
	//   size - the last { width, height } it asked for, or null
	//   activeTab - the tab it was opened over, or null if it's hidden
	//   navigatingRecents - whether the user is in the middle of that
	//
	// returns the controller: its state, the api the popup calls, and
	// toggleRecentTabs().
export function startController({
	popupLink,
	getHandoff })
{
		// each init function adds its module's listeners, which are gated on
		// control, and can return a function to call once this context holds it
	const startFuncs = [initTabEvents, initCommands]
		.map((init) => init({ popupLink }));

	control.claimWhenAvailable(() => {
		getHandoff && applyHandoff(getHandoff());
		startFuncs.forEach((start) => typeof start === "function" && start());
	});

	return {
		state,
		api,
		toggleRecentTabs,
	};
}
