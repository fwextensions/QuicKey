{
	const params = new URLSearchParams(location.search);
	const reloadedParam = "reloaded";

	if (typeof chrome.runtime?.connect !== "function") {
		if (!params.has(reloadedParam)) {
				// the chrome.runtime API isn't available for some reason, so we
		  		// want to reload to fix it, but only if we haven't already
				// reloaded once, so we don't get in a loop
			const reloadURL = new URL(location.href);

			reloadURL.searchParams.set(reloadedParam, "true");
			history.replaceState(null, null, reloadURL);
			location.href = reloadURL.href;
		}
	} else if (params.has(reloadedParam)) {
// TODO: figure out where to warn about this
//		chrome.extension.getBackgroundPage().warn("BAD API: Popup reloaded");
	}
}

	// connect to the default port so the background page will get the
	// onDisconnect event when the popup is closed.  do it first thing, in case
	// the user quickly hits the shortcut again.  pass in a name based on
	// whether we're in a popup window so the background knows where it's from.
const gIsMenu = !location.search.includes("props");
const gPort = chrome.runtime.connect({ name: gIsMenu ? "menu" : "popup" });

if (gIsMenu) {
		// hold this lock for as long as the menu is open, so the background
		// can reliably tell whether it's open.  the browser releases the lock
		// as soon as this page goes away, unlike getContexts(), which can
		// return a stale POPUP context after the menu closes.  the name must
		// match MenuOpenLockName in background/popup-utils.js.
	navigator.locks.request("__menu-open__", () => new Promise(() => {}));
}
const gInitTime = performance.now();

if (gIsMenu) {
		// a second press of the menu's shortcut closes the menu, and the
		// background toggles to the previous tab if it came soon enough after
		// the first.  Chrome doesn't tell the extension about either press,
		// but this page sees the second one's keydown if it comes after the
		// menu has painted.  so tell the background about each key that goes
		// down with a modifier, which a shortcut always has.
		// background/double-press.js checks it against the menu's shortcut.
		// it's done here rather than in main.js so that a key pressed before
		// the rest of the page has loaded is still reported.
	window.addEventListener("keydown", ({ type, key, code, repeat, altKey, ctrlKey, shiftKey, metaKey, timeStamp }) => {
		if (!repeat && (altKey || ctrlKey || metaKey)) {
			try {
				gPort.postMessage({
					message: "menuKey",
					type,
					key,
					code,
					repeat,
					altKey,
					ctrlKey,
					shiftKey,
					metaKey,
						// when the key was pressed, in ms since the page
						// started, however late this handler got to run
					time: Math.round(timeStamp)
				});
			} catch (error) {}
		}
	}, true);
}


let gKeyCache = [];
let gShortcutCache = [];
let gClose = false;
let gOnKeyDown;

	// check lastError to suppress errors showing up in the extensions page
chrome.runtime.lastError && console.log("Chrome error:", chrome.runtime.lastError);

{
	const AllowedPattern = /[-'!"#$%&()\*+,\.\/:;<=>?@\[\\\]\^_`{|}~ \w]/;

	gOnKeyDown = function(
		event)
	{
		var char = String.fromCharCode(event.which);

		if (!event.shiftKey) {
			char = char.toLocaleLowerCase();
		}

		switch (event.which) {
			case 27:	// esc
				gClose = true;
				break;

			case 8:		// backspace
				gKeyCache.pop();
				break;

			default:
					// we don't know yet which modifier keys were used to open
					// the popup, but if they're still pressed, they're almost
					// certainly the ones set in Chrome, so assume any
					// modifier+key events are for navigating the MRU list
				if (event.altKey || event.ctrlKey || event.metaKey) {
					gShortcutCache.push(char);
				} else if (AllowedPattern.test(char)) {
					gKeyCache.push(char);
				}
				break;
		}
	};

		// listen to key events that happen before the React code fully loads
		// and instantiates the components. the gKeyCache global will be passed
		// to the TabSelector as the default query when it loads.
	document.addEventListener("keydown", gOnKeyDown);
}
