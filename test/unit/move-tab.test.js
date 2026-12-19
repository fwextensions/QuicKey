import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import moveTabNextTo from "@/popup/move-tab";


	// the popup's move-left and move-right shortcuts put the selected tab next
	// to the active one.  a closed tab from chrome.sessions has no ID, and
	// passing tabs.move() an undefined ID threw "No matching signature", so a
	// closed tab is restored first and the restored tab is moved.
	//
	// the active tab is at index 3 of window 1 in each test.
describe("moveTabNextTo", () => {
	const activeTab = { id: 1, windowId: 1, index: 3 };
	let tabsMove;

	beforeEach(() => {
		tabsMove = vi.spyOn(chrome.tabs, "move")
			.mockImplementation((id, props) => Promise.resolve({ id, ...props }));
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	describe("an open tab", () => {
		it("moves a tab from another window to the active tab's right", async () => {
			const result = await moveTabNextTo({ id: 5, windowId: 2, index: 0 }, 1, activeTab);

			expect(tabsMove).toHaveBeenCalledWith(5, { windowId: 1, index: 4 });
			expect(result).toEqual({ id: 5, windowId: 1, index: 4 });
		});

		it("moves a tab from another window to the active tab's left", async () => {
			await moveTabNextTo({ id: 5, windowId: 2, index: 0 }, -1, activeTab);

			expect(tabsMove).toHaveBeenCalledWith(5, { windowId: 1, index: 3 });
		});

		it("does nothing when the tab's already there", async () => {
			const result = await moveTabNextTo({ id: 5, windowId: 1, index: 4 }, 1, activeTab);

			expect(result).toBeNull();
			expect(tabsMove).not.toHaveBeenCalled();
		});

		it("does nothing when no tab is selected", async () => {
			expect(await moveTabNextTo(undefined, 1, activeTab)).toBeNull();
			expect(tabsMove).not.toHaveBeenCalled();
		});

		it("unwraps the array Firefox resolves to", async () => {
			tabsMove.mockImplementation((id, props) => Promise.resolve([{ id, ...props }]));

			const result = await moveTabNextTo({ id: 5, windowId: 2, index: 0 }, 1, activeTab);

			expect(result).toEqual({ id: 5, windowId: 1, index: 4 });
		});
	});

	describe("a closed tab", () => {
		const closedTab = { sessionId: "42", url: "https://a.example.com/", windowId: 1 };

		it("restores the tab and moves the restored one", async () => {
			vi.spyOn(chrome.sessions, "restore")
				.mockResolvedValue({ tab: { id: 9, windowId: 2, index: 6 } });
			vi.spyOn(chrome.tabs, "get").mockResolvedValue(activeTab);

			const result = await moveTabNextTo(closedTab, 1, activeTab);

			expect(chrome.sessions.restore).toHaveBeenCalledWith("42");
			expect(tabsMove).toHaveBeenCalledWith(9, { windowId: 1, index: 4 });
			expect(result.id).toBe(9);
		});

		it("uses the active tab's index after the restore", async () => {
				// restored to the active tab's left, which pushes it to index 4
			vi.spyOn(chrome.sessions, "restore")
				.mockResolvedValue({ tab: { id: 9, windowId: 1, index: 2 } });
			vi.spyOn(chrome.tabs, "get").mockResolvedValue({ ...activeTab, index: 4 });

			await moveTabNextTo(closedTab, 1, activeTab);

			expect(chrome.tabs.get).toHaveBeenCalledWith(1);
			expect(tabsMove).toHaveBeenCalledWith(9, { windowId: 1, index: 4 });
		});

		it("returns a restored tab that's already in place, so it still gets focused", async () => {
			vi.spyOn(chrome.sessions, "restore")
				.mockResolvedValue({ tab: { id: 9, windowId: 1, index: 4 } });
			vi.spyOn(chrome.tabs, "get").mockResolvedValue(activeTab);

			const result = await moveTabNextTo(closedTab, 1, activeTab);

			expect(tabsMove).not.toHaveBeenCalled();
			expect(result.id).toBe(9);
		});

		it("gives up when the session was a whole window", async () => {
			vi.spyOn(chrome.sessions, "restore").mockResolvedValue({ window: { id: 3 } });

			const result = await moveTabNextTo(closedTab, 1, activeTab);

			expect(result).toBeNull();
			expect(tabsMove).not.toHaveBeenCalled();
		});
	});
});
