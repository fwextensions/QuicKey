import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import watchForDoublePress, { isShortcutKey } from "@/background/double-press";


	// a menu that closes within MaxPopupLifetime of opening is taken for a
	// second press of its shortcut, which toggles to the previous tab.  a tab
	// picked that quickly closed the menu just as fast, so the pick was
	// followed by a switch straight back.  the menu now says when it's
	// closing because of something the user did in it.
const MaxPopupLifetime = 450;
	// how long after the menu's page starts the second press can come, when
	// the page saw it
const MaxPressGap = 500;

	// what get-chrome-shortcuts.js returns for alt-E, and what the menu page
	// reports for the E going down with alt held
const AltE = { id: "_execute_action", baseKey: "e", modifiers: ["alt"] };

function keyDown(
	time,
	props = {})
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
		...props
	};
}

	// let the promise for the shortcut settle
async function settle()
{
	for (let i = 0; i < 5; i++) {
		await Promise.resolve();
	}
}


function openPort()
{
	const port = chrome.runtime.connect();
	const onDoublePress = vi.fn();

	watchForDoublePress(port, onDoublePress);

	return { port, onDoublePress };
}


describe("a port that closes soon after opening", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
		globalThis.replayedEventTime = undefined;
	});

	it("is a double-press when it closes without a word", () => {
		const { port, onDoublePress } = openPort();

		vi.advanceTimersByTime(MaxPopupLifetime - 50);

		expect(onDoublePress).not.toHaveBeenCalled();

		port.onDisconnect.dispatch(port);

		expect(onDoublePress).toHaveBeenCalledOnce();
	});

	it("isn't one when the page said the user picked an item", () => {
		const { port, onDoublePress } = openPort();

		vi.advanceTimersByTime(MaxPopupLifetime - 50);
		port.onMessage.dispatch("pickedItem");
		port.onDisconnect.dispatch(port);

		expect(onDoublePress).not.toHaveBeenCalled();
	});

	it("isn't one when the pick came as an object", () => {
		const { port, onDoublePress } = openPort();

		port.onMessage.dispatch({ message: "pickedItem", tabID: 2 });
		port.onDisconnect.dispatch(port);

		expect(onDoublePress).not.toHaveBeenCalled();
	});

	it("isn't one when the page said it was closed by esc", () => {
		const { port, onDoublePress } = openPort();

		port.onMessage.dispatch("closedByEsc");
		port.onDisconnect.dispatch(port);

		expect(onDoublePress).not.toHaveBeenCalled();
	});

	it("isn't one when esc is followed by the menu's own close", () => {
		const { port, onDoublePress } = openPort();

			// closeWindow() posts both when the menu is closed by esc
		port.onMessage.dispatch("closedByEsc");
		port.onMessage.dispatch("pickedItem");
		port.onDisconnect.dispatch(port);

		expect(onDoublePress).not.toHaveBeenCalled();
	});

	it("isn't one when something else is posted after the pick", () => {
		const { port, onDoublePress } = openPort();

		port.onMessage.dispatch("pickedItem");
		port.onMessage.dispatch({ message: "menuKey", type: "keyup", key: "Enter" });
		port.onDisconnect.dispatch(port);

		expect(onDoublePress).not.toHaveBeenCalled();
	});

	it("is still one when the page only posted something else", () => {
		const { port, onDoublePress } = openPort();

		port.onMessage.dispatch({ message: "menuKey", type: "keydown", key: "Alt" });
		port.onDisconnect.dispatch(port);

		expect(onDoublePress).toHaveBeenCalledOnce();
	});

	it("isn't one once it's been open longer than a double-press takes", () => {
		const { port, onDoublePress } = openPort();

		vi.advanceTimersByTime(MaxPopupLifetime + 50);
		port.onDisconnect.dispatch(port);

		expect(onDoublePress).not.toHaveBeenCalled();
	});

		// sw.js caches a connect that arrives while the worker is starting, and
		// replays it once the worker has loaded, saying when it really arrived
	it("counts from when the menu opened, not from when a slow worker start replayed it", () => {
		globalThis.replayedEventTime = Date.now() - 1500;

		const { port, onDoublePress } = openPort();

		globalThis.replayedEventTime = undefined;
		vi.advanceTimersByTime(MaxPopupLifetime - 50);
		port.onDisconnect.dispatch(port);

		expect(onDoublePress).not.toHaveBeenCalled();
	});

	it("is still one for a replayed menu that closes soon after it really opened", () => {
		globalThis.replayedEventTime = Date.now() - 100;

		const { port, onDoublePress } = openPort();

		globalThis.replayedEventTime = undefined;
		vi.advanceTimersByTime(200);
		port.onDisconnect.dispatch(port);

		expect(onDoublePress).toHaveBeenCalledOnce();
	});
});


	// the port doesn't close until the menu's page has gone, which is some
	// time after the second press, and longer the busier the page is.  so
	// when the page saw the press, the time the key went down decides it.
