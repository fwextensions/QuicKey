import { describe, it, expect, vi } from "vitest";

	// when the toolbar menu is opened and closed before a slow worker start has
	// finished, sw.js has the menu's onConnect in its cache but the port is
	// already dead.  replaying it made every handler throw "Extension context
	// invalidated", left commandHandlers.js with no onCommand listener while the
	// rest of the cache was replayed, and left background.js thinking the menu
	// was still open.  seen on a Mac with a 1.5s start delay: a pick from the
	// menu followed by the toggle and popup shortcuts, all inside the delay, and
	// neither shortcut did anything.

vi.stubGlobal("importScripts", vi.fn());
vi.stubGlobal("skipWaiting", vi.fn());
vi.stubGlobal("clients", { claim: vi.fn() });


function connect(
	name)
{
	const port = chrome.runtime.connect();

	port.name = name;
	chrome.runtime.onConnect.dispatch(port);

	return port;
}


describe("sw.js replaying port connections", () => {
	it("skips a port that closed while it was cached, and says when a live one opened", async () => {
		const replayed = [];
		const start = Date.now();
		let finishLoading;

		importScripts.mockImplementation(() => {
			finishLoading = () => {
				chrome.runtime.onConnect.addListener((port) => {
						// like commandHandlers.js, an open menu means no
						// onCommand listener
					if (port.name === "menu") {
						chrome.commands.onCommand.removeListener(onCommand);
					}

					replayed.push(["connect", port.name, globalThis.replayedEventTime]);
				});
				chrome.commands.onCommand.addListener(onCommand);
				globalThis.backgroundLoaded();
			};
		});

		const onCommand = (command) => replayed.push(["command", command]);

		await import("@/background/sw");

		vi.spyOn(Date, "now").mockReturnValue(start);

			// the menu is opened and a tab picked, which closes it
		const menuPort = connect("menu");
		const channelPort = connect("channel://menu");

		Date.now.mockReturnValue(start + 300);
		menuPort.onDisconnect.dispatch(menuPort);
		channelPort.onDisconnect.dispatch(channelPort);

			// then two shortcuts are pressed, and the popup window's page
			// connects, all before the worker has finished starting
		Date.now.mockReturnValue(start + 700);
		chrome.commands.onCommand.dispatch("30-toggle-recent-tabs");

		Date.now.mockReturnValue(start + 1400);
		chrome.commands.onCommand.dispatch("020-focus-search");

		const popupPort = connect("popup");

		expect(replayed).toEqual([]);

		Date.now.mockReturnValue(start + 1500);
		finishLoading();

			// the closed ports aren't replayed, so the shortcuts still have a
			// listener to go to, and the port that's still open is replayed
			// with the time it connected rather than the time of the replay
		expect(replayed).toEqual([
			["command", "30-toggle-recent-tabs"],
			["command", "020-focus-search"],
			["connect", "popup", start + 1400],
		]);

			// the time is only there while a cached event is being replayed
		expect(globalThis.replayedEventTime).toBeUndefined();

			// a port that connects after the replay is handled live, and
			// closing it then is the handler's business
		const laterPort = connect("menu");

		laterPort.onDisconnect.dispatch(laterPort);

		expect(replayed.at(-1)).toEqual(["connect", "menu", undefined]);

		Date.now.mockRestore();
		void popupPort;
	});

		// the menu's page reports a second press of its shortcut on its port.
		// when that double-press is what started the worker, the report comes
		// before background.js has a listener on the port.
	it("hands a replayed port's listeners what the page posted while the worker was starting", async () => {
		const heard = [];
		let finishLoading;

		importScripts.mockImplementation(() => {
			finishLoading = () => {
				chrome.runtime.onConnect.addListener((port) => {
					heard.push(["connect", port.name]);
					port.onMessage.addListener((message, sender) =>
						heard.push([port.name, message, sender === port]));
				});
				globalThis.backgroundLoaded();
			};
		});

		vi.resetModules();
		await import("@/background/sw");

		const menuPort = connect("menu");
		const closedPort = connect("popup");

		menuPort.onMessage.dispatch({ message: "menuKey", key: "Alt" }, menuPort);
		menuPort.onMessage.dispatch({ message: "menuKey", key: "e" }, menuPort);
		closedPort.onMessage.dispatch("pickedItem", closedPort);
		closedPort.onDisconnect.dispatch(closedPort);

		expect(heard).toEqual([]);

		finishLoading();

			// in the order they were posted, after the port's own connect, and
			// nothing for the port that had closed
		expect(heard).toEqual([
			["connect", "menu"],
			["menu", { message: "menuKey", key: "Alt" }, true],
			["menu", { message: "menuKey", key: "e" }, true],
		]);

			// from here on the page's messages go straight to the listeners,
			// once each
		menuPort.onMessage.dispatch("pickedItem", menuPort);

		expect(heard.at(-1)).toEqual(["menu", "pickedItem", true]);
		expect(heard).toHaveLength(4);
		expect(menuPort.onMessage.listenerCount()).toBe(1);
		expect(closedPort.onMessage.listenerCount()).toBe(0);
	});
});
