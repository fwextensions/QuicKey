import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { resetContexts, createContext } from "../support/context";
import { createPopupLinkFake } from "../support/popup-link";
import { replayAtTime } from "@/shared/eventTime";
import popupWindow from "@/background/popup-window";
import settings from "@/background/settings";
import toolbarIcon from "@/background/toolbar-icon";

	// the full worker/popup coordination story, driven through the real
	// controller graph (control, controlledEvent, tabEventHandlers,
	// commandHandlers, recent-tabs, quickey-storage) in two simulated
	// contexts: a service worker at /background.html and a popup at
	// /popup.html.  the two module graphs are independent -- each has its own
	// control.isHeld() -- but share one chrome fake and one lock manager,
	// exactly like production.  window management and the toolbar icon are
	// out of scope here, so those leaf modules are mocked.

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
		loadHideBehavior: vi.fn(function(value) { this.hideBehavior = value; }),
		takeOver: vi.fn(function({ visible }) { this.isVisible = visible; }),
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
	},
}));

	// the real settings module derives chrome shortcut info that's irrelevant
	// here; commandHandlers only reads these four keys once it takes control
const DefaultSettings = {
	showTabCount: false,
	hidePopupBehavior: "behind",
	currentWindowLimitRecents: false,
	navigateRecentsWithPopup: false,
};

vi.mock("@/background/settings", () => ({
	default: {
		get: vi.fn(() => Promise.resolve(DefaultSettings)),
	},
}));

	// record the calls the popup makes to the worker over ipc, since the
	// chrome fake doesn't connect ports between contexts
const ipcCalls = vi.hoisted(() => []);

vi.mock("@/lib/ipc", () => ({
	connect: (channelName) => ({
		call: (name, ...args) => {
			ipcCalls.push([channelName, name, ...args]);

			return Promise.resolve();
		},
		receive: () => {},
	}),
}));

const OpenPopupCommand = "010-open-popup-window";
const PreviousTabCommand = "1-previous-tab";

	// several macrotasks, so multi-step promise chains (storage init, lock
	// grants, controlHeldFuncs) fully settle
