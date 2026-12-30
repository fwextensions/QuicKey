import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

	// the popup attaches its message listeners in componentDidMount(), before
	// updateSettings() has replaced the default settings, which have no
	// shortcutsByID.  a modifySelected message in that gap, from a shortcut
	// pressed as the popup opens, threw "Cannot read properties of undefined
	// (reading '2-next-tab')" in updateMRUModifier() and dropped the press.
	// onMessage() now waits for the settings first.
	//
	// the component is constructed without rendering it, and the parts of
	// modifySelected that touch the UI are stubbed, since only the ordering
	// of the settings load and the message is under test.

const Commands = [
	{ name: "_execute_action", shortcut: "Alt+Q" },
	{ name: "010-open-popup-window", shortcut: "Ctrl+W" },
	{ name: "1-previous-tab", shortcut: "Alt+Z" },
	{ name: "2-next-tab", shortcut: "Alt+X" },
];

let App;
let releaseCommands;


beforeEach(async () => {
	vi.resetModules();

		// hold chrome.commands.getAll() until the test lets it go, so the
		// message can arrive while the settings are still loading
	vi.spyOn(chrome.commands, "getAll").mockImplementation(() =>
		new Promise((resolve) => { releaseCommands = () => resolve(Commands); }));

	App = (await import("@/popup/app")).default;
});

afterEach(() => {
	vi.restoreAllMocks();
});


function createApp(
	props = {})
{
	const app = new App({
		platform: "win",
		isPopup: true,
		navigatingRecents: false,
		focusSearch: false,
		initialQuery: "",
		initialShortcuts: [],
		tracker: { event: vi.fn(), set: vi.fn(), exception: vi.fn(), timing: vi.fn() },
		...props
	});

		// the component is never mounted, so keep setState() from warning,
		// and stub the parts of modifySelected that move the selection
	app.setState = vi.fn();
	app.modifySelected = vi.fn(() => Promise.resolve(0));

	return app;
}


describe("popup message before settings load", () => {
	it("waits for the settings instead of throwing", async () => {
		const app = createApp();
		const handled = app.onMessage({ message: "modifySelected", direction: 1 });

			// let everything before chrome.commands.getAll() settle, so the
			// message is definitely waiting on the settings
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(app.modifySelected).not.toHaveBeenCalled();

		releaseCommands();
		await handled;

			// the popup wasn't opened for search or recents navigation, so the
			// modifier comes from the open-popup-window shortcut, not the
			// default of Alt
		expect(app.mruModifier).toBe("Control");
		expect(app.modifySelected).toHaveBeenCalledExactlyOnceWith(1, true);
	});
});


	// the background holds the shortcuts pressed while the page is loading until
	// it hears this
describe("telling the background that the popup is ready", () => {
	function createLoadingApp(
		props)
	{
		const app = createApp(props);
		const load = Promise.withResolvers();

		app.port = { postMessage: vi.fn() };
		app.settings = { shortcuts: { mruSelect: "W" } };
		app.loadTabs = () => load.promise;
		app.popupApi.modifySelected = vi.fn(() => Promise.resolve());

		return { app, load };
	}

	it("waits for the tabs, since loading them resets the selection", async () => {
		const { app, load } = createLoadingApp();
		const loaded = app.loadFirstTabs();

		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(app.port.postMessage).not.toHaveBeenCalled();

		load.resolve([]);
		await loaded;
		expect(app.port.postMessage).toHaveBeenCalledExactlyOnceWith("popupReady");
	});

	it("waits for the first move when it's opened to navigate recents", async () => {
		const { app, load } = createLoadingApp({ navigatingRecents: true });
		const move = Promise.withResolvers();

		app.popupApi.modifySelected.mockReturnValue(move.promise);

		const loaded = app.loadFirstTabs();

		load.resolve([]);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(app.popupApi.modifySelected).toHaveBeenCalledOnce();
		expect(app.port.postMessage).not.toHaveBeenCalled();

		move.resolve();
		await loaded;
		expect(app.port.postMessage).toHaveBeenCalledOnce();
	});

	it("happens even if the tabs couldn't be loaded", async () => {
		const { app, load } = createLoadingApp();
		const loaded = app.loadFirstTabs();

		load.reject(new Error("no tabs"));
		await expect(loaded).rejects.toThrow("no tabs");
		expect(app.port.postMessage).toHaveBeenCalledOnce();
	});

	it("isn't done by the menu", async () => {
		const { app, load } = createLoadingApp({ isPopup: false });

		load.resolve([]);
		await app.loadFirstTabs();
		expect(app.port.postMessage).not.toHaveBeenCalled();
	});
});


it("two presses that arrive together move the selection twice", () => {
	const app = createApp();
	const updates = [];

	delete app.modifySelected;
	app.state = { ...app.state, selected: 0, matchingItems: [{}, {}, {}, {}] };
	app.setState = (update) => updates.push(update);

		// React can apply both changes in one render
	app.modifySelected(1, true);
	app.modifySelected(1, true);

	const state = updates.reduce((result, update) => ({ ...result, ...update(result) }), app.state);

	expect(state.selected).toBe(2);
});
