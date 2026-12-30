	// this triggers warnings about having to add a listener for error on the
	// initial evaluation of the worker script, but it still seems to work
import "@/lib/error-handler";
	// keep this second, so that everything below waits on it.  it does
	// nothing unless a dev build asks for a slow start.
import "@/background/debug-start-delay";
import popupWindow from "@/background/popup-window";
import toolbarIcon from "@/background/toolbar-icon";
import recentTabs from "@/background/recent-tabs";
import storage from "@/background/quickey-storage";
import trackers from "@/background/page-trackers";
import { isPopupWindow } from "@/background/popup-utils";
import handleStartup from "@/background/startup";
import checkMenuPick from "@/background/check-menu-pick";
import { openPendingWelcomePage } from "@/background/welcome-page";
import watchForDoublePress, { checkClosedPort } from "@/background/double-press";
import getChromeShortcuts from "@/background/get-chrome-shortcuts";
import { CommandIDs } from "@/background/constants";
import log from "@/background/persistent-log";
import { startController } from "@/shared/controller";
import { ControllerChannel } from "@/shared/controller-api";
import menuState from "@/shared/menuState";
import { connect } from "@/lib/ipc";

if (globalThis.DEBUG) {
	globalThis.printTabs = recentTabs.print;
}

	// log every service worker startup, so we can see whether a Chrome
	// relaunch woke the worker at all, and whether onStartup fired after it
log("service worker loaded");

const RestartDelay = 60 * 1000;
	// how long the tab handlers stay quiet after a restart if nothing else
	// clears the flag.  generous, since a big profile can take over a minute to
	// restore, and the cost of being wrong is only that some of Chrome's own
	// restore churn lands in the recents.
const StartupWindow = 90 * 1000;
	// when to recount the tabs for the badge after a restart, in minutes from
	// onStartup.  the worker's own count ran against an unrestored browser, and
	// it'll likely be shut down long before the restore finishes, so an alarm is
	// the only thing that reliably wakes it to count again.  the restore has been
	// seen taking over a minute on a big profile, hence the spread.
const TabCountResyncDelays = [0.5, 1, 2, 5];
const TabCountResyncAlarmPrefix = "resyncTabCount-";

const tracker = trackers.background;


function delay(
	ms)
{
	return new Promise(resolve => setTimeout(resolve, ms));
}


	// the shortcut Chrome currently has for opening the menu, to tell a second
	// press of it from the other keys the menu page reports
function getMenuShortcut()
{
	return getChromeShortcuts()
		.then((shortcuts) => shortcuts.find(({ id }) => id == CommandIDs.OpenMenuCommand));
}


	// the messages that a shortcut sends to the popup, which are held if its page
	// isn't ready for them.  the rest are only news, like a tab being activated,
	// which a page that's still loading will find out for itself.
const HeldMessages = new Set(["modifySelected", "showWindow"]);
	// held messages older than this are dropped, like the age limit on commands,
	// so that the selection doesn't move long after the key was pressed
const MaxHeldMessageAge = 5000;
	// how long a new popup window's page has to connect its port.  after that,
	// assume something's wrong with it, and let the next press of the shortcut
	// close it.
const MaxPopupConnectTime = 10 * 1000;

	// the port the popup window's page connected, while it's open
let popupPort = null;
	// whether that page has loaded its tabs, and can act on a shortcut
let popupReady = false;
	// when the popup window was created, until its page connects
let popupCreateTime = 0;
let heldMessages = [];

function isPopupConnecting()
{
	return !popupPort && Date.now() - popupCreateTime < MaxPopupConnectTime;
}

function handlePopupReady()
{
	const cutoff = Date.now() - MaxHeldMessageAge;
		// a press that was made while the popup was showing mustn't bring it back
		// after the user has dismissed it.  check whether it's showing instead of
		// waiting for its hide event, which isn't sent when it hides in a tab.
	const messages = heldMessages.filter(({ time, wasVisible }) =>
		time > cutoff && (popupWindow.isVisible || !wasVisible));

	popupReady = true;
	heldMessages = [];

	if (messages.length) {
		log("popup ready, sending held messages:", messages.map(({ data }) => data.message));
		messages.forEach(({ data }) => popupPort.postMessage(data));
	}
}

popupWindow.on("create", () => popupCreateTime = Date.now());
popupWindow.on("close", () => {
		// a press that was meant for this popup mustn't go to the next one
	heldMessages = [];
	popupCreateTime = 0;
});

	// handleStartup() reads the reason synchronously to decide whether this
	// is a cold start, and waits on the promise for the rest of the details
let installReason = null;
let installedPromise = new Promise(resolve => {
	chrome.runtime.onInstalled.addListener(details => {
		installReason = details.reason;
		resolve(details);
	});
});


	// how the controller reaches the popup window or the toolbar menu, through
	// the ports their pages connect when they load