async function flush(
	times = 4)
{
	for (let i = 0; i < times; i++) {
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
}

	// stand up one extension context: import the graph, start the controller
	// the way background.js and the popup page do, and hand back the modules
	// the tests poke at
function loadContext(
	pathname,
	{ getHandoff, popupLink = createPopupLinkFake() } = {},
		// called right after the controller starts, before it has control
	onStarted)
{
	return createContext(pathname, async () => {
		const { startController } = await import("@/shared/controller");
		const { createControllerClient } = await import("@/shared/controller-api");
		const control = (await import("@/shared/control")).default;
		const recentTabs = (await import("@/background/recent-tabs")).default;
		const controller = startController({ popupLink, getHandoff });

		expect(control.isHeld()).toBe(false);
		onStarted?.();

		return {
			control,
			state: controller.state,
			recentTabs,
			toggleRecentTabs: controller.toggleRecentTabs,
				// what the popup page uses to call the controller
			client: createControllerClient(() => controller),
			popupLink,
		};
	});
}

	// a minimal stand-in for the port the menu connects when it opens.
	// disconnect() fires the onDisconnect listeners, like the real port
	// does in every other context when the menu closes.
function makeMenuPort()
{
	const disconnectListeners = new Set();

	return {
		name: "menu",
		postMessage: () => {},
		onMessage: { addListener: () => {} },
		onDisconnect: { addListener: (fn) => disconnectListeners.add(fn) },
		disconnect: () => disconnectListeners.forEach((fn) => fn()),
	};
}


beforeEach(() => {
		// the vi.mock factories above run once for the whole file, so the mock
		// instances (popupWindow etc.) are shared by every context and every
		// test; clear their call history between tests
	vi.clearAllMocks();
	ipcCalls.length = 0;
	resetContexts({
		tabs: [{ id: 1, url: "https://a.example.com/", windowId: 1, active: true }],
	});
});


describe("worker alone", () => {
	it("claims control at startup and answers its own calls locally, not over ipc", async () => {
		const worker = await loadContext("/background.html");

		await flush();

		expect(worker.modules.control.isHeld()).toBe(true);

		worker.modules.state.activeTab = { id: 42, url: "https://a.example.com/" };

		const response = await worker.modules.client.getActiveTab();

		expect(response).toMatchObject({ id: 42 });
		expect(ipcCalls).toEqual([]);
	});

	it("opens a new popup for the shortcut's tab without querying for the active tab", async () => {
		const worker = await loadContext("/background.html");

		await flush();

		const querySpy = vi.spyOn(chrome.tabs, "query");
		const commandTab = { id: 7, url: "https://b.example.com/", windowId: 2, active: true };

		chrome.commands.onCommand.dispatch(OpenPopupCommand, commandTab);
		await flush();

		expect(popupWindow.create).toHaveBeenCalledOnce();
		expect(popupWindow.create.mock.calls[0][0]).toBe(commandTab);
		expect(worker.modules.state.activeTab).toBe(commandTab);
		expect(querySpy).not.toHaveBeenCalledWith(expect.objectContaining({ lastFocusedWindow: true }));
	});

	it("a cold-start alt-shift-A waits for the settings before choosing to open the popup", async () => {
			// hold the settings read open, the way a cold start's slow first
			// storage read does, while the command that woke the worker arrives
		const { promise, resolve } = Promise.withResolvers();

		settings.get.mockImplementationOnce(() => promise);

		await loadContext("/background.html");

		chrome.commands.onCommand.dispatch(PreviousTabCommand);
		await flush();

		expect(popupWindow.create).not.toHaveBeenCalled();

		resolve({ ...DefaultSettings, navigateRecentsWithPopup: true });
		await flush();

		expect(popupWindow.create).toHaveBeenCalledOnce();
	});

		// sw.js replays the command that started the worker before the worker has
		// control, so it's held a second time in controlledEvent.js
	it.each([
		["runs if it's under 5 s old", 4000, 1],
		["is dropped if it's over 5 s old", 6000, 0],
	])("a command replayed before the worker has control %s, counting from the key press", async (name, age, createCount) => {
		await loadContext("/background.html", {}, () => {
			replayAtTime(Date.now() - age,
				() => chrome.commands.onCommand.dispatch(OpenPopupCommand));
		});
		await flush();

		expect(popupWindow.create).toHaveBeenCalledTimes(createCount);
	});

	it("a command replayed after the worker has control counts from the key press", async () => {
		await loadContext("/background.html");
		await flush();

		replayAtTime(Date.now() - 6000,
			() => chrome.commands.onCommand.dispatch(OpenPopupCommand));
		await flush();
		expect(popupWindow.create).not.toHaveBeenCalled();

			// the time doesn't stick around for the next one
		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();
		expect(popupWindow.create).toHaveBeenCalledOnce();
	});

		// the popup's stored size can take seconds to read on a cold start
	it.each([
		["the open shortcut gives up", OpenPopupCommand, 0],
			// it has already set navigatingRecents by then
		["alt-shift-A still opens the popup", PreviousTabCommand, 1],
	])("when reading the popup's size takes too long, %s", async (name, command, createCount) => {
		const { promise, resolve } = Promise.withResolvers();

		settings.get.mockImplementationOnce(() =>
			Promise.resolve({ ...DefaultSettings, navigateRecentsWithPopup: true }));
		popupWindow.seedSize.mockImplementationOnce(() => promise);

		await loadContext("/background.html");
		await flush();

		chrome.commands.onCommand.dispatch(command);
		await flush();
		expect(popupWindow.seedSize).toHaveBeenCalledOnce();

		const nowSpy = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5001);

		resolve();
		await flush();
		nowSpy.mockRestore();

		expect(popupWindow.create).toHaveBeenCalledTimes(createCount);
	});
});


