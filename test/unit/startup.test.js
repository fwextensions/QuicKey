import { describe, it, expect, beforeEach, vi } from "vitest";
import handleStartup from "@/background/startup";

	// the boot-tail behavior extracted from background.js: recording the
	// running version (only when it changed), restoring the toolbar icon's
	// color scheme, replaying sw.js's cached events, and deciding -- from the
	// onInstalled reason plus the version the user last ran -- whether to
	// open the options page with the v2 welcome message.

	// k.Version comes from the fake manifest
const CurrentVersion = "2.0.2";


function makeDeps({
	lastUsedVersion,
	installedWith,
	installReason = null,
	browserStartup = false } = {})
{
	const data = { lastUsedVersion, colorScheme: "dark" };
	const writes = [];

	return {
		data,
		writes,
		deps: {
			storage: {
				set: async (task) => {
					const result = await task(data);

					if (result) {
						Object.assign(data, result);
						writes.push(result);
					}

					return data;
				},
			},
			toolbarIcon: { setColorScheme: vi.fn() },
			tracker: {
				timing: vi.fn(),
				event: vi.fn(),
				exception: vi.fn(),
			},
				// no argument: model the wake-up case, where onInstalled never
				// fires and the promise stays pending forever
			installedPromise: installedWith
				? Promise.resolve(installedWith)
				: new Promise(() => {}),
			getInstallReason: () => installReason,
			isBrowserStartup: () => browserStartup,
		},
	};
}

function flush()
{
	return new Promise((resolve) => setTimeout(resolve, 0));
}


beforeEach(() => {
		// vi.spyOn() reuses the existing spy (and its call history) when the
		// same method is spied twice, so restore between tests
	vi.restoreAllMocks();
});


