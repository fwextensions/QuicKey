import { describe, it, expect, beforeEach, vi } from "vitest";
import { resetContexts, createContext } from "../support/context";
import popupWindow from "@/background/popup-window";

	// the popupLink that background.js gives its controller: the controller's
	// messages to the popup go over the port the popup's page connected, or
	// the toolbar menu's port when it's open, and the controller is told
	// whether each one could be delivered.  this loads the real background.js
	// and controller; window management, the toolbar icon and the startup
	// sequence are out of scope, so those modules are mocked.

vi.mock("@/background/popup-window", () => ({
	default: {
		tabID: 0,
		isVisible: false,
		hideBehavior: "behind",
		seedSize: vi.fn(() => Promise.resolve()),
		isOpen: vi.fn(() => Promise.resolve(false)),
		create: vi.fn(() => Promise.resolve({})),
		close: vi.fn(() => Promise.resolve()),
		show: vi.fn(() => Promise.resolve({})),
		on: vi.fn(),
		loadHideBehavior: vi.fn(),
	},
}));

vi.mock("@/background/toolbar-icon", () => ({
	default: {
		isNormal: true,
		setColorScheme: vi.fn(() => Promise.resolve()),
		setNormalIcon: vi.fn(() => Promise.resolve()),
		invertFor: vi.fn(() => Promise.resolve()),
		showTabCount: vi.fn(() => Promise.resolve()),
		updateTabCount: vi.fn(() => Promise.resolve()),
		resyncTabCount: vi.fn(() => Promise.resolve()),
	},
}));

vi.mock("@/background/settings", () => ({
	default: {
		get: () => Promise.resolve({
			showTabCount: false,
			hidePopupBehavior: "behind",
			currentWindowLimitRecents: false,
			navigateRecentsWithPopup: false,
		}),
	},
}));

	// the global error listeners need a window, and have their own tests
vi.mock("@/lib/error-handler", () => ({}));
vi.mock("@/background/startup", () => ({ default: vi.fn(() => Promise.resolve()) }));
vi.mock("@/background/check-menu-pick", () => ({
	default: vi.fn(() => Promise.resolve(null)),
}));


const OpenPopupCommand = "010-open-popup-window";
	// the popup window, open and focused, so the open-popup shortcut moves
	// its selection down instead of opening another one
const PopupTab = {
	id: 9,
	url: "chrome-extension://quickeyfakeextensionidaaaaaaaaaa/popup.html?props=%7B%7D",
	windowId: 2,
	windowType: "popup",
	active: true,
};
const Tabs = [
	PopupTab,
	{ id: 1, url: "https://a.example.com/", windowId: 1 },
	{ id: 3, url: "https://c.example.com/", windowId: 1 },
];


async function flush(
	times = 6)
{
	for (let i = 0; i < times; i++) {
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
}

	// a stand-in for the port popup/init.js connects as soon as the page loads
function connectPort(
	name)
{
	const messageListeners = [];
	const disconnectListeners = [];
	const port = {
		name,
		postMessage: vi.fn(),
		onMessage: { addListener: (fn) => messageListeners.push(fn) },
		onDisconnect: { addListener: (fn) => disconnectListeners.push(fn) },
			// close the page the way picking an item does.  without the message,
			// closing it this soon would be taken for a double-press.
		closeByPick: () => {
			messageListeners.forEach((fn) => fn("pickedItem", port));
			disconnectListeners.forEach((fn) => fn(port));
		},
	};

	chrome.runtime.onConnect.dispatch(port);

	return port;
}


beforeEach(async () => {
	vi.clearAllMocks();
	resetContexts({ tabs: Tabs });
	popupWindow.isOpen.mockResolvedValue(true);

	await createContext("/background.html", () => import("@/background/background"));
	await flush();
});


describe("the controller's messages to the popup", () => {
	it("go over the popup's port, naming the method to call", async () => {
		const port = connectPort("popup");

		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(port.postMessage).toHaveBeenCalledExactlyOnceWith({ message: "modifySelected", direction: 1 });
		expect(popupWindow.close).not.toHaveBeenCalled();
	});

	it("go to the menu instead, when it's open", async () => {
		const popupPort = connectPort("popup");
		const menuPort = connectPort("menu");

			// activating a different tab tells the open popup to reload its
			// list, and the menu takes priority over the popup window
		chrome.tabs.onActivated.dispatch({ tabId: 1, windowId: 1 });
		await flush();

		expect(menuPort.postMessage).toHaveBeenCalledExactlyOnceWith({ message: "tabActivated" });
		expect(popupPort.postMessage).not.toHaveBeenCalled();
	});

	it("go to the newer menu when an older one's port closes late", async () => {
		const popupPort = connectPort("popup");
		const oldMenuPort = connectPort("menu");
		const newMenuPort = connectPort("menu");

		oldMenuPort.closeByPick();
		chrome.tabs.onActivated.dispatch({ tabId: 1, windowId: 1 });
		await flush();

		expect(newMenuPort.postMessage).toHaveBeenCalledExactlyOnceWith({ message: "tabActivated" });
		expect(popupPort.postMessage).not.toHaveBeenCalled();

			// with no menu open, they go back to the popup
		newMenuPort.closeByPick();
		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupPort.postMessage)
			.toHaveBeenCalledExactlyOnceWith({ message: "modifySelected", direction: 1 });
		expect(newMenuPort.postMessage).toHaveBeenCalledOnce();
	});

	it("close the popup window when its port can't deliver them", async () => {
		const port = connectPort("popup");

		port.postMessage.mockImplementation(() => {
			throw new Error("Attempting to use a disconnected port object");
		});
		vi.spyOn(console, "error").mockImplementation(() => {});
		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupWindow.close).toHaveBeenCalledExactlyOnceWith("modify-selected-failed");
	});

	it("close the popup window when no port is connected", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupWindow.close).toHaveBeenCalledExactlyOnceWith("modify-selected-failed");
	});
});