describe("worker and popup", () => {
	it("a popup that doesn't hold control calls the worker over ipc instead", async () => {
		const worker = await loadContext("/background.html");

		await flush();

		const popup = await loadContext("/popup.html");

		await flush();

		expect(worker.modules.control.isHeld()).toBe(true);
		expect(popup.modules.control.isHeld()).toBe(false);

		await popup.modules.client.getActiveTab();

		expect(ipcCalls).toEqual([["controller", "getActiveTab"]]);
	});

	it("a command is handled exactly once, by the context that holds control", async () => {
		const worker = await loadContext("/background.html");

		await flush();

		const popup = await loadContext("/popup.html");

		await flush();

		expect(worker.modules.control.isHeld()).toBe(true);
		expect(popup.modules.control.isHeld()).toBe(false);

			// both contexts have a controlled onCommand listener attached, but
			// only the worker's passes its isHeld() gate -- if the popup's ran
			// too, the shared popup-window mock would see two create() calls
		expect(chrome.commands.onCommand.listenerCount()).toBe(2);

		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupWindow.create).toHaveBeenCalledTimes(1);
	});

	it("when the worker dies, the queued popup inherits control and takes over both roles", async () => {
		const worker = await loadContext("/background.html");

		await flush();

		const popup = await loadContext("/popup.html");

		await flush();

			// both contexts have a controlled onCommand listener attached
		expect(chrome.commands.onCommand.listenerCount()).toBe(2);

			// MV3 reaps the idle worker: its chrome listeners disappear with its
			// context and the browser revokes its control lock
		worker.destroy();
		await flush();

		expect(chrome.commands.onCommand.listenerCount()).toBe(1);
		expect(popup.modules.control.isHeld()).toBe(true);

			// the popup now answers messages locally...
		popup.modules.state.activeTab = { id: 7, url: "https://a.example.com/" };

		const response = await popup.modules.client.getActiveTab();

		expect(response).toMatchObject({ id: 7 });
		expect(ipcCalls).toEqual([]);

			// ...and handles commands, exactly once, with the dead worker silent
		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupWindow.create).toHaveBeenCalledTimes(1);
	});
});


describe("the popup's state when it takes control", () => {
	const activeTab = { id: 1, url: "https://a.example.com/", windowId: 1 };

		// start a worker and a popup page that says it's in the given state, and
		// then kill the worker
	async function popupTakesControl(
		handoff)
	{
		const worker = await loadContext("/background.html");

		await flush();

		const getHandoff = vi.fn(() => ({
			visible: true,
			size: { width: 500, height: 300 },
			activeTab,
			navigatingRecents: false,
			...handoff,
		}));
		const popup = await loadContext("/popup.html", {
			getHandoff,
			popupLink: createPopupLinkFake({ popupConnected: true }),
		});

		await flush();
		expect(getHandoff).not.toHaveBeenCalled();
		worker.destroy();

		return { popup, getHandoff };
	}

	afterEach(() => { popupWindow.isVisible = false; });

	it("comes from the page, once, when it gets control", async () => {
		const { popup, getHandoff } = await popupTakesControl();

		await flush();

		expect(getHandoff).toHaveBeenCalledOnce();
		expect(popupWindow.takeOver).toHaveBeenCalledExactlyOnceWith({
			visible: true,
			size: { width: 500, height: 300 },
		});
		await expect(popup.modules.client.getActiveTab()).resolves.toBe(activeTab);
	});

	it("lets alt-A move the selection in a popup that's showing", async () => {
		const { popup } = await popupTakesControl();

		await flush();
		chrome.commands.onCommand.dispatch(PreviousTabCommand);
		await flush();

			// it used to look hidden, so this switched tabs behind the popup
		expect(popup.modules.popupLink.messages).toEqual([["modifySelected", { direction: 1 }]]);
		expect(toolbarIcon.invertFor).not.toHaveBeenCalled();
	});

	it("still ignores tab activations if the user was navigating recents", async () => {
		const { popup } = await popupTakesControl({ navigatingRecents: true });

		await flush();
		expect(popup.modules.state.navigatingRecents).toBe(true);

		const getSpy = vi.spyOn(chrome.tabs, "get");

		chrome.tabs.onActivated.dispatch({ tabId: 1, windowId: 1 });
		await new Promise((resolve) => setTimeout(resolve, 800));

		expect(getSpy).not.toHaveBeenCalled();
	});

	it("looks up the active tab if the page doesn't know it", async () => {
		const { popup } = await popupTakesControl({ visible: false, activeTab: null });

		await flush();
		expect(popup.modules.state.activeTab).toMatchObject({ id: 1 });
	});

	it("doesn't use the popup's own tab as the active one", async () => {
		vi.spyOn(chrome.tabs, "query").mockResolvedValue(
			[{ id: 9, url: chrome.runtime.getURL("popup.html") }]);

		const { popup } = await popupTakesControl({ activeTab: null });

		await flush();
		expect(popup.modules.state.activeTab).toBeNull();
	});
});


	// save a change to the settings the way the options page does, through
	// settings.set(), which writes them to storage.  the settings module is
	// mocked here, so have it return the changed settings from then on, and
	// write the change to storage directly.  returns a function that puts the
	// mock back.
