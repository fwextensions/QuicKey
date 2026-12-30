import log from "@/background/persistent-log";
import { replayAtTime } from "@/shared/eventTime";

	// recommended by wOxxOm for avoiding service worker install issues
	// https://groups.google.com/a/chromium.org/g/chromium-extensions/c/yo_2j-N0-Vg/m/kMDVdhaIAAAJ
globalThis.oninstall = () => skipWaiting();
globalThis.onactivate = () => clients.claim();

	// persistent-log gates on DEBUG, which error-handler.js sets -- but that
	// doesn't run until background.js is imported below, which is too late for
	// anything logged from here.  same default it uses.
globalThis.DEBUG ??= import.meta.env.MODE !== "production";

	// in dev, stamp the toolbar icon's tooltip with when this worker started.
	// the title doesn't survive a browser restart, so if it still reads just
	// "QuicKey" hours after one, no worker has run since.  unlike the
	// persistent log, this doesn't depend on chrome.storage answering, and
	// unlike opening devtools, checking it doesn't start the worker.
	//
	// replace any earlier worker's stamp rather than the whole title: a worker
	// that starts while the popup holds control never writes the badge, so it
	// would otherwise wipe out the tab count the popup put in the title.
if (globalThis.DEBUG) {
		// include the date, since a stamp from a previous day's launch would
		// otherwise look like it's from today
	const now = new Date();
	const date = now.toLocaleDateString("en-US",
		{ month: "2-digit", day: "2-digit", year: "numeric" });

	globalThis.workerStartMarker = `(worker started ${date} ${now.toLocaleTimeString()})`;
	chrome.action.getTitle({})
		.then((title) => chrome.action.setTitle({
			title: `${title.replace(/ \(worker started [^)]*\)$/, "")} ${globalThis.workerStartMarker}`
		}))
		.catch(() => {});
}

	// these are the ones worth a persistent record, at the earliest point we
	// can take one.  the worker console is lost when the worker is replaced, so
	// a startup handled by an earlier worker instance would leave no trace
	// there; this survives.  logging every cached event would mean a storage
	// write per restored tab, hence the filter.
const LoggedEvents = new Set(["runtime.onStartup", "runtime.onInstalled", "commands.onCommand"]);

	// cached user actions older than this are dropped rather than replayed.  a
	// command in particular has to run close to when it was pressed or not at
	// all: replaying a toggle after a long stall flips tabs out from under the
	// user, which was seen happening 18 minutes late.
const MaxCachedEventAge = 2000;

	// the events the age limit applies to.  the rest are bookkeeping, which is
	// still right to apply late, and wrong to lose: a tab opened while the
	// worker spent 8s waiting on the storage lock had its onCreated and
	// onActivated dropped as stale, so it never made it into the recents.
const ExpiringEventNames = new Set(["commands.onCommand", "runtime.onConnect", "runtime.onMessage"]);

	// background.js can sit in a top-level await for minutes when the storage
	// lock is held, so cap the bookkeeping events by count instead, keeping the
	// newest
const MaxCachedEvents = 500;

const isExpired = ([eventName, , time], cutoff) =>
	ExpiringEventNames.has(eventName) && time < cutoff;

	// the one cached event whose placeholder listener can't stay attached.  the
	// toolbar menu needs NO onCommand listener anywhere in the extension while
	// it's open, so Chrome passes alt-W and the rest to it as key events --
	// see enableCommands() in commandHandlers.js.
const DetachedEventNames = new Set(["commands.onCommand"]);

	// ports that connected and then closed again while their onConnect was
	// still in the cache.  that's the toolbar menu being opened and closed, by
	// a pick or a second press of its shortcut, before a slow worker start has
	// finished.  such a port must not be replayed:
	//
	//   - reading onMessage or onDisconnect on it throws "Extension context
	//     invalidated", so every handler fails partway through.
	//   - by then commandHandlers.js has removed the onCommand listener for a
	//     menu that isn't open, so any shortcuts cached after it are replayed
	//     to nobody, a few ms before taking control adds the listener back.
	//   - and background.js has stored the port as the open menu, with nothing
	//     to ever clear it, so the shortcuts that step through the recents are
	//     sent to a dead port until the menu is next opened and closed.
	//
	// background.js is told what happened on the port instead, through the
	// onClosedPort() it passes to backgroundLoaded(), since a second press of
	// the menu's shortcut still has to toggle the tabs.  the value for each
	// port is when it closed.
