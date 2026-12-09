import { describe, it, expect, beforeEach, vi } from "vitest";
import { createChromeFake } from "../support/chrome-fake";
import checkMenuPick, { WatchTime } from "@/background/check-menu-pick";


	// the menu can't tell whether picking a tab worked, since its page may be
	// destroyed before the tab is activated (#170, #173).  the background
	// watches from when the menu says what it picked, and sends focus-failed
	// if the tab is never activated or its window never focused.
	//
	// the fake starts with window 1 focused, showing tab 1, and window 2
	// behind it, showing tab 3.  each test's wait() stands in for the watch
	// period, and does whatever the browser and the user do during it.
describe("checkMenuPick", () => {
	const doNothing = () => Promise.resolve();
	let tracker;

	beforeEach(() => {
		vi.stubGlobal("chrome", createChromeFake({
			tabs: [
				{ id: 1, url: "https://a.example.com/", windowId: 1, active: true },
				{ id: 2, url: "https://b.example.com/", windowId: 1 },
				{ id: 3, url: "https://c.example.com/", windowId: 2, active: true },
			],
		}));
		tracker = { event: vi.fn() };
	});

	describe("a tab in the same window", () => {
		const pick = { tabID: 2, menuWindowID: 1 };

		it("sends nothing when the tab is activated", async () => {
			const result = await checkMenuPick(pick, tracker,
				() => chrome.tabs.update(2, { active: true }));

			expect(result).toBeNull();
			expect(tracker.event).not.toHaveBeenCalled();
		});

		it("sends nothing when the user toggles straight back after the switch", async () => {
			const result = await checkMenuPick(pick, tracker, async () => {
				await chrome.tabs.update(2, { active: true });
				await chrome.tabs.update(1, { active: true });
			});

			expect(result).toBeNull();
		});

			// on some macOS setups, the menu's window says it isn't focused while
			// the menu is open, and no onFocusChanged fires when the menu closes
		it("sends nothing when the window never reports being focused", async () => {
			const get = chrome.windows.get;

			vi.spyOn(chrome.windows, "get").mockImplementation(async (id) =>
				({ ...await get(id), focused: false }));

			const result = await checkMenuPick(pick, tracker,
				() => chrome.tabs.update(2, { active: true }));

			expect(result).toBeNull();
			expect(tracker.event).not.toHaveBeenCalled();
		});

		it("reports a tab that's never activated", async () => {
			const result = await checkMenuPick(pick, tracker, doNothing);

			expect(result).toEqual({ tab_active: false, window_focused: true, other_window: false });
			expect(tracker.event).toHaveBeenCalledWith("focus-failed", result);
		});
	});

	describe("a tab in another window", () => {
		const pick = { tabID: 3, menuWindowID: 1 };

		it("sends nothing when the window comes forward", async () => {
				// tab 3 is already the active tab in window 2
			const result = await checkMenuPick(pick, tracker,
				() => chrome.windows.update(2, { focused: true }));

			expect(result).toBeNull();
		});

		it("sends nothing when the user goes back to the first window afterwards", async () => {
			const result = await checkMenuPick(pick, tracker, async () => {
				await chrome.windows.update(2, { focused: true });
				await chrome.windows.update(1, { focused: true });
			});

			expect(result).toBeNull();
		});

		it("reports a window that never comes forward", async () => {
			const result = await checkMenuPick(pick, tracker, doNothing);

			expect(result).toEqual({ tab_active: true, window_focused: false, other_window: true });
			expect(tracker.event).toHaveBeenCalledOnce();
		});

		it("says what state the window was in", async () => {
			await chrome.windows.update(2, { state: "fullscreen" });

			const result = await checkMenuPick(pick, tracker, doNothing);

			expect(result.window_state).toBe("fullscreen");
		});
	});

		// the pick message and the menu's calls take separate routes to the
		// worker, so the switch can land before the watch has started
	it("sends nothing when the switch happened before the watch started", async () => {
		await chrome.tabs.update(2, { active: true });

		const result = await checkMenuPick({ tabID: 2, menuWindowID: 1 }, tracker, doNothing);

		expect(result).toBeNull();
	});

	it("waits for the menu's window when it's passed as a promise", async () => {
		const result = await checkMenuPick(
			{ tabID: 2, menuWindowID: Promise.resolve(1) }, tracker, doNothing);

		expect(result.other_window).toBe(false);
	});

	it("leaves out other_window when the menu's window isn't known", async () => {
		const result = await checkMenuPick(
			{ tabID: 2, menuWindowID: Promise.resolve(null) }, tracker, doNothing);

		expect(result).toEqual({ tab_active: false, window_focused: true });
	});

	it("sends nothing when the tab closes during the watch", async () => {
		const result = await checkMenuPick({ tabID: 2, menuWindowID: 1 }, tracker,
			() => chrome.tabs.remove(2));

		expect(result).toBeNull();
		expect(tracker.event).not.toHaveBeenCalled();
	});

	it("does nothing without a tab ID", async () => {
		const wait = vi.fn(doNothing);
		const result = await checkMenuPick({ tabID: undefined }, tracker, wait);

		expect(result).toBeNull();
		expect(wait).not.toHaveBeenCalled();
	});

	it("watches for WatchTime and then stops listening", async () => {
		const activated = chrome.tabs.onActivated._listeners().length;
		const focused = chrome.windows.onFocusChanged._listeners().length;
		const wait = vi.fn(doNothing);

		await checkMenuPick({ tabID: 2, menuWindowID: 1 }, tracker, wait);

		expect(wait).toHaveBeenCalledWith(WatchTime);
		expect(chrome.tabs.onActivated._listeners()).toHaveLength(activated);
		expect(chrome.windows.onFocusChanged._listeners()).toHaveLength(focused);
	});
});
