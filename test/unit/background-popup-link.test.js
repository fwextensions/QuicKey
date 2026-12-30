import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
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
			// what the popup's page posts once its tabs have loaded
		sayReady: () => messageListeners.forEach((fn) => fn("popupReady", port)),
		disconnect: () => disconnectListeners.forEach((fn) => fn(port)),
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

function connectReadyPopup()
{
	const port = connectPort("popup");

	port.sayReady();

	return port;
}

	// call what background.js added for one of popupWindow's events
function emitPopupEvent(
	type)
{
	popupWindow.on.mock.calls
		.filter(([types]) => [types].flat().includes(type))
		.forEach(([, callback]) => callback());
}

async function pressOpenPopup()
{
	chrome.commands.onCommand.dispatch(OpenPopupCommand);
	await flush();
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
		const port = connectReadyPopup();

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
		const popupPort = connectReadyPopup();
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
		const port = connectReadyPopup();

		port.postMessage.mockImplementation(() => {
			throw new Error("Attempting to use a disconnected port object");
		});
		vi.spyOn(console, "error").mockImplementation(() => {});
		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupWindow.close).toHaveBeenCalledExactlyOnceWith("modify-selected-failed");
	});

	it("close the popup window when no port is connected, and it isn't still opening", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupWindow.close).toHaveBeenCalledExactlyOnceWith("modify-selected-failed");
	});
});


	// the popup's page can't act on a shortcut until its tabs have loaded, and has
	// no port at all for a moment after its window is created
describe("a shortcut pressed before the popup's page is ready", () => {
	const MoveDown = { message: "modifySelected", direction: 1 };

	beforeEach(() => {
		vi.spyOn(console, "error").mockImplementation(() => {});
	});

	afterEach(() => {
		vi.restoreAllMocks();
		popupWindow.isVisible = false;
	});

	it("is held until it is, and then sent once", async () => {
		const port = connectPort("popup");

		await pressOpenPopup();
		await pressOpenPopup();
		expect(port.postMessage).not.toHaveBeenCalled();

		port.sayReady();
		expect(port.postMessage.mock.calls).toEqual([[MoveDown], [MoveDown]]);

		port.sayReady();
		expect(port.postMessage).toHaveBeenCalledTimes(2);

		await pressOpenPopup();
		expect(port.postMessage).toHaveBeenCalledTimes(3);
		expect(popupWindow.close).not.toHaveBeenCalled();
	});

	it("doesn't close a window whose page hasn't connected yet", async () => {
		emitPopupEvent("create");
		await pressOpenPopup();
		expect(popupWindow.close).not.toHaveBeenCalled();

		const port = connectPort("popup");

		expect(port.postMessage).not.toHaveBeenCalled();
		port.sayReady();
		expect(port.postMessage).toHaveBeenCalledExactlyOnceWith(MoveDown);
	});

	it("moves the selection even if the new window's tab has no URL yet", async () => {
		popupWindow.isVisible = true;
		emitPopupEvent("create");
		vi.spyOn(chrome.tabs, "query").mockResolvedValue([{ id: 9, url: "", windowId: 2, active: true }]);
		await pressOpenPopup();

		const port = connectPort("popup");

		port.sayReady();
		expect(port.postMessage).toHaveBeenCalledExactlyOnceWith(MoveDown);
	});

	it("closes a window whose page still hasn't connected after 10 s", async () => {
		const now = Date.now();

		emitPopupEvent("create");
		vi.spyOn(Date, "now").mockReturnValue(now + 10100);
		await pressOpenPopup();

		expect(popupWindow.close).toHaveBeenCalledExactlyOnceWith("modify-selected-failed");
	});

	it("is dropped if the page takes over 5 s", async () => {
		const port = connectPort("popup");
		const now = Date.now();

		await pressOpenPopup();
		vi.spyOn(Date, "now").mockReturnValue(now + 5100);
		port.sayReady();

		expect(port.postMessage).not.toHaveBeenCalled();
	});

	it("is dropped when the popup closes", async () => {
		const port = connectPort("popup");

		await pressOpenPopup();
		emitPopupEvent("close");
		port.sayReady();

		expect(port.postMessage).not.toHaveBeenCalled();
	});

	it("is dropped if the popup was hidden in the meantime, so it can't bring it back", async () => {
		const port = connectPort("popup");

		popupWindow.isVisible = true;
		await pressOpenPopup();
		popupWindow.isVisible = false;
		port.sayReady();

		expect(port.postMessage).not.toHaveBeenCalled();
	});

	it("still shows the popup if it was pressed after the popup was hidden", async () => {
		const port = connectPort("popup");

			// the popup is behind the user's window, and hasn't loaded yet
		vi.spyOn(chrome.tabs, "query").mockResolvedValue([Tabs[1]]);
		await pressOpenPopup();
		port.sayReady();

		expect(port.postMessage).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ message: "showWindow", activeTab: Tabs[1] }));
	});

	it("isn't sent to the next popup if this one's page goes away", async () => {
		const oldPort = connectPort("popup");

		await pressOpenPopup();
		oldPort.disconnect();

		const newPort = connectPort("popup");

		newPort.sayReady();
		expect(newPort.postMessage).not.toHaveBeenCalled();
	});

	it("is held again when a new page connects", async () => {
		connectReadyPopup();

		const port = connectPort("popup");

		await pressOpenPopup();
		expect(port.postMessage).not.toHaveBeenCalled();
	});

		// news that isn't from a shortcut goes straight to the page, as before
	it("doesn't hold up a tab being activated", async () => {
		const port = connectPort("popup");

		chrome.tabs.onActivated.dispatch({ tabId: 1, windowId: 1 });
		await flush();

		expect(port.postMessage).toHaveBeenCalledExactlyOnceWith({ message: "tabActivated" });
	});
});
