import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { resetContexts } from "../support/context";

	// a double-press of the menu's shortcut that starts a slow worker opens and
	// closes the menu before background.js has loaded.  sw.js can't replay the
	// closed port, so it tells background.js what happened on it instead.  these
	// run the real sw.js and background.js together.  see double-press.test.js
	// for what counts as a double-press.
vi.mock("@/lib/error-handler", () => ({}));
vi.mock("@/background/startup", () => ({ default: vi.fn() }));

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
		{ id: "_execute_action", baseKey: "e", modifiers: ["alt"] },
	])),
}));

vi.stubGlobal("importScripts", vi.fn());
vi.stubGlobal("skipWaiting", vi.fn());
vi.stubGlobal("clients", { claim: vi.fn() });

const Start = 1000000;


	// what the menu's page posts when alt-E goes down
function altE(
	time)
{
	return {
		message: "menuKey",
		type: "keydown",
		key: "e",
		code: "KeyE",
		repeat: false,
		altKey: true,
		ctrlKey: false,
		shiftKey: false,
		metaKey: false,
		time,
	};
}

function at(
	time)
{
	Date.now.mockReturnValue(Start + time);
}

function openPort(
	name)
{
	const port = chrome.runtime.connect();

	port.name = name;
	chrome.runtime.onConnect.dispatch(port);

	return port;
}

	// open a page and close it again while the worker is starting
function openAndClose(
	name,
	openTime,
	closeTime,
	...messages)
{
	at(openTime);

	const port = openPort(name);

	messages.forEach((message) => port.onMessage.dispatch(message, port));
	at(closeTime);
	port.onDisconnect.dispatch(port);
}

	// background.js finishes loading, and sw.js replays what it cached
async function finishLoading(
	time)
{
	at(time);
	await import("@/background/background");
	await settle();
}

async function settle()
{
	for (let i = 0; i < 4; i++) {
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
}


beforeEach(async () => {
	vi.clearAllMocks();
	resetContexts();
	vi.spyOn(Date, "now").mockReturnValue(Start);
	await import("@/background/sw");
});

afterEach(() => {
	Date.now.mockRestore();
	delete globalThis.backgroundLoaded;
});


describe("a menu that opened and closed before the worker had loaded", () => {
	it("toggles when it closed as quickly as a double-press, counting from the close", async () => {
		openAndClose("menu", 0, 300);
		await finishLoading(1500);

		expect(toggleRecentTabs).toHaveBeenCalledExactlyOnceWith(false, Start + 300);
	});

	it("toggles when its page reported the second press, even if it closed slowly", async () => {
		openAndClose("menu", 0, 551, altE(200));
		await finishLoading(1500);

		expect(toggleRecentTabs).toHaveBeenCalledOnce();
	});

	it.each([
		["it closed too slowly", 551, []],
		["the second press came too late", 400, [altE(550)]],
		["the user pressed esc", 300, ["closedByEsc"]],
		["the user picked a tab", 300, [altE(200), { message: "pickedItem", tabID: 2 }]],
	])("doesn't toggle when %s", async (name, closeTime, messages) => {
		openAndClose("menu", 0, closeTime, ...messages);
		await finishLoading(1500);

		expect(toggleRecentTabs).not.toHaveBeenCalled();
	});

	it("doesn't toggle when it opened over 2 s ago", async () => {
		openAndClose("menu", 0, 300);
		await finishLoading(2500);

		expect(toggleRecentTabs).not.toHaveBeenCalled();
	});

	it("doesn't toggle for the other ports its page opens", async () => {
		openAndClose("__WAKEUP__", 0, 300);
		openAndClose("popup", 0, 300);
		await finishLoading(1500);

		expect(toggleRecentTabs).not.toHaveBeenCalled();
	});

		// toggling for each would end up back on the tab the user started from
	it.each([
		["the page reported the presses", [altE(128)], [altE(101)]],
		["the page reported nothing", [], []],
	])("toggles once when the user double-pressed again before the worker loaded and %s", async (name, first, second) => {
		openAndClose("menu", 0, 300, ...first);
		openAndClose("menu", 430, 720, ...second);
		await finishLoading(1540);

		expect(toggleRecentTabs).toHaveBeenCalledExactlyOnceWith(false, Start + 720);
	});

	it("doesn't toggle away from a tab that was picked in a second menu", async () => {
		openAndClose("menu", 0, 300, altE(128));
		openAndClose("menu", 430, 900, { message: "pickedItem", tabID: 2 });
		await finishLoading(1540);

		expect(toggleRecentTabs).not.toHaveBeenCalled();
	});

		// toggling would switch tabs under the second menu and close it, which
		// could be taken for another double-press
	it("leaves it to the second menu when the user has opened it again", async () => {
		let releaseLock;

		openAndClose("menu", 0, 300, altE(200));

		await new Promise((ready) => {
			navigator.locks.request("__menu-open__", () => new Promise((release) => {
				releaseLock = release;
				ready();
			}));
		});
		at(1400);

		const secondPort = openPort("menu");

		await finishLoading(1500);
		expect(toggleRecentTabs).not.toHaveBeenCalled();

		secondPort.onMessage.dispatch(altE(200), secondPort);
		releaseLock();
		at(1700);
		secondPort.onDisconnect.dispatch(secondPort);
		await settle();

		expect(toggleRecentTabs).toHaveBeenCalledOnce();
	});
});


describe("the rest of the replay", () => {
	it("still runs when the closed port's handler throws", async () => {
		const onCommand = vi.fn();
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

		openAndClose("menu", 0, 300);
		chrome.commands.onCommand.dispatch("30-toggle-recent-tabs");
		chrome.commands.onCommand.addListener(onCommand);
		globalThis.backgroundLoaded({
			onClosedPort: () => { throw new Error("boom"); },
		});

		expect(onCommand).toHaveBeenCalledOnce();
		expect(consoleError).toHaveBeenCalledOnce();
		consoleError.mockRestore();
	});
});
