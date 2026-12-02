import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

	// what reaches GA from tracker.exception().  the description is the only
	// thing distinguishing one report from another there, and GA buckets
	// everything past 500 distinct values into "(other)", so errors we can't act
	// on don't just cost quota -- they push the ones we can act on out of the
	// report entirely.

const ga4 = vi.hoisted(() => ({
	trackEvent: vi.fn(),
	setEventsParameter: vi.fn(),
}));

vi.mock("@/lib/ga4mp", () => ({ default: () => ga4 }));

const Tracker = (await import("@/background/tracker")).default;

let tracker;


	// the description of every exception event that made it through
function sentDescriptions()
{
	return ga4.trackEvent.mock.calls
		.filter(([event]) => event === "exception")
		.map(([, params]) => params.description);
}


beforeEach(() => {
	vi.clearAllMocks();
	tracker = new Tracker({ id: "G-TEST" });
});


describe("tracker.exception() filtering", () => {
	it.each([
		["a full disk",
			"Error: IO error: .../001053.ldb: FILE_ERROR_NO_SPACE (ChromeMethodBFE: 3)"],
		["a tab that's already gone",
			"Error: No tab with id: 211632806."],
		["a tab being dragged",
			"Error: Tabs cannot be edited right now (user may be dragging a tab)."],
	])("doesn't report %s", (label, message) => {
		tracker.exception(message);

		expect(sentDescriptions()).toEqual([]);
	});

		// these arrive buried in a stack or an unhandled-rejection wrapper as
		// often as they do on their own
	it("matches an ignored error inside a larger stack", () => {
		tracker.exception(
			"Caught unhandled promise rejection:\nError: No tab with id: 42.\n    at add (background.js:1:1)");

		expect(sentDescriptions()).toEqual([]);
	});

	it("filters an Error object the same as a string", () => {
		const error = new Error("Tabs cannot be edited right now (user may be dragging a tab).");

		error.stack = `Error: ${error.message}\n    at toggle (background.js:1:1)`;

		tracker.exception(error);

		expect(sentDescriptions()).toEqual([]);
	});

		// the noisiest message of all, kept on purpose: coalescing the badge
		// writes should have cut it down, and filtering it now would hide
		// whether that worked
	it("still reports the browser shutting down", () => {
		tracker.exception("Error: The browser is shutting down.");

		expect(sentDescriptions()).toEqual(["Error: The browser is shutting down."]);
	});

	it("reports an ordinary error", () => {
		tracker.exception("TypeError: Cannot read properties of undefined");

		expect(sentDescriptions()).toEqual(["TypeError: Cannot read properties of undefined"]);
	});

	it("reports a missing error as a generic one", () => {
		tracker.exception();

		expect(sentDescriptions()).toEqual(["Generic error"]);
	});

	it("passes the fatal flag through", () => {
		tracker.exception("TypeError: boom", true);

		const [, params] = ga4.trackEvent.mock.calls.at(-1);

		expect(params.fatal).toBe(true);
	});

		// an error object with neither stack nor message leaves description
		// undefined, which the filter must not throw on
	it("doesn't throw on an error it can't describe", () => {
		expect(() => tracker.exception({})).not.toThrow();
	});
});


describe("tracker.exception() scrubbing", () => {
	it("replaces URLs in the description GA gets", () => {
		const error = new Error('Invalid url: "https://example.com/secret".');

		error.stack = `Error: ${error.message}\n    at open (js/popup.js:9:4)`;
		tracker.exception(error);

		expect(sentDescriptions()).toEqual([
			'Error: Invalid url: "<https url>".\n    at open (js/popup.js:9:4)'
		]);
	});

	it("replaces URLs in a description passed as a string", () => {
		tracker.exception("Caught unhandled promise rejection:\nError: No window for https://example.com/x");

		expect(sentDescriptions()).toEqual([
			"Caught unhandled promise rejection:\nError: No window for <https url>"
		]);
	});
});


