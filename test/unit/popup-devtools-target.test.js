import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createContext, resetContexts } from "../support/context";
import { createPopupLinkFake } from "../support/popup-link";
import popupWindow from "@/background/popup-window";

// a focused, undocked devtools window has no active tab, so the popup has to be
// positioned against the devtools window itself.  a hidden popup used to be
// shown at the right side of the screen instead.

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
		loadHideBehavior: vi.fn(),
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

vi.mock("@/background/settings", () => ({
	default: {
		get: vi.fn(() => Promise.resolve({
			showTabCount: false,
			hidePopupBehavior: "behind",
			currentWindowLimitRecents: false,
			navigateRecentsWithPopup: false,
		})),
	},
}));

const OpenPopupCommand = "010-open-popup-window";
const DevTools = {
	id: 99, type: "devtools", focused: true, left: 358, top: 310, width: 946, height: 603,
};

async function flush()
{
	for (let i = 0; i < 6; i++) {
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
}

async function openPopup({ isOpen, tabs = [], getLastFocused })
{
	const popupLink = createPopupLinkFake();

	popupWindow.isOpen.mockResolvedValue(isOpen);

	await createContext("/background.html", async () => {
		const { startController } = await import("@/shared/controller");

		return startController({ popupLink });
	});
	await flush();

	vi.spyOn(chrome.tabs, "query").mockResolvedValue(tabs);
	const lastFocused = vi.spyOn(chrome.windows, "getLastFocused")
		.mockImplementation(getLastFocused);

	chrome.commands.onCommand.dispatch(OpenPopupCommand);
	await flush();

	return { sendPopupMessage: popupLink.notify, lastFocused };
}

beforeEach(() => {
	vi.clearAllMocks();
	resetContexts({
		tabs: [{ id: 1, url: "https://a.example.com/", windowId: 1, active: true }],
	});
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("opening the popup over devtools", () => {
	it("creates a new popup over the devtools window", async () => {
		const { lastFocused } = await openPopup({ isOpen: false, getLastFocused: async () => DevTools });

		expect(lastFocused).toHaveBeenCalledWith({ windowTypes: ["devtools"] });
		expect(popupWindow.create.mock.calls[0][0]).toEqual(DevTools);
		expect(popupWindow.create.mock.calls[0][2]).toBe("center-center");
	});

	it("shows a hidden popup over the devtools window", async () => {
		const { sendPopupMessage } = await openPopup({ isOpen: true, getLastFocused: async () => DevTools });

		expect(sendPopupMessage).toHaveBeenCalledWith("showWindow",
			expect.objectContaining({ activeTab: undefined, targetWindow: DevTools }));
	});

	it.each([
		["isn't focused", async () => ({ ...DevTools, focused: false })],
		["doesn't exist", async () => { throw new Error("No last-focused window"); }],
	])("has no target if the devtools window %s", async (_, getLastFocused) => {
		const { sendPopupMessage } = await openPopup({ isOpen: true, getLastFocused });

		expect(sendPopupMessage.mock.calls[0][0]).toBe("showWindow");
		expect(sendPopupMessage.mock.calls[0][1].targetWindow).toBeUndefined();
	});

	it("doesn't look for devtools when there's an active tab", async () => {
		const tab = { id: 1, windowId: 1, url: "https://a.example.com/" };
		const { sendPopupMessage, lastFocused } = await openPopup({
			isOpen: true, tabs: [tab], getLastFocused: async () => DevTools });

		expect(lastFocused).not.toHaveBeenCalled();
		expect(sendPopupMessage.mock.calls[0][1].activeTab).toEqual(tab);
	});
});