async function changeSettings(
	changes)
{
	const { data } = await chrome.storage.local.get("data");
	const changed = { ...DefaultSettings, ...changes };

	settings.get.mockImplementation(() => Promise.resolve(changed));
	await chrome.storage.local.set({
		data: { ...data, settings: { ...data.settings, ...changes } }
	});
	await flush();

	return () => settings.get.mockImplementation(() => Promise.resolve(DefaultSettings));
}


describe("settings changed on the options page", () => {
	it("are applied once, by the context that holds control", async () => {
		const worker = await loadContext("/background.html");

		await flush();

		const popup = await loadContext("/popup.html");

		await flush();

		expect(worker.modules.control.isHeld()).toBe(true);
		expect(popup.modules.control.isHeld()).toBe(false);
		toolbarIcon.showTabCount.mockClear();

		const restoreSettings = await changeSettings({ showTabCount: true });

		try {
			expect(toolbarIcon.showTabCount).toHaveBeenCalledExactlyOnceWith(true);
		} finally {
			restoreSettings();
		}
	});

	it("close the popup when the hide behavior changes", async () => {
		await loadContext("/background.html");
		await flush();

		const restoreSettings = await changeSettings({ hidePopupBehavior: "tab" });

		try {
				// the real setter closes the popup, where loadHideBehavior()
				// doesn't, so a change has to go through the setter
			expect(popupWindow.hideBehavior).toBe("tab");
			expect(popupWindow.loadHideBehavior).not.toHaveBeenCalledWith("tab");
		} finally {
			restoreSettings();
			popupWindow.hideBehavior = "behind";
		}
	});

	it("are left alone by a storage write that doesn't change them", async () => {
		await loadContext("/background.html");
		await flush();
		toolbarIcon.showTabCount.mockClear();
		popupWindow.loadHideBehavior.mockClear();
		popupWindow.hideBehavior = "untouched";

		try {
			const { data } = await chrome.storage.local.get("data");

			await chrome.storage.local.set({ data: { ...data, lastQuery: "abc" } });
			await chrome.storage.local.set({ lastSavedFrom: "/popup.html" });
			await flush();

			expect(toolbarIcon.showTabCount).not.toHaveBeenCalled();
			expect(popupWindow.hideBehavior).toBe("untouched");
		} finally {
			popupWindow.hideBehavior = "behind";
		}
	});
});