const popupLink = {
	isPopupConnected: () => Boolean(popupPort) || isPopupConnecting(),
	isPopupReady: () => popupReady,
	isMenuConnected: () => Boolean(menuState.port),

	async notify(
		message,
		payload = {})
	{
		const data = { message, ...payload };

		if (!menuState.port) {
			if (message == "stopNavigatingRecents") {
					// a held press would start the navigating again
				heldMessages = [];
			}

			if (!popupReady && HeldMessages.has(message) && popupLink.isPopupConnected()) {
				log("popup not ready, holding:", message);
				heldMessages.push({
					data,
					time: Date.now(),
					wasVisible: popupWindow.isVisible,
				});

				return true;
			}

			if (isPopupConnecting()) {
					// there's nothing to send the other messages to yet
				return false;
			}
		}

		try {
				// default to sending the message to the menu if it's open
			(menuState.port || popupPort).postMessage(data);

			if (chrome.runtime.lastError) {
DEBUG && console.log("==== popupLink.notify() after postMessage", chrome.runtime.lastError);
				return false;
			}

			return true;
		} catch (error) {
console.error("==== popupLink.notify()", error.message);
			return false;
		}
	}
};

const controller = startController({ popupLink });
const { state } = controller;
	// the popup calls the controller's api over this channel when it doesn't
	// hold control itself, which means this worker does, or is about to.  the
	// one exception is a call made in the moment after a worker dies and
	// before the popup takes over.  that call wakes a new worker, which
	// answers from its fresh state.  holding the answer until this worker
	// had control would leave the popup waiting until it closed.
connect(ControllerChannel).receive(controller.api);


	// Chrome fires this well before the session is restored.  Measured on a
	// profile with ~2200 tabs across ~108 windows: chrome.tabs.query() returned
	// 0 tabs in 0 windows at +1s, +5s, +15s, +30s and +60s after the event, and
	// tabs.onCreated never fired at all for the restored tabs.  So there's
	// nothing here to match the stored recents against, and nothing to wait on.
	// An earlier version retried on a 10s budget: every pass ran against an
	// empty browser, and the queries got slower as Chrome got busier (2ms ->
	// 3027ms) while holding the storage lock the popup needs.
	//
	// So don't try.  Record that a restart happened and let the rematch run on
	// demand -- getAll() rebuilds when lastStartupTime is ahead of
	// lastUpdateTime or the stored IDs are broadly stale, and navigate()
	// rematches in place once it walks into a run of dead IDs.  Both run when
	// the data is actually wanted, by which time the browser has restored.
chrome.runtime.onStartup.addListener(() => {
	log("onStartup fired");

		// the tab handlers skip recording while this is set, so Chrome's own
		// restore activity isn't logged as the user visiting 2000 tabs.  it's
		// cleared by the first sign of the user doing something (onConnect,
		// below) and by the timeout here, in case they browse without opening
		// QuicKey at all.  it's module state either way, so a worker restart
		// clears it too.
	state.startingUp = true;
	delay(StartupWindow).then(() => {
		if (state.startingUp) {
			log("onStartup: startup window elapsed");
			state.startingUp = false;
		}
	});

		// the badge count taken when the worker started is from before the
		// restore, so recount a few times as the restore progresses
	TabCountResyncDelays.forEach(delayInMinutes =>
		chrome.alarms.create(TabCountResyncAlarmPrefix + delayInMinutes,
			{ delayInMinutes }));

		// written before anything tries to match, so the fact of the restart
		// survives having nothing to match against.  updateFromFreshTabs() only
		// writes lastUpdateTime when it had a real tab list, so this stays ahead
		// of it until a rebuild actually happens.
	storage.set(() => ({ lastStartupTime: Date.now() }), "recordStartupTime")
		.catch(error => {
			log("onStartup: recording the startup time failed:", error.message);
			tracker.exception(error);
		});
});


chrome.alarms.onAlarm.addListener(({name}) => {
	if (name.startsWith(TabCountResyncAlarmPrefix)) {
			// the badge setting may not have been loaded yet if this alarm is
			// what woke the worker, but loading it does its own fresh count
		toolbarIcon.resyncTabCount()
			.catch(error => tracker.exception(error));
	}
});


	// an update from 1.x may have arrived when there was no window to open the
	// welcome page in
chrome.windows.onCreated.addListener(window => openPendingWelcomePage(window, tracker));


