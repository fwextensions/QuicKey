import control from "@/shared/control";
import state from "@/shared/state";
import { addTab } from "@/shared/addTab";
import { MessageTarget } from "@/shared/eventController";
import initTabEvents from "@/shared/tabEventHandlers";
import initCommands, { toggleRecentTabs } from "@/shared/commandHandlers";

	// the methods the popup calls on whichever context holds control.  each
	// takes a single payload object.
const api = {
	getActiveTab: () => state.activeTab,

	executeAddTab: () => {
		addTab.flush();
	},

	stopNavigatingRecents: () => {
		state.navigatingRecents = false;
	},
};


	// the controller handles the browser's tab events and the keyboard
	// commands.  the worker and the hidden popup page each start one, but only
	// the context holding the control lock acts on events; the other's
	// listeners stay attached and do nothing.  if the worker dies, the popup
	// inherits the lock and its controller takes over.
	//
	// popupLink is how the controller reaches the popup or toolbar menu:
	//   isPopupConnected() - whether the popup window's page is open
	//   isMenuConnected() - whether the toolbar menu is open
	//   notify(name, payload) - send a message to the menu, if it's open, or
	//     else the popup.  returns a promise for whether it was delivered.
	//
	// returns the controller: its state, the api the popup calls, and
	// sendMessage(), which the popup uses to call that api in whichever
	// context holds control.
export function startController({
	popupLink })
{
	const runtimeMessage = new MessageTarget();
		// each init function adds its module's listeners, which are gated on
		// control, and can return a function to call once this context holds it
	const startFuncs = [initTabEvents, initCommands]
		.map((init) => init({ popupLink }));

	function handleMessage(
		{ message, ...payload },
		sender,
		sendResponse)
	{
		if (Object.hasOwn(api, message)) {
			sendResponse(api[message](payload));
		}
	}

	control.claimWhenAvailable(() => {
		startFuncs.forEach((start) => typeof start === "function" && start());
		runtimeMessage.addListener(handleMessage);
	});

	return {
		state,
		api,
		toggleRecentTabs,
		sendMessage: runtimeMessage.sendMessage,
	};
}
