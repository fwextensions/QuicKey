import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";


	// background.js toggles to the previous tab when the popup window or the
	// toolbar menu is closed by a second press of the shortcut that opened
	// it.  the worker does that whether or not it has control.  see
	// double-press.test.js for what counts as a double-press, and
	// worker-popup-control.test.js for a toggle in a worker without control.
	//
	// only the port handling in background.js is under test, so everything
	// else it starts up is stubbed out.
vi.mock("@/lib/error-handler", () => ({}));
vi.mock("@/background/startup", () => ({ default: vi.fn() }));
	// the controller background.js starts.  only its toggleRecentTabs() and
	// state matter to the port handling.
const toggleRecentTabs = vi.hoisted(() => vi.fn());

vi.mock("@/shared/controller", () => ({
	startController: vi.fn(() => ({
		state: { startingUp: false, activeTab: null },
		toggleRecentTabs,
	})),
}));
vi.mock("@/background/popup-window", () => ({
	default: { isVisible: false, close: vi.fn(), create: vi.fn(), on: vi.fn() },
}));
vi.mock("@/background/toolbar-icon", () => ({ default: {} }));
vi.mock("@/background/check-menu-pick", () => ({
	default: vi.fn(() => Promise.resolve(null)),
}));
vi.mock("@/background/get-chrome-shortcuts", () => ({
	default: vi.fn(() => Promise.resolve([
		{ id: "010-open-popup-window", baseKey: "q", modifiers: ["alt"] },
		{ id: "_execute_action", baseKey: "e", modifiers: ["alt"] },
	])),
}));


const MaxPopupLifetime = 450;
const MaxPressGap = 500;


	// what the menu's page posts when a key goes down with alt held
function altKeyDown(
	key,
	time)
{
	return {
		message: "menuKey",
		type: "keydown",
		key,
		code: `Key${key.toUpperCase()}`,
		repeat: false,
		altKey: true,
		ctrlKey: false,
		shiftKey: false,
		metaKey: false,
		time,
	};
}

	// several macrotasks, so the lookup of the menu's shortcut settles
function flush()
{
	return vi.advanceTimersByTimeAsync(0);
}


function openPort(
	name,
	props = {})
{
	const port = Object.assign(chrome.runtime.connect(), props);

	port.name = name;
	chrome.runtime.onConnect.dispatch(port);

	return port;
}


	// each test's import of background.js adds another listener to the same
	// fake event, so the tests can't count the calls
describe("a port that closes soon after background.js sees it open", () => {
	beforeEach(async () => {
		vi.useFakeTimers();
		vi.clearAllMocks();
		vi.resetModules();

		await import("@/background/background");
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("toggles tabs when it's the popup window's, since that's a double-press", () => {
		const port = openPort("popup");

		vi.advanceTimersByTime(MaxPopupLifetime - 50);
		port.onDisconnect.dispatch(port);

		expect(toggleRecentTabs).toHaveBeenCalled();
	});

	it("doesn't toggle once the popup window has been open longer than a double-press takes", () => {
		const port = openPort("popup");

		vi.advanceTimersByTime(MaxPopupLifetime + 50);
		port.onDisconnect.dispatch(port);

		expect(toggleRecentTabs).not.toHaveBeenCalled();
	});

		// the worker makes this port for itself at startup when the popup
		// window is already open.  it drops right away if the window was
		// closing, which isn't the user pressing anything.
	it("doesn't toggle when it's the worker's stand-in for the popup window's port", () => {
		const port = openPort("popup", { isStandIn: true });

		port.onDisconnect.dispatch(port);

		expect(toggleRecentTabs).not.toHaveBeenCalled();
	});

	it("toggles tabs when it's the menu's and the page never said why it closed", async () => {
		const port = openPort("menu");

		vi.advanceTimersByTime(MaxPopupLifetime - 50);
		port.onDisconnect.dispatch(port);
		await flush();

		expect(toggleRecentTabs).toHaveBeenCalled();
	});

	it("doesn't toggle when the menu was open longer than that and reported no press", async () => {
		const port = openPort("menu");

		vi.advanceTimersByTime(MaxPopupLifetime + 50);
		port.onDisconnect.dispatch(port);
		await flush();

		expect(toggleRecentTabs).not.toHaveBeenCalled();
	});

		// the page keeps running for a while after the second press, so the
		// port can close well after MaxPopupLifetime
	it("toggles when the menu reported a second press of its shortcut, however late the port closes", async () => {
		const port = openPort("menu");

		port.onMessage.dispatch(altKeyDown("e", MaxPressGap - 50));
		vi.advanceTimersByTime(MaxPopupLifetime + 500);
		port.onDisconnect.dispatch(port);
		await flush();

		expect(toggleRecentTabs).toHaveBeenCalled();
	});

	it("doesn't toggle when the second press came too long after the menu opened", async () => {
		const port = openPort("menu");

		port.onMessage.dispatch(altKeyDown("e", MaxPressGap + 50));
		vi.advanceTimersByTime(MaxPopupLifetime - 50);
		port.onDisconnect.dispatch(port);
		await flush();

		expect(toggleRecentTabs).not.toHaveBeenCalled();
	});

		// alt-Q is the popup window's shortcut, not the menu's
	it("doesn't take another shortcut's key for a second press of the menu's", async () => {
		const port = openPort("menu");

		port.onMessage.dispatch(altKeyDown("q", MaxPressGap - 50));
		vi.advanceTimersByTime(MaxPopupLifetime + 500);
		port.onDisconnect.dispatch(port);
		await flush();

		expect(toggleRecentTabs).not.toHaveBeenCalled();
	});

	it("doesn't toggle when the menu reported a press and then a pick", async () => {
		const port = openPort("menu");

		port.onMessage.dispatch(altKeyDown("e", MaxPressGap - 50));
		port.onMessage.dispatch({ message: "pickedItem", tabID: 2 });
		port.onDisconnect.dispatch(port);
		await flush();

		expect(toggleRecentTabs).not.toHaveBeenCalled();
	});

	it("starts watching for the switch as soon as the menu says what it picked", async () => {
		const { default: checkMenuPick } = await import("@/background/check-menu-pick");
		const port = openPort("menu");

		port.onMessage.dispatch({ message: "pickedItem", tabID: 2 });

			// before the menu has gone, since the switch happens while it's
			// closing.  each test's import of background.js adds another
			// onConnect listener to the same fake, so don't count the calls.
		expect(checkMenuPick).toHaveBeenCalledWith(
			expect.objectContaining({ tabID: 2 }), expect.anything());

		const calls = checkMenuPick.mock.calls.length;

			// closeWindow() follows the tab's ID with a plain pickedItem,
			// which mustn't start another watch, and nor must the disconnect
		port.onMessage.dispatch("pickedItem");
		port.onDisconnect.dispatch(port);

		expect(checkMenuPick).toHaveBeenCalledTimes(calls);
	});

	it("doesn't check anything when the menu closes without a pick", async () => {
		const { default: checkMenuPick } = await import("@/background/check-menu-pick");
		const port = openPort("menu");

		port.onMessage.dispatch("closedByEsc");
		port.onDisconnect.dispatch(port);

		expect(checkMenuPick).not.toHaveBeenCalled();
	});
});