describe("settings changed while the popup holds control", () => {
		// on macOS, switching hidePopupBehavior to minimize was ignored the
		// first time: the popup held control and applied the change, then
		// closed itself, handing control back to a worker that had read the
		// settings before the change and didn't apply it, since it wasn't
		// the holder
	async function popupInControlWithWaitingWorker()
	{
		const oldWorker = await loadContext("/background.html");

		await flush();

		const popup = await loadContext("/popup.html");

		await flush();

		oldWorker.destroy();
		await flush();

			// a tab event wakes a new worker, which reads the settings at init
			// and then waits for control behind the popup
		const worker = await loadContext("/background.html");

		await flush();

		expect(popup.modules.control.isHeld()).toBe(true);
		expect(worker.modules.control.isHeld()).toBe(false);
		expect(popupWindow.hideBehavior).toBe("behind");

		return { popup, worker };
	}

	it("the worker rereads the settings when it takes control after missing a change", async () => {
		const { popup, worker } = await popupInControlWithWaitingWorker();
		const restoreSettings = await changeSettings({ hidePopupBehavior: "minimize" });

		try {
				// the popup holds control, so it applied the change
			expect(popupWindow.hideBehavior).toBe("minimize");

				// the popup closes itself after a hidePopupBehavior change.  reset
				// the shared mock, so only the worker can set it back.
			popupWindow.hideBehavior = "behind";
			popup.destroy();
			await flush();

			expect(worker.modules.control.isHeld()).toBe(true);
			expect(popupWindow.hideBehavior).toBe("minimize");
		} finally {
			restoreSettings();
			popupWindow.hideBehavior = "behind";
		}
	});

	it("loading the settings when the popup takes control doesn't close it", async () => {
		const stored = { ...DefaultSettings, hidePopupBehavior: "minimize" };

		settings.get.mockImplementation(() => Promise.resolve(stored));

		try {
			const worker = await loadContext("/background.html");

			await flush();

			const popup = await loadContext("/popup.html");

			await flush();
			popupWindow.close.mockClear();

				// the worker goes idle, so the popup takes control and loads
				// the settings
			worker.destroy();
			await flush();

			expect(popup.modules.control.isHeld()).toBe(true);
			expect(popupWindow.loadHideBehavior).toHaveBeenLastCalledWith("minimize");
			expect(popupWindow.close).not.toHaveBeenCalled();
		} finally {
			settings.get.mockImplementation(() => Promise.resolve(DefaultSettings));
			popupWindow.hideBehavior = "behind";
		}
	});

	it("the worker doesn't reread the settings if nothing changed", async () => {
		const { popup } = await popupInControlWithWaitingWorker();
		const calls = settings.get.mock.calls.length;
		const { data } = await chrome.storage.local.get("data");

			// the popup records tab activity in storage while it holds control,
			// which isn't a change to the settings
		await chrome.storage.local.set({ data: { ...data, lastQuery: "abc" } });
		await flush();

		popup.destroy();
		await flush();

		expect(settings.get).toHaveBeenCalledTimes(calls);
	});
});