describe("a menu whose page reports a second press of its shortcut", () => {
	function openMenu(
		getShortcut = () => Promise.resolve(AltE))
	{
		const port = chrome.runtime.connect();
		const onDoublePress = vi.fn();

		watchForDoublePress(port, onDoublePress, getShortcut);

		return { port, onDoublePress };
	}

	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("is a double-press however long the page then takes to go away", async () => {
		const { port, onDoublePress } = openMenu();

		port.onMessage.dispatch(keyDown(MaxPressGap - 50));
		vi.advanceTimersByTime(MaxPopupLifetime + 2000);
		port.onDisconnect.dispatch(port);
		await settle();

		expect(onDoublePress).toHaveBeenCalledExactlyOnceWith({ pressTime: MaxPressGap - 50 });
	});

	it("isn't one when the press came too late, even if the port closed in time", async () => {
		const { port, onDoublePress } = openMenu();

		port.onMessage.dispatch(keyDown(MaxPressGap + 50));
		vi.advanceTimersByTime(MaxPopupLifetime - 50);
		port.onDisconnect.dispatch(port);
		await settle();

		expect(onDoublePress).not.toHaveBeenCalled();
	});

	it("isn't one when the user then picked an item", async () => {
		const { port, onDoublePress } = openMenu();

		port.onMessage.dispatch(keyDown(100));
		port.onMessage.dispatch("pickedItem");
		port.onDisconnect.dispatch(port);
		await settle();

		expect(onDoublePress).not.toHaveBeenCalled();
	});

		// the page only has focus for some of the presses, and what it posts
		// before a new worker is listening is lost
	it("goes by how long the port was open when the page reported nothing", () => {
		const { port, onDoublePress } = openMenu();

		vi.advanceTimersByTime(MaxPopupLifetime - 50);
		port.onDisconnect.dispatch(port);

		expect(onDoublePress).toHaveBeenCalledExactlyOnceWith({ lifetime: MaxPopupLifetime - 50 });
	});

	it("goes by how long the port was open when the keys it reported weren't the shortcut", async () => {
		const quick = openMenu();

			// the first press's modifier is still down, and alt-W moves the
			// selection in the menu
		quick.port.onMessage.dispatch(keyDown(80, { key: "w", code: "KeyW" }));
		quick.port.onMessage.dispatch({ ...keyDown(60), type: "keyup" });
		vi.advanceTimersByTime(MaxPopupLifetime - 50);
		quick.port.onDisconnect.dispatch(quick.port);
		await settle();

		expect(quick.onDoublePress).toHaveBeenCalledOnce();

		const slow = openMenu();

		slow.port.onMessage.dispatch(keyDown(80, { key: "w", code: "KeyW" }));
		vi.advanceTimersByTime(MaxPopupLifetime + 50);
		slow.port.onDisconnect.dispatch(slow.port);
		await settle();

		expect(slow.onDoublePress).not.toHaveBeenCalled();
	});

	it("goes by how long the port was open when Chrome doesn't give the shortcut", async () => {
		const failed = openMenu(() => Promise.reject(new Error("no shortcuts for you")));

		failed.port.onMessage.dispatch(keyDown(100));
		vi.advanceTimersByTime(MaxPopupLifetime - 50);
		failed.port.onDisconnect.dispatch(failed.port);
		await settle();

		expect(failed.onDoublePress).toHaveBeenCalledOnce();

			// Chrome sometimes returns the command without its shortcut
		const missing = openMenu(() => Promise.resolve({ id: "_execute_action", baseKey: "", modifiers: [] }));

		missing.port.onMessage.dispatch(keyDown(100));
		vi.advanceTimersByTime(MaxPopupLifetime + 50);
		missing.port.onDisconnect.dispatch(missing.port);
		await settle();

		expect(missing.onDoublePress).not.toHaveBeenCalled();
	});

	it("asks for the shortcut when the menu opens, without waiting for it to close", async () => {
		const getShortcut = vi.fn(() => Promise.resolve(AltE));

		openMenu(getShortcut);
		await settle();

		expect(getShortcut).toHaveBeenCalledOnce();
	});
});