chrome.runtime.onConnect.addListener(port => {
	if (port.name !== "popup" && port.name !== "menu") {
		return;
	}
//console.log("---- background: onConnect", port?.name);

		// the window the menu opened over, so a failed pick can say whether it
		// was of a tab in another window.  kept as a promise, since a quick
		// pick can arrive before it resolves.
	const menuWindowID = port.name == "menu"
		? chrome.windows.getLastFocused()
			.then((window) => window?.id ?? null)
			.catch(() => null)
		: null;

DEBUG && console.log("== onConnect", port.name, state.startingUp);

	if (state.startingUp) {
			// the user opening the popup or menu is the clearest sign that
			// Chrome has finished restoring, whatever the tab list says
		log("onConnect:", port.name, "opened while startingUp");
	}

		// whether or not the restore has actually finished, the user is
		// interacting with us, so their tab activity is real and should be
		// recorded from here on
	state.startingUp = false;

	if (port.name == "popup") {
		popupPort = port;
		popupReady = false;
		popupCreateTime = 0;
	}

// TODO: this only needs to be done for the menu case
	port.onMessage.addListener(message => {
//console.log("---- background: onMessage", port.name, message);
			// the menu says when it's closing because the user picked an
			// item.  a pick of a tab comes as an object with its ID.
			// double-press.js listens for the same messages, to tell a pick
			// or esc from a second press of the shortcut.
		const name = message?.message ?? message;

		if (name == "popupReady" && port === popupPort) {
			handlePopupReady();
		}

		if (port.name == "menu" && name == "pickedItem" && typeof message?.tabID == "number") {
				// the menu can't see whether its pick worked, since its page
				// may be destroyed before the tab is activated.  start watching
				// now, before the switch, rather than when the menu has gone.
			checkMenuPick({ tabID: message.tabID, menuWindowID }, tracker)
				.catch(error => tracker.exception(error));
		}
	});

	port.onDisconnect.addListener(port => {
		state.activeTab = null;
//console.log("---- background: onDisconnect", port.name);

		if (port.name == "popup") {
			popupPort = null;
			popupReady = false;
			heldMessages = [];
// TODO: remove popupWindow.isOpen?
//			if (popupWindow.isOpen) {
				popupWindow.close("popup-port-disconnected");
//			}
		}
	});

		// a menu that's closed by a second press of its shortcut is a
		// double-press, so toggle the tabs.  the worker does that even when the
		// popup window's page has control: the menu connecting always wakes the
		// worker, and its timing of the port doesn't depend on a hidden page
		// that can be slow to hear about the close.
		// the menu's page reports the keys it sees, so a second press can be
		// timed from the key going down rather than from the port closing.
		// this is only for the menu.  a second press of the popup window's
		// shortcut moves the selection down, and doesn't close its page.
	if (port.name == "menu") {
		watchForDoublePress(
			port,
			(press) => {
				logDoublePress(press);
				controller.toggleRecentTabs();
			},
			getMenuShortcut
		);
	}
});


function logDoublePress(
	{ pressTime, lifetime })
{
	log("double-press of the menu shortcut:", pressTime !== undefined
		? `key down ${pressTime} ms after the page started`
		: `closed after ${lifetime} ms`);
}


	// the last menu that opened and closed while the worker was starting
let lastClosedMenu = null;

	// sw.js calls this for a port that opened and closed while the worker was
	// still starting, since it can't be replayed to the onConnect listener
	// above.  a double-press of the menu's shortcut that started a slow worker
	// did nothing without this.
function handleClosedPort(
	{ name, ...session })
{
	if (name != "menu") {
		return;
	}

	lastClosedMenu = session;
	checkClosedPort(
		session,
		async (press) => {
			logDoublePress(press);

				// the user may have opened the menu again when nothing happened,
				// so only the last one counts.  if it's still open, switching
				// tabs would close it, which could look like another
				// double-press and toggle straight back.  if it has closed too,
				// toggling for both would flash the previous tab and return to
				// this one, or undo a pick made in the second menu.  sw.js
				// replays everything in one go, so by the time this await is
				// done, lastClosedMenu really is the last one.
			if (await menuState.isOpen() || session !== lastClosedMenu) {
				log("double-press ignored, the menu was opened again after it");

				return;
			}

			controller.toggleRecentTabs(false, session.closeTime);
		},
		getMenuShortcut
	);
}


chrome.runtime.onUpdateAvailable.addListener(details => {
	function restartExtension()
	{
		if (!menuState.port && !popupWindow.isVisible) {
DEBUG && console.log("=== reloading");
			chrome.runtime.reload();
		} else {
			setTimeout(restartExtension, RestartDelay);
		}
	}

	try {
		tracker.event("extension", "update-available", details?.version);
	} catch (e) {
DEBUG && console.log(e);
	}

	restartExtension();
});


chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.TAB] })
	.then((initialViews) => {
			// check that the popup window is open, and not just the Options tab
		if (initialViews.some(isPopupWindow)) {
			const popupPort = chrome.runtime.connect({ name: "popup" });

				// generate a connect event with this new port.  if there's no popup
				// window for it connect to, it'll immediately close.
			chrome.runtime.onConnect.dispatch(popupPort);
		}
	});

	// onInstalled and onStartup set these when sw.js replays them at the end
	// of this module, which is before handleStartup() reaches the point where
	// it checks, since that waits on storage first
handleStartup({
	storage,
	toolbarIcon,
	tracker,
	installedPromise,
	getInstallReason: () => installReason,
	isBrowserStartup: () => state.startingUp
});

	// every listener is registered now, so tell sw.js to stop caching events
	// and replay the ones that arrived while the top-level awaits in the
	// modules above were pending
globalThis.backgroundLoaded?.({ onClosedPort: handleClosedPort });