describe("toolbar menu open", () => {
	const MenuContext = {
		contextType: "POPUP",
		documentUrl: "chrome-extension://quickeyfakeextensionidaaaaaaaaaa/popup.html",
	};

		// the real menu holds this lock while open (popup/init.js); the
		// background checks it via isMenuOpen().  returns once the lock is
		// held, and sets closeMenuLock to release it, which is what happens
		// when the menu page goes away.
	let closeMenuLock;

	function holdMenuLock()
	{
		return new Promise((ready) => {
			navigator.locks.request("__menu-open__", () => {
				ready();

				return new Promise((release) => closeMenuLock = release);
			});
		});
	}

	it("the worker ignores commands while the menu is open, and handles them again after it closes", async () => {
		const worker = await loadContext("/background.html");

		await flush();

		expect(worker.modules.control.isHeld()).toBe(true);

			// the menu handles keyboard events itself while it's open, so a
			// command arriving then must be dropped, like the MV2 background
			// page did by removing its onCommand listener
		chrome.runtime._setContexts([MenuContext]);
		await holdMenuLock();
		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupWindow.create).not.toHaveBeenCalled();

		chrome.runtime._setContexts([]);
		closeMenuLock();
		await flush();
		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupWindow.create).toHaveBeenCalledTimes(1);
	});

	it("a stale POPUP context left behind after the menu closes doesn't block commands", async () => {
		const worker = await loadContext("/background.html");

		await flush();

			// the menu connects a port when it opens, which every context sees,
			// so commandHandlers tracks the open state from the port events
		const menuPort = makeMenuPort();

		chrome.runtime._setContexts([MenuContext]);
		chrome.runtime.onConnect.dispatch(menuPort);
		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupWindow.create).not.toHaveBeenCalled();

			// the menu closes, but getContexts() keeps (wrongly) reporting its
			// POPUP context.  the tracked port state knows better, so commands
			// must work again instead of being silently dropped forever.
		menuPort.disconnect();
		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupWindow.create).toHaveBeenCalledTimes(1);
	});

		// the menu was closed and opened again, and the first one's disconnect
		// arrived after the second one had connected.  putting the onCommand
		// listener back then would keep Chrome from sending the menu its keys.
	it("the worker still doesn't listen for commands when an old menu's port closes late", async () => {
		await loadContext("/background.html");
		await flush();

		const oldPort = makeMenuPort();
		const newPort = makeMenuPort();
		const listenerCount = () => chrome.commands.onCommand._listeners().length;

		expect(listenerCount()).toBe(1);

		chrome.runtime.onConnect.dispatch(oldPort);
		chrome.runtime.onConnect.dispatch(newPort);
		oldPort.disconnect();
		await flush();
		expect(listenerCount()).toBe(0);

		newPort.disconnect();
		await flush();
		expect(listenerCount()).toBe(1);
	});

	it("a getContexts() failure doesn't drop commands", async () => {
		const worker = await loadContext("/background.html");

		await flush();

		vi.spyOn(chrome.runtime, "getContexts")
			.mockRejectedValue(new Error("no getContexts for you"));

		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupWindow.create).toHaveBeenCalledTimes(1);
	});

	it("a worker that starts while the menu is already open re-enables commands when the menu closes", async () => {
			// the user opened the menu, the old worker died, and a new worker
			// was started: it never saw the menu's port connect, and the
			// menu's port disconnect will fire against the dead worker, so
			// the lock release is the only close signal it will ever get.
			// getContexts() stale-reports the menu the whole time.
		chrome.runtime._setContexts([MenuContext]);
		await holdMenuLock();

		const worker = await loadContext("/background.html");

		await flush();

		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupWindow.create).not.toHaveBeenCalled();

		closeMenuLock();
		await flush();

		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupWindow.create).toHaveBeenCalledTimes(1);
	});

	it("a popup that holds control also ignores commands while the menu is open", async () => {
		const worker = await loadContext("/background.html");

		await flush();

		const popup = await loadContext("/popup.html");

		await flush();
		worker.destroy();
		await flush();

		expect(popup.modules.control.isHeld()).toBe(true);

			// this is the case the port-based tracking in the background could
			// never see: the popup process is handling commands, but only the
			// worker got the menu's onConnect.  the lock check works from
			// either context.
		chrome.runtime._setContexts([MenuContext]);
		await holdMenuLock();
		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupWindow.create).not.toHaveBeenCalled();

		chrome.runtime._setContexts([]);
		closeMenuLock();
		await flush();
		chrome.commands.onCommand.dispatch(OpenPopupCommand);
		await flush();

		expect(popupWindow.create).toHaveBeenCalledTimes(1);
	});
});


	// a second press of the menu's shortcut closes the menu right after it
	// opened, and background.js takes that for a double-press and toggles to
	// the previous tab.  only the worker loads background.js, so the worker
	// toggles even when the popup window's page has control and is the one
	// getting the tab events.  menu-double-press.test.js covers background.js
	// deciding to toggle.  these cover the toggle in a worker without control.