describe("matching a reported key to the menu's shortcut", () => {
	it("needs the same key and exactly the same modifiers", () => {
		expect(isShortcutKey(keyDown(0), AltE)).toBe(true);
		expect(isShortcutKey(keyDown(0, { key: "w", code: "KeyW" }), AltE)).toBe(false);
		expect(isShortcutKey(keyDown(0, { altKey: false }), AltE)).toBe(false);
		expect(isShortcutKey(keyDown(0, { shiftKey: true }), AltE)).toBe(false);
		expect(isShortcutKey(keyDown(0, { key: "Alt", code: "AltLeft" }), AltE)).toBe(false);
	});

	it("ignores a key coming up, or repeating because it's held down", () => {
		expect(isShortcutKey({ ...keyDown(0), type: "keyup" }, AltE)).toBe(false);
		expect(isShortcutKey(keyDown(0, { repeat: true }), AltE)).toBe(false);
	});

	it("goes by the key's position when a modifier changes its character", () => {
		const ctrlShift1 = { baseKey: "1", modifiers: ["ctrl", "shift"] };
		const optE = { baseKey: "e", modifiers: ["opt"] };

		expect(isShortcutKey(keyDown(0, {
			key: "!", code: "Digit1", altKey: false, ctrlKey: true, shiftKey: true
		}), ctrlShift1)).toBe(true);
			// opt-E on a Mac starts an accent
		expect(isShortcutKey(keyDown(0, { key: "Dead" }), optE)).toBe(true);
		expect(isShortcutKey(keyDown(0, { key: "E", shiftKey: true }),
			{ baseKey: "e", modifiers: ["alt", "shift"] })).toBe(true);
	});

	it("knows the Mac's command key and keys Chrome names differently", () => {
		expect(isShortcutKey(keyDown(0, {
			key: " ", code: "Space", altKey: false, metaKey: true
		}), { baseKey: "space", modifiers: ["cmd"] })).toBe(true);
		expect(isShortcutKey(keyDown(0, {
			key: ",", code: "Comma"
		}), { baseKey: ",", modifiers: ["alt"] })).toBe(true);
		expect(isShortcutKey(keyDown(0, {
			key: "ArrowLeft", code: "ArrowLeft"
		}), { baseKey: "arrowleft", modifiers: ["alt"] })).toBe(true);
	});

	it("matches nothing when there's no shortcut, or a modifier it doesn't know", () => {
		expect(isShortcutKey(keyDown(0), undefined)).toBe(false);
		expect(isShortcutKey(keyDown(0), { baseKey: "", modifiers: [] })).toBe(false);
		expect(isShortcutKey(keyDown(0), { baseKey: "e", modifiers: ["alt", "hyper"] })).toBe(false);
	});
});
