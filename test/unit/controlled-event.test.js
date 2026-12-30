import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { resetContexts } from "../support/context";

	// events that arrive before this context has control are held, and replayed
	// when it gets control.  control-handoff.regression.test.js covers the
	// replay itself.  these cover how old the events are taken to be.

let control;
let addListener;
let getEventTime;
let replayAtTime;
let seen;


	// the locks fake grants a lock through promises alone, so no timers have to
	// run for it
async function takeControl()
{
	control.claimWhenAvailable(() => {});
	await vi.waitFor(() => expect(control.isHeld()).toBe(true));
}


beforeEach(async () => {
	resetContexts();
	vi.spyOn(Date, "now").mockReturnValue(100000);

	control = (await import("@/shared/control")).default;
	({ addListener } = await import("@/shared/controlledEvent"));
	({ getEventTime, replayAtTime } = await import("@/shared/eventTime"));

	seen = [];
	addListener("tabs.onActivated", ({ tabId }) => {
		seen.push([tabId, getEventTime()]);
	});
});

afterEach(() => {
	vi.restoreAllMocks();
});


describe("an event held until this context has control", () => {
	it("is replayed with the time it arrived", async () => {
		chrome.tabs.onActivated.dispatch({ tabId: 1 });
		Date.now.mockReturnValue(100500);
		await takeControl();

		expect(seen).toEqual([[1, 100000]]);
	});

	it("keeps the time it first arrived if sw.js had already held it", async () => {
		replayAtTime(98500, () => chrome.tabs.onActivated.dispatch({ tabId: 1 }));
		Date.now.mockReturnValue(100500);
		await takeControl();

		expect(seen).toEqual([[1, 98500]]);
	});

	it("is dropped after being held here for a second", async () => {
		chrome.tabs.onActivated.dispatch({ tabId: 1 });
		Date.now.mockReturnValue(101000);
		await takeControl();

		expect(seen).toEqual([]);
	});

	it("doesn't affect the time of events that arrive afterwards", async () => {
		chrome.tabs.onActivated.dispatch({ tabId: 1 });
		Date.now.mockReturnValue(100500);
		await takeControl();
		chrome.tabs.onActivated.dispatch({ tabId: 2 });

		expect(seen).toEqual([[1, 100000], [2, 100500]]);
	});
});


describe("replayAtTime()", () => {
	it("clears the time even if a listener throws", () => {
		expect(() => replayAtTime(5, () => { throw new Error("boom"); })).toThrow("boom");
		expect(getEventTime()).toBe(100000);
	});
});