describe("a toggle from a double-press of the menu's shortcut", () => {
		// the popup page has control, and the menu connecting has started a
		// new worker, which waits behind the page
	async function loadWaitingWorker()
	{
		const oldWorker = await loadContext("/background.html");

		await flush();

		const popup = await loadContext("/popup.html");

		await flush();
		oldWorker.destroy();
		await flush();

		const worker = await loadContext("/background.html");

		await flush();

		expect(popup.modules.control.isHeld()).toBe(true);
		expect(worker.modules.control.isHeld()).toBe(false);

		return { worker, popup };
	}

	it("a worker with control goes by the tab events it's had, without asking for the active tab", async () => {
		const worker = await loadContext("/background.html");

		await flush();

			// say nothing was switched to, so it doesn't wait for an activation
		const toggle = vi.spyOn(worker.modules.recentTabs, "toggle").mockResolvedValue(false);
		const query = vi.spyOn(chrome.tabs, "query");

		worker.modules.toggleRecentTabs();
		await flush();

		expect(toggle).toHaveBeenCalledExactlyOnceWith(false, null);
		expect(query).not.toHaveBeenCalled();
	});

		// the tab events go to the popup page, so the worker has no pending
		// add of the current tab to flush, and the page's can be more than a
		// second behind
	it("a worker without control adds the tab that's active now before it switches", async () => {
		const { worker } = await loadWaitingWorker();
		const toggle = vi.spyOn(worker.modules.recentTabs, "toggle").mockResolvedValue(false);

		worker.modules.toggleRecentTabs();
		await flush();

		expect(toggle).toHaveBeenCalledExactlyOnceWith(false, expect.objectContaining({ id: 1 }));
	});

		// it used to wait a full second for an activation that only the popup
		// page saw, holding up the next toggle
	it("a worker without control doesn't wait for the activation, so the next toggle isn't held up", async () => {
		const { worker } = await loadWaitingWorker();
		const toggle = vi.spyOn(worker.modules.recentTabs, "toggle").mockResolvedValue(true);

		worker.modules.toggleRecentTabs();
		await flush();
		worker.modules.toggleRecentTabs();
		await flush();

		expect(toggle).toHaveBeenCalledTimes(2);
	});

	it("a worker without control still toggles if it can't get the active tab", async () => {
		const { worker } = await loadWaitingWorker();
		const toggle = vi.spyOn(worker.modules.recentTabs, "toggle").mockResolvedValue(false);

		vi.spyOn(chrome.tabs, "query").mockRejectedValue(new Error("no tabs for you"));

		worker.modules.toggleRecentTabs();
		await flush();

		expect(toggle).toHaveBeenCalledExactlyOnceWith(false, null);
	});

		// commandHandlers.js runs in both contexts and briefly did the
		// toggling itself, in whichever one had control.  but the popup page
		// could hear the menu's port close 100-200 ms after the worker did,
		// which put some double-presses over the time limit.
	it("the menu's port closing doesn't toggle in the popup page, even when it has control", async () => {
		const { worker, popup } = await loadWaitingWorker();
		const workerToggle = vi.spyOn(worker.modules.recentTabs, "toggle").mockResolvedValue(false);
		const popupToggle = vi.spyOn(popup.modules.recentTabs, "toggle").mockResolvedValue(false);
		const menuPort = makeMenuPort();

		chrome.runtime.onConnect.dispatch(menuPort);
		menuPort.disconnect();
		await flush();

		expect(popupToggle).not.toHaveBeenCalled();
			// nor here, since these contexts don't load background.js
		expect(workerToggle).not.toHaveBeenCalled();
	});
});
