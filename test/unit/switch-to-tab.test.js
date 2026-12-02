import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import switchToTab from "@/popup/switch-to-tab";


	// in 2.5.0 and 2.5.1, picking a tab in the toolbar menu could close the menu
	// without switching tabs (#170, #173).  the menu's page made the two calls
	// one after the other, and focusing the window could destroy the page before
	// it got to the second.  a windows.update() that never settles stands in for
	// that here: whatever is chained behind it never runs.
describe("switchToTab", () => {
	const tab = { id: 7, windowId: 3 };
	const neverSettles = () => new Promise(() => {});
	let windowsUpdate;
	let tabsUpdate;

	beforeEach(() => {
		windowsUpdate = vi.spyOn(chrome.windows, "update")
			.mockImplementation((id) => Promise.resolve({ id }));
		tabsUpdate = vi.spyOn(chrome.tabs, "update")
			.mockImplementation((id, props) => Promise.resolve({ id, ...props }));
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	describe("from the toolbar menu", () => {
		it("activates the tab even if the page never hears back about the window", () => {
			windowsUpdate.mockImplementation(neverSettles);

			switchToTab(tab, undefined, true);

			expect(tabsUpdate).toHaveBeenCalledWith(7, { active: true });
			expect(windowsUpdate).toHaveBeenCalledWith(3, { focused: true });
		});

		it("focuses the window even if the page never hears back about the tab", () => {
			tabsUpdate.mockImplementation(neverSettles);

			switchToTab(tab, undefined, true);

			expect(windowsUpdate).toHaveBeenCalledWith(3, { focused: true });
		});

		it("sends the window focus first, the order the browser will handle them in", () => {
			switchToTab(tab, undefined, true);

			expect(windowsUpdate.mock.invocationCallOrder[0])
				.toBeLessThan(tabsUpdate.mock.invocationCallOrder[0]);
		});

		it("passes extra options, like an unsuspend URL, to tabs.update()", () => {
			switchToTab(tab, { url: "https://example.com/" }, true);

			expect(tabsUpdate).toHaveBeenCalledWith(7,
				{ active: true, url: "https://example.com/" });
		});

		it("resolves to the updated tab", async () => {
			await expect(switchToTab(tab, undefined, true))
				.resolves.toEqual({ id: 7, active: true });
		});

		it("rejects if the tab can't be activated", async () => {
			tabsUpdate.mockImplementation(() => Promise.reject(new Error("No tab with id: 7.")));

			await expect(switchToTab(tab, undefined, true))
				.rejects.toThrow("No tab with id");
		});
	});

	describe("from the popup window", () => {
		it("waits for the window to be focused before activating the tab", async () => {
			let focusWindow;

			windowsUpdate.mockImplementation(() => new Promise((resolve) => {
				focusWindow = resolve;
			}));

			const switched = switchToTab(tab, undefined, false);

			expect(windowsUpdate).toHaveBeenCalledWith(3, { focused: true });
			expect(tabsUpdate).not.toHaveBeenCalled();

			focusWindow({ id: 3 });

			await expect(switched).resolves.toEqual({ id: 7, active: true });
			expect(tabsUpdate).toHaveBeenCalledWith(7, { active: true });
		});

		it("passes extra options to tabs.update()", async () => {
			await switchToTab(tab, { url: "https://example.com/" }, false);

			expect(tabsUpdate).toHaveBeenCalledWith(7,
				{ active: true, url: "https://example.com/" });
		});
	});
});
