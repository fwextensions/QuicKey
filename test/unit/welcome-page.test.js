import { describe, it, expect, beforeEach, vi } from "vitest";
import { openWelcomePage, openPendingWelcomePage } from "@/background/welcome-page";

	// an update from 1.x can arrive while the browser has no window to open the
	// welcome page in.  the page should then open in the next normal window,
	// once, even if that window belongs to a later run of the worker.

const PendingKey = "welcomePagePending";
const WelcomeURL = `chrome-extension://${chrome.runtime.id}/options.html#/popup?welcome-v2`;
const NoWindowError = new Error("No current window");
const SidebarError = new Error("Tab creation is restricted in standalone sidebar mode.");
const NormalWindow = { id: 7, type: "normal", incognito: false };

let tracker;
let createTab;


const getPending = async () =>
	(await chrome.storage.local.get(PendingKey))[PendingKey];


beforeEach(async () => {
	vi.restoreAllMocks();
	await chrome.storage.local.remove(PendingKey);
	tracker = { event: vi.fn(), exception: vi.fn() };
	createTab = vi.spyOn(chrome.tabs, "create").mockResolvedValue({ id: 1 });
});


describe("welcome page", () => {
	it("opens right away when there's a window, and leaves nothing pending", async () => {
		await openWelcomePage(tracker);
		await openPendingWelcomePage(NormalWindow, tracker);

		expect(createTab).toHaveBeenCalledExactlyOnceWith({ url: WelcomeURL });
		expect(tracker.event).toHaveBeenCalledExactlyOnceWith("extension", "open-options");
		expect(await getPending()).toBeUndefined();
	});

	it("opens in the next normal window if the first attempt fails", async () => {
		createTab.mockRejectedValueOnce(NoWindowError);
		await openWelcomePage(tracker);

		expect(tracker.exception).toHaveBeenCalledExactlyOnceWith(NoWindowError);
		expect(tracker.event).not.toHaveBeenCalled();
		expect(await getPending()).toBe(true);

		await openPendingWelcomePage(NormalWindow, tracker);

		expect(createTab).toHaveBeenLastCalledWith({ url: WelcomeURL, windowId: 7 });
		expect(tracker.event).toHaveBeenCalledExactlyOnceWith("extension", "open-options");
		expect(await getPending()).toBeUndefined();
	});

		// the worker will usually have been shut down by the time a window opens
	it("opens the page after a worker restart", async () => {
		createTab.mockRejectedValueOnce(NoWindowError);
		await openWelcomePage(tracker);

		vi.resetModules();

		const restarted = await import("@/background/welcome-page");

		await restarted.openPendingWelcomePage(NormalWindow, tracker);

		expect(createTab).toHaveBeenLastCalledWith({ url: WelcomeURL, windowId: 7 });
	});

	it("opens only one page when several windows are restored at once", async () => {
		await chrome.storage.local.set({ [PendingKey]: true });

		await Promise.all([1, 2, 3].map((id) =>
			openPendingWelcomePage({ ...NormalWindow, id }, tracker)));

		expect(createTab).toHaveBeenCalledExactlyOnceWith({ url: WelcomeURL, windowId: 1 });
	});

		// without the queue, the window's check would read the flag before the
		// failed attempt had saved it
	it("handles a window that opens while the first attempt is failing", async () => {
		createTab.mockRejectedValueOnce(NoWindowError);

		await Promise.all([
			openWelcomePage(tracker),
			openPendingWelcomePage(NormalWindow, tracker),
		]);

		expect(createTab).toHaveBeenCalledTimes(2);
		expect(await getPending()).toBeUndefined();
	});

	it("waits for another window if the retry fails too", async () => {
		await chrome.storage.local.set({ [PendingKey]: true });
		createTab.mockRejectedValueOnce(NoWindowError);
		await openPendingWelcomePage(NormalWindow, tracker);

		expect(tracker.exception).toHaveBeenCalledExactlyOnceWith(NoWindowError);
		expect(await getPending()).toBe(true);

		await openPendingWelcomePage({ ...NormalWindow, id: 8 }, tracker);

		expect(createTab).toHaveBeenLastCalledWith({ url: WelcomeURL, windowId: 8 });
		expect(await getPending()).toBeUndefined();
	});

		// Edge's standalone sidebar looks like a normal window to onCreated, so
		// each one it opens retries and fails
	it("doesn't report the sidebar error again on each retry", async () => {
		createTab.mockRejectedValue(SidebarError);
		await openWelcomePage(tracker);
		await openPendingWelcomePage(NormalWindow, tracker);
		await openPendingWelcomePage({ ...NormalWindow, id: 8 }, tracker);

		expect(createTab).toHaveBeenCalledTimes(3);
		expect(tracker.exception).toHaveBeenCalledExactlyOnceWith(SidebarError);
		expect(await getPending()).toBe(true);

		createTab.mockResolvedValue({ id: 1 });
		await openPendingWelcomePage({ ...NormalWindow, id: 9 }, tracker);

		expect(createTab).toHaveBeenLastCalledWith({ url: WelcomeURL, windowId: 9 });
		expect(await getPending()).toBeUndefined();
	});

	it.each([
		["popup", { ...NormalWindow, type: "popup" }],
		["incognito", { ...NormalWindow, incognito: true }],
	])("doesn't use %s windows", async (_, window) => {
		await chrome.storage.local.set({ [PendingKey]: true });
		await openPendingWelcomePage(window, tracker);

		expect(createTab).not.toHaveBeenCalled();
		expect(await getPending()).toBe(true);
	});
});