const closedPorts = new WeakMap();

	// what each cached port has posted so far.  a page posts as soon as it has
	// connected, and Chrome doesn't hold a message for a listener that's added
	// later, so anything posted before background.js got to the port's
	// onConnect was lost.  that included the key the toolbar menu's page
	// reports when its shortcut is pressed a second time: a double-press that
	// started the worker could only be judged by how long the port stayed
	// open, and one that kept it open 465 ms didn't toggle.  the messages are
	// handed to the port's real listeners right after its connect is replayed.
	// a port never has more than a handful this early, but a page that's stuck
	// in a loop shouldn't be able to fill the worker's memory while it starts.
const MaxCachedPortMessages = 50;
const cachedPortMessages = new Map();

function watchPort(
	port)
{
	try {
		const messages = [];
		const keep = (message) => {
			if (messages.length < MaxCachedPortMessages) {
				messages.push(message);
			}
		};

		port.onDisconnect.addListener(() => closedPorts.set(port, Date.now()));
		port.onMessage.addListener(keep);
		cachedPortMessages.set(port, { messages, keep });
	} catch (error) {
			// the placeholder listener must never throw
	}
}

	// stop keeping a port's messages, and return the ones it posted
function takePortMessages(
	port)
{
	const { messages = [], keep } = cachedPortMessages.get(port) || {};

	cachedPortMessages.delete(port);

	try {
		keep && port.onMessage.removeListener(keep);
	} catch (error) {
			// a port that has closed throws when it's touched
	}

	return messages;
}

function cacheEvents(
	eventNames)
{
		// walk down the dot path specified in name, starting from chrome
	const getEvent = (name) => name.split(".").reduce((res, key) => res[key], chrome);

	let cache = [];
	const listeners = eventNames.map((eventName) => {
		const listener = (...eventArgs) => {
				// after the replay, this is just a placeholder
			if (cache) {
					// drop anything that's already too old to replay, rather
					// than collecting it for the whole stall
				const cutoff = Date.now() - MaxCachedEventAge;

				cache = cache.filter((event) => !isExpired(event, cutoff));
				cache.push([eventName, eventArgs, Date.now()]);

				if (eventName === "runtime.onConnect") {
					watchPort(eventArgs[0]);
				}

				if (cache.length > MaxCachedEvents) {
					cache = cache.slice(-MaxCachedEvents);
				}
				LoggedEvents.has(eventName) && log("sw caught:", eventName);
			}
		};

		getEvent(eventName).addListener(listener);

		return [eventName, listener];
	});

	return function dispatchCachedEvents(
		loaded,
		{ onClosedPort } = {})
	{
		const events = cache;

		if (!events) {
				// already dispatched
			return;
		}

			// stop caching, but leave the listeners attached.  Chrome drops an
			// event's wake-up registration when a worker removes the last
			// listener for it, and then that event never starts the worker
			// again, until something like devtools does.  removing these after
			// background.js threw on import, before adding its own listeners,
			// wiped every registration but the one an earlier module had made,
			// causing the shortcuts, tab events and onStartup to all go dead.
		cache = null;

			// only the ports still in the cache need their messages.  the rest
			// were dropped from it as too old, or have nothing to be replayed
			// to.
		const replayedPorts = new Set(!loaded ? [] : events
			.filter(([eventName]) => eventName === "runtime.onConnect")
			.map(([, [port]]) => port));

		for (const port of [...cachedPortMessages.keys()]) {
			if (!replayedPorts.has(port)) {
				takePortMessages(port);
			}
		}

		if (!loaded) {
				// there are no real handlers to replay to.  keeping every
				// placeholder, including onCommand's, means the next event
				// starts a fresh worker that can try the import again.
			return;
		}

		for (const [eventName, listener] of listeners) {
			if (DetachedEventNames.has(eventName)) {
				getEvent(eventName).removeListener(listener);
			}
		}

		const cutoff = Date.now() - MaxCachedEventAge;

		for (const event of events) {
			const [eventName, eventArgs, time] = event;

			const portMessages = eventName === "runtime.onConnect"
				? takePortMessages(eventArgs[0])
				: [];

			if (isExpired(event, cutoff)) {
				log("sw dropping stale event:", eventName, Date.now() - time, "ms old");
				continue;
			}

			if (eventName === "runtime.onConnect" && closedPorts.has(eventArgs[0])) {
				log("sw dropping closed port:", eventArgs[0].name, "opened", Date.now() - time, "ms ago");

				try {
					onClosedPort?.({
						name: eventArgs[0].name,
						openTime: time,
						closeTime: closedPorts.get(eventArgs[0]),
						messages: portMessages,
					});
				} catch (error) {
						// the rest of the events still have to be replayed
					console.error(error);
				}

				continue;
			}

			globalThis.DEBUG && console.log("◆ dispatching", eventName, eventArgs);
			LoggedEvents.has(eventName) && log("◆ sw dispatching:", eventName);

				// the handlers run inside dispatch(), so they can call
				// getEventTime() to find out when the event really happened,
				// rather than taking the time of the replay
			replayAtTime(time, () => {
				getEvent(eventName).dispatch(...eventArgs);

					// the port's onConnect handlers have added their listeners
					// now, so give them what the page has posted since it
					// connected, in order
				for (const message of portMessages) {
					eventArgs[0].onMessage.dispatch(message, eventArgs[0]);
				}
			});
		}
	}
}

