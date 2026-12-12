import { describe, it, expect, beforeEach, vi } from "vitest";
import { resetContexts, createContext } from "../support/context";

	// the worker serves the controller's api to the popup on an ipc channel.
	// this loads the real background.js and controller, with the leaf modules
	// mocked.

vi.mock("@/background/popup-window", () => ({
	default: {
		tabID: 0,
		isVisible: false,
		hideBehavior: "behind",
		seedSize: vi.fn(() => Promise.resolve()),
		isOpen: vi.fn(() => Promise.resolve(false)),
		create: vi.fn(() => Promise.resolve({})),
		close: vi.fn(() => Promise.resolve()),
		on: vi.fn(),
		loadHideBehavior: vi.fn(),
	},
}));

vi.mock("@/background/toolbar-icon", () => ({
	default: {
		isNormal: true,
		setColorScheme: vi.fn(() => Promise.resolve()),
		setNormalIcon: vi.fn(() => Promise.resolve()),
		showTabCount: vi.fn(() => Promise.resolve()),
		updateTabCount: vi.fn(() => Promise.resolve()),
		resyncTabCount: vi.fn(() => Promise.resolve()),
	},
}));

vi.mock("@/background/settings", () => ({
	default: {
		get: () => Promise.resolve({
			showTabCount: false,
			hidePopupBehavior: "behind",
			currentWindowLimitRecents: false,
			navigateRecentsWithPopup: false,
		}),
	},
}));

	// the receivers background.js registers on each ipc channel, so a test
	// can make the calls the popup would, since the chrome fake doesn't
	// connect ports between contexts
const ipcReceivers = vi.hoisted(() => ({}));

vi.mock("@/lib/ipc", () => ({
	connect: (channelName) => ({
		call: () => Promise.resolve(),
		receive: (fns) => Object.assign(ipcReceivers[channelName] ??= {}, fns),
	}),
}));

	// the global error listeners need a window, and have their own tests
vi.mock("@/lib/error-handler", () => ({}));
vi.mock("@/background/startup", () => ({ default: vi.fn(() => Promise.resolve()) }));
vi.mock("@/background/check-menu-pick", () => ({
	default: vi.fn(() => Promise.resolve(null)),
}));


const OpenPopupCommand = "010-open-popup-window";

async function flush(
	times = 6)
{
	for (let i = 0; i < times; i++) {
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
}

function loadBackground()
{
	return createContext("/background.html", () => import("@/background/background"));
}


beforeEach(() => {
	vi.clearAllMocks();

	for (const name of Object.keys(ipcReceivers)) {
		delete ipcReceivers[name];
	}

	resetContexts({
		tabs: [{ id: 1, url: "https://a.example.com/", windowId: 1, active: true }],
	});
});


describe("the controller channel", () => {
	it("answers the popup's calls with the controller's state", async () => {
		await loadBackground();
		await flush();

			// opening the popup records the tab it was opened from
		chrome.commands.onCommand.dispatch(OpenPopupCommand, { id: 1, windowId: 1 });
		await flush();

		expect(Object.keys(ipcReceivers.controller))
			.toEqual(["getActiveTab", "flushAddTab", "stopNavigatingRecents"]);
		expect(ipcReceivers.controller.getActiveTab()).toMatchObject({ id: 1 });
	});

	it("answers even before the worker holds control", async () => {
			// a popup that took over while the worker was gone holds control
			// when this worker starts.  it answers its own calls, so one only
			// reaches this worker if it was made just before the popup took
			// over, and an answer from a fresh controller beats none.
		await new Promise((held) => navigator.locks.request("__control__", () => {
			held();

			return new Promise(() => {});
		}));

		await loadBackground();
		await flush();

		expect(ipcReceivers.controller.getActiveTab()).toBeNull();
	});
});
