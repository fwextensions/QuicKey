import { describe, it, expect, beforeEach, vi } from "vitest";
import { resetContexts } from "../support/context";

	// menuState.js tracks the toolbar menu through the port its page connects,
	// and falls back to the lock the page holds when it hasn't seen a port.
	// worker-popup-control.test.js covers what the shortcuts do with that.

const handlers = {
	onOpen: vi.fn(),
	onClose: vi.fn(),
	onDisconnect: vi.fn(),
};

let menuState;


async function flush()
{
	for (let i = 0; i < 4; i++) {
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
}

function connect(
	name = "menu")
{
	const port = chrome.runtime.connect();

	port.name = name;
	chrome.runtime.onConnect.dispatch(port);

	return port;
}

function disconnect(
	port)
{
	port.onDisconnect.dispatch(port);
}

	// hold the lock the menu's page holds while it's open.  resolves to a
	// function that releases it.
function holdMenuLock()
{
	return new Promise((ready) => {
		navigator.locks.request("__menu-open__", () =>
			new Promise((release) => ready(release)));
	});
}


beforeEach(async () => {
	vi.clearAllMocks();
	resetContexts();
	menuState = (await import("@/shared/menuState")).default;
	menuState.watch(handlers);
});


describe("the menu's port", () => {
	it("says when the menu opens and closes", async () => {
		const port = connect();

		expect(menuState.port).toBe(port);
		expect(menuState.trackedOpen).toBe(true);
		expect(handlers.onOpen).toHaveBeenCalledOnce();

		disconnect(port);

		expect(menuState.port).toBe(null);
		expect(menuState.trackedOpen).toBe(false);
		expect(handlers.onClose).toHaveBeenCalledOnce();
		expect(handlers.onDisconnect).toHaveBeenCalledOnce();
		expect(await menuState.isOpen()).toBe(false);
	});

	it("is the only one that counts", () => {
		disconnect(connect("popup"));

		expect(menuState.port).toBe(null);
		expect(menuState.trackedOpen).toBe(null);
		expect(handlers.onOpen).not.toHaveBeenCalled();
		expect(handlers.onDisconnect).not.toHaveBeenCalled();
	});

		// the menu was closed and opened again before the first one's
		// disconnect arrived
	it("doesn't close a newer menu when it disconnects late", () => {
		const oldPort = connect();
		const newPort = connect();

		disconnect(oldPort);

		expect(menuState.port).toBe(newPort);
		expect(menuState.trackedOpen).toBe(true);
		expect(handlers.onClose).not.toHaveBeenCalled();
			// a tab may have been picked in the old menu
		expect(handlers.onDisconnect).toHaveBeenCalledOnce();

		disconnect(newPort);

		expect(menuState.port).toBe(null);
		expect(menuState.trackedOpen).toBe(false);
		expect(handlers.onClose).toHaveBeenCalledOnce();
	});
});


describe("a menu that was open before this context started", () => {
	it("is found by its lock, and is closed when that's released", async () => {
		const release = await holdMenuLock();

		menuState.checkAlreadyOpen();
		await flush();

		expect(await menuState.isOpen()).toBe(true);
		expect(handlers.onOpen).toHaveBeenCalledOnce();
		expect(handlers.onClose).not.toHaveBeenCalled();

		release();
		await flush();

		expect(await menuState.isOpen()).toBe(false);
		expect(handlers.onClose).toHaveBeenCalledOnce();
	});

	it("is only waited for once, however often it's checked", async () => {
		const release = await holdMenuLock();

		menuState.checkAlreadyOpen();
		menuState.checkAlreadyOpen();
		await flush();
		release();
		await flush();

		expect(handlers.onClose).toHaveBeenCalledOnce();
	});
});


describe("isOpen()", () => {
	it("goes by the port when the locks can't be read", async () => {
		vi.spyOn(navigator.locks, "query").mockRejectedValue(new Error("no locks for you"));

		expect(await menuState.isOpen()).toBe(false);

		connect();
		expect(await menuState.isOpen()).toBe(true);
	});

	it("doesn't trust a port whose menu has gone", async () => {
			// the port is connected, but nothing holds the lock
		connect();

		expect(await menuState.isOpen()).toBe(false);
	});
});