const dispatchCachedEvents = cacheEvents([
	"alarms.onAlarm",
	"commands.onCommand",
	"runtime.onConnect",
	"runtime.onInstalled",
	"runtime.onMessage",
	"runtime.onStartup",
	"runtime.onUpdateAvailable",
	"tabs.onActivated",
	"tabs.onCreated",
	"tabs.onRemoved",
	"tabs.onReplaced",
	"windows.onCreated",
	"windows.onFocusChanged",
]);

	// background.js calls this once all of its listeners are registered, and
	// from then on every event reaches a real handler, so stop caching and
	// replay the backlog.  importScripts() returning isn't that point: the
	// bundle is wrapped in an async iife for the modules that use top-level
	// await (page-trackers.js, popup-window.js), so everything after the first await,
	// including every listener in background.js, registers asynchronously.
	// replaying when the import returned removed the onCommand placeholder
	// before the real listener existed, so the shortcut that woke the worker
	// went nowhere, and only the second press opened the popup.
	//
	// it's also not after startup's storage task: that task needs the storage
	// lock, which the popup can hold for many minutes when Chrome is
	// struggling, and every event that arrived in the meantime was both
	// handled live and then replayed a second time once it finished.
	//
	// handlers can have an onClosedPort(), which is called in place of the
	// onConnect listeners for a port that has already closed.
globalThis.backgroundLoaded = (handlers) => dispatchCachedEvents(true, handlers);

	// a storage write has to start the worker, since that's how a setting
	// changed on the options page reaches the toolbar badge when nothing else
	// is running.  commandHandlers.js adds the listener that applies the
	// change, but only after background.js's top-level awaits, and Chrome can
	// only be counted on to start a worker for an event that has a listener by
	// the end of the script's first run.  this one isn't cached for replay
	// like the events above, since commandHandlers.js reads the settings
	// fresh as it starts, which covers the change that woke the worker.
chrome.storage.onChanged.addListener(() => {});

try {
	importScripts("./background.js");
} catch (error) {
	console.error(error);
		// the console is gone once the worker stops, so keep a record.  the
		// stack says which module threw.
	log("background.js failed to load:", error?.stack || String(error));
	dispatchCachedEvents(false);
}