describe("startup", () => {
	it("on first install, records the running version and tracks the install", async () => {
		const { deps, writes } = makeDeps({
			lastUsedVersion: "",
			installedWith: { reason: "install" },
		});

		await handleStartup(deps);

		expect(writes).toEqual([{ lastUsedVersion: CurrentVersion }]);
		expect(deps.toolbarIcon.setColorScheme).toHaveBeenCalledWith("dark");
		expect(deps.tracker.event).toHaveBeenCalledWith("extension", "install", undefined);
	});

	it("on a plain worker wake-up, skips the storage write", async () => {
		const { deps, writes } = makeDeps({ lastUsedVersion: CurrentVersion });

		handleStartup(deps);
		await flush();

			// the version didn't change, so startup must not rewrite storage --
			// this runs on every worker cold start
		expect(writes).toEqual([]);
		expect(deps.tracker.event).not.toHaveBeenCalled();
	});

	it("always reports the load time on an install or update", async () => {
		const { deps } = makeDeps({ lastUsedVersion: "2.0.1", installReason: "update" });

		vi.spyOn(Math, "random").mockReturnValue(0.99);
		handleStartup(deps);
		await flush();

		expect(deps.tracker.timing).toHaveBeenCalledWith("loading", "background-loaded",
			expect.any(Number), { start_type: "update" });
	});

		// reloading an unpacked build fires onInstalled as an update, but
		// leaves the version unchanged
	it("treats a reload with the same version as an update", async () => {
		const { deps } = makeDeps({ lastUsedVersion: CurrentVersion, installReason: "update" });

		vi.spyOn(Math, "random").mockReturnValue(0.99);
		handleStartup(deps);
		await flush();

		expect(deps.tracker.timing).toHaveBeenCalledWith("loading", "background-loaded",
			expect.any(Number), { start_type: "update" });
	});

	it("falls back to the version change if onInstalled was missed", async () => {
		const { deps } = makeDeps({ lastUsedVersion: "2.0.1" });

		vi.spyOn(Math, "random").mockReturnValue(0.99);
		handleStartup(deps);
		await flush();

		expect(deps.tracker.timing).toHaveBeenCalledWith("loading", "background-loaded",
			expect.any(Number), { start_type: "update" });
	});

	it("always reports the load time on a browser startup", async () => {
		const { deps } = makeDeps({ lastUsedVersion: CurrentVersion, browserStartup: true });

		vi.spyOn(Math, "random").mockReturnValue(0.99);
		handleStartup(deps);
		await flush();

		expect(deps.tracker.timing).toHaveBeenCalledWith("loading", "background-loaded",
			expect.any(Number), { start_type: "browser-startup" });
	});

		// the worker wakes constantly, so routine wake-ups are only sampled
	it("reports the load time on only a sample of plain wake-ups", async () => {
		const skipped = makeDeps({ lastUsedVersion: CurrentVersion });
		const sampled = makeDeps({ lastUsedVersion: CurrentVersion });
		const random = vi.spyOn(Math, "random");

		random.mockReturnValue(0.5);
		handleStartup(skipped.deps);
		await flush();
		random.mockReturnValue(0.001);
		handleStartup(sampled.deps);
		await flush();

		expect(skipped.deps.tracker.timing).not.toHaveBeenCalled();
		expect(sampled.deps.tracker.timing).toHaveBeenCalledWith("loading", "background-loaded",
			expect.any(Number), { start_type: "wakeup", sample_rate: 0.01 });
	});

	it("reports every wake-up from an unpacked build", async () => {
		const { deps } = makeDeps({ lastUsedVersion: CurrentVersion });

		deps.tracker.sampled = false;
		vi.spyOn(Math, "random").mockReturnValue(0.99);
		handleStartup(deps);
		await flush();

		expect(deps.tracker.timing).toHaveBeenCalledWith("loading", "background-loaded",
			expect.any(Number), { start_type: "wakeup" });
	});

	it("opens the options page with the welcome message when updating from 1.8", async () => {
		const { deps, writes } = makeDeps({
			lastUsedVersion: "1.8.4",
			installedWith: { reason: "update", previousVersion: "1.8.4" },
		});
		const createTab = vi.spyOn(chrome.tabs, "create");

		await handleStartup(deps);

		expect(writes).toEqual([{ lastUsedVersion: CurrentVersion }]);
		expect(createTab).toHaveBeenCalledExactlyOnceWith({
			url: `chrome-extension://${chrome.runtime.id}/options.html#/popup?welcome-v2`,
		});
		expect(deps.tracker.event).toHaveBeenCalledWith("extension", "update", "1.8.4");
		expect(deps.tracker.event).toHaveBeenCalledWith("extension", "open-options");
	});

	it("opens the welcome message when updating from 1.7, as Edge store users do", async () => {
		const { deps } = makeDeps({
			lastUsedVersion: "1.7.4",
			installedWith: { reason: "update", previousVersion: "1.7.4" },
		});
		const createTab = vi.spyOn(chrome.tabs, "create");

		await handleStartup(deps);

		expect(createTab).toHaveBeenCalledExactlyOnceWith({
			url: `chrome-extension://${chrome.runtime.id}/options.html#/popup?welcome-v2`,
		});
	});

		// Edge rejects tabs.create() while its standalone sidebar is the only
		// window.  the failure should be reported, not thrown as an unhandled
		// rejection.  welcome-page.test.js covers opening the page later.
	it("reports a failed welcome tab and doesn't count it as opened", async () => {
		const { deps } = makeDeps({
			lastUsedVersion: "1.7.4",
			installedWith: { reason: "update", previousVersion: "1.7.4" },
		});
		const sidebarError = new Error("Tab creation is restricted in standalone sidebar mode.");
		const createTab = vi.spyOn(chrome.tabs, "create").mockRejectedValue(sidebarError);

		await handleStartup(deps);

		expect(createTab).toHaveBeenCalledOnce();
		expect(deps.tracker.exception).toHaveBeenCalledExactlyOnceWith(sidebarError);
		expect(deps.tracker.event).toHaveBeenCalledWith("extension", "update", "1.7.4");
		expect(deps.tracker.event).not.toHaveBeenCalledWith("extension", "open-options");
	});

	it("does not open the welcome message on a fresh install", async () => {
		const { deps } = makeDeps({
			lastUsedVersion: "",
			installedWith: { reason: "install" },
		});
		const createTab = vi.spyOn(chrome.tabs, "create");

		await handleStartup(deps);

		expect(createTab).not.toHaveBeenCalled();
	});

	it("does not open the options page for updates from other versions", async () => {
		const { deps } = makeDeps({
			lastUsedVersion: "2.0.1",
			installedWith: { reason: "update", previousVersion: "2.0.1" },
		});
		const createTab = vi.spyOn(chrome.tabs, "create");

		await handleStartup(deps);

		expect(createTab).not.toHaveBeenCalled();
		expect(deps.tracker.event).toHaveBeenCalledWith("extension", "update", "2.0.1");
	});

	it("routes a failure anywhere in the chain to the tracker instead of throwing", async () => {
		const { deps } = makeDeps({ lastUsedVersion: "" });
		const boom = new Error("storage exploded");

		deps.storage.set = () => Promise.reject(boom);

		await handleStartup(deps);

		expect(deps.tracker.exception).toHaveBeenCalledWith(boom);
	});
});