describe("PostHog sampling", () => {
	let capture;
	let SampledTracker;

	beforeEach(async () => {
		vi.resetModules();
		capture = vi.fn();
		vi.doMock("@/lib/posthog", () => ({
			createPostHogClient: () => ({ capture, register: vi.fn() })
		}));
		SampledTracker = (await import("@/background/tracker")).default;
		tracker = new SampledTracker({ id: "G-TEST" });
	});

	afterEach(() => {
		vi.doUnmock("@/lib/posthog");
		vi.restoreAllMocks();
	});

	it("sends a sampled-in per-use event to PostHog with its weight", () => {
		vi.spyOn(Math, "random").mockReturnValue(0.05);
		tracker.event("recents", "toggle-shortcut");

		expect(capture).toHaveBeenCalledWith("toggle-shortcut",
			{ event_category: "recents", sample_rate: 0.1, weight: 10 });
	});

		// GA still gets every event, so the two can be compared
	it("drops a sampled-out event from PostHog but still sends it to GA", () => {
		vi.spyOn(Math, "random").mockReturnValue(0.5);
		tracker.event("popup-session", { ms: 300, reason: "blur" });

		expect(capture).not.toHaveBeenCalled();
		expect(ga4.trackEvent).toHaveBeenCalledWith("popup-session", { ms: 300, reason: "blur" });
	});

	it("doesn't sample other events", () => {
		vi.spyOn(Math, "random").mockReturnValue(0.99);
		tracker.event("recents", "toggle");

		expect(capture).toHaveBeenCalledWith("toggle", { event_category: "recents" });
	});

		// startup.js has already kept 1% of wake-ups, and PostHog keeps a
		// tenth of those.  GA doesn't get the rate, so its params are unchanged.
	it("folds a rate the caller already sampled at into the weight", () => {
		vi.spyOn(Math, "random").mockReturnValue(0.05);
		tracker.timing("loading", "background-loaded", 41.2,
			{ start_type: "wakeup", sample_rate: 0.01 });

		expect(capture).toHaveBeenCalledWith("background-loaded", {
			start_type: "wakeup", event_category: "loading", ms: 41,
			sample_rate: 0.001, weight: 1000
		});
		expect(ga4.trackEvent).toHaveBeenCalledWith("background-loaded",
			{ start_type: "wakeup", event_category: "loading", ms: 41 });
	});

	it("doesn't sample events from an unpacked build", () => {
		const devTracker = new SampledTracker({
			id: "G-TEST",
			settings: { persistentEventParameters: { installType: "development" } }
		});

		vi.spyOn(Math, "random").mockReturnValue(0.99);
		devTracker.event("recents", "toggle-shortcut");
		devTracker.timing("loading", "background-loaded", 41, { start_type: "wakeup" });

		expect(capture).toHaveBeenCalledWith("toggle-shortcut", { event_category: "recents" });
		expect(capture).toHaveBeenCalledWith("background-loaded",
			{ start_type: "wakeup", event_category: "loading", ms: 41 });
	});

	it("doesn't sample a browser-startup load", () => {
		vi.spyOn(Math, "random").mockReturnValue(0.99);
		tracker.timing("loading", "background-loaded", 900, { start_type: "browser-startup" });

		expect(capture).toHaveBeenCalledWith("background-loaded",
			{ start_type: "browser-startup", event_category: "loading", ms: 900 });
	});
});


describe("PostHog-only super properties", () => {
	it("sends posthog.superProperties to PostHog but not to GA", async () => {
		vi.resetModules();

		const createPostHogClient = vi.fn(() => ({ capture: vi.fn(), register: vi.fn() }));

		vi.doMock("@/lib/posthog", () => ({ createPostHogClient }));

		const FreshTracker = (await import("@/background/tracker")).default;

		new FreshTracker({
			id: "G-TEST",
			posthog: {
				apiKey: "phc_test",
				superProperties: { $browser: "Brave", $browser_version: 131 }
			},
			settings: {
				persistentEventParameters: { page_location: "/background.html", version: "2.5.1" }
			}
		});

		expect(createPostHogClient.mock.calls[0][0].superProperties).toEqual({
			$browser: "Brave",
			$browser_version: 131,
			page_location: "/background.html",
			version: "2.5.1",
			$current_url: "/background.html"
		});

		vi.doUnmock("@/lib/posthog");
	});
});
