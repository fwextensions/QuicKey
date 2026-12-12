import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";


	// the background treats a menu that closes within MaxPopupLifetime of
	// opening as a double-press of its shortcut, and toggles to the previous
	// tab.  a tab picked that quickly closed the menu just as fast, so the
	// background switched to the picked tab and then straight back.  the menu
	// now says when it's closing because of something the user did in it.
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


const MaxPopupLifetime = 450;


function openPort(
	name)
{
	const port = chrome.runtime.connect();

	port.name = name;
	chrome.runtime.onConnect.dispatch(port);

	return port;
}


describe("a menu that closes soon after opening", () => {
	beforeEach(async () => {
		vi.useFakeTimers();
		vi.clearAllMocks();
		vi.resetModules();

		await import("@/background/background");
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("toggles tabs when it closes without a word, since that's a double-press", () => {
		const port = openPort("menu");

		vi.advanceTimersByTime(MaxPopupLifetime - 50);
		port.onDisconnect.dispatch(port);

		expect(toggleRecentTabs).toHaveBeenCalledOnce();
	});

	it("doesn't toggle when it said the user picked an item", () => {
		const port = openPort("menu");

		vi.advanceTimersByTime(MaxPopupLifetime - 50);
		port.onMessage.dispatch("pickedItem");
		port.onDisconnect.dispatch(port);

		expect(toggleRecentTabs).not.toHaveBeenCalled();
	});

	it("doesn't toggle when it said which tab the user picked", () => {
		const port = openPort("menu");

		port.onMessage.dispatch({ message: "pickedItem", tabID: 2 });
		port.onDisconnect.dispatch(port);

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

	it("doesn't toggle when it said it was closed by esc", () => {
		const port = openPort("menu");

		port.onMessage.dispatch("closedByEsc");
		port.onDisconnect.dispatch(port);

		expect(toggleRecentTabs).not.toHaveBeenCalled();
	});

	it("doesn't toggle when esc is followed by the menu's own close", () => {
		const port = openPort("menu");

			// closeWindow() posts both when the menu is closed by esc
		port.onMessage.dispatch("closedByEsc");
		port.onMessage.dispatch("pickedItem");
		port.onDisconnect.dispatch(port);

		expect(toggleRecentTabs).not.toHaveBeenCalled();
	});

	it("doesn't toggle once it's been open longer than a double-press takes", () => {
		const port = openPort("menu");

		vi.advanceTimersByTime(MaxPopupLifetime + 50);
		port.onDisconnect.dispatch(port);

		expect(toggleRecentTabs).not.toHaveBeenCalled();
	});

		// sw.js caches a connect that arrives while the worker is starting, and
		// replays it once the worker has loaded, saying when it really arrived
	it("counts from when the menu opened, not from when a slow worker start replayed it", () => {
		globalThis.replayedEventTime = Date.now() - 1500;

		const port = openPort("menu");

		globalThis.replayedEventTime = undefined;
		vi.advanceTimersByTime(MaxPopupLifetime - 50);
		port.onDisconnect.dispatch(port);

		expect(toggleRecentTabs).not.toHaveBeenCalled();
	});

	it("still toggles for a replayed menu that closes soon after it really opened", () => {
		globalThis.replayedEventTime = Date.now() - 100;

		const port = openPort("menu");

		globalThis.replayedEventTime = undefined;
		vi.advanceTimersByTime(200);
		port.onDisconnect.dispatch(port);

			// each test's import of background.js adds another listener to the
			// same fake event, so don't count the calls
		expect(toggleRecentTabs).toHaveBeenCalled();
	});
});
