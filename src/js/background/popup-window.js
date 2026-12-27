import storage from "@/background/quickey-storage";
import {HidePopupBehavior, IsFirefox, PopupInnerHeight, PopupInnerWidth, PopupURL} from "@/background/constants";
import {calcBounds} from "@/background/popup-utils";
import {popupEmitter} from "@/background/popup-emitter";
import {connect} from "@/lib/ipc";
import log, { flushLog } from "@/background/persistent-log";


const {Behind, Tab, Minimize} = HidePopupBehavior;


	// only the background context should host the ipc channel for popup
	// window calls.  the popup and menu pages also load this module (via
	// popup/app.jsx), but calls only go from a page to the worker.
const isBackgroundContext = typeof document === "undefined";
let popupAdjustmentWidth = 0;
let popupAdjustmentHeight = 0;
let currentWidth = PopupInnerWidth;
let currentHeight = PopupInnerHeight;
let isVisible = false;
let hideBehavior = Behind;
let { windowID, tabID, isHiddenInTab } = await getExistingPopupID();
let lastActiveTab;
let sizeSeeded = null;
	// the size the popup page had last asked for when it took control
let handoffSize = null;
	// resolves once the window ID has been looked up again after taking control
let handoffDone = Promise.resolve();


	// the popup's frame -- the difference between the window's outer size and
	// its tab's inner size -- is a few tens of pixels: 0 wide on macOS, about 16
	// on Windows, and a title bar's height.  a measurement outside these ranges
	// isn't the frame.  it's a window manager forcing the window to a different
	// size (a tiling WM on Linux), or a maximized window, and recording it as
	// the adjustment would size every later popup wrong.
const MaxFrameWidth = 100;
const MaxFrameHeight = 150;


function isPlausibleFrame(
	width,
	height)
{
	return Number.isFinite(width) && Number.isFinite(height)
		&& width >= 0 && width <= MaxFrameWidth
		&& height >= 0 && height <= MaxFrameHeight;
}


	// read the stored size adjustments the first time something needs the
	// popup's size, rather than in a top-level await.  this module is
	// imported by background.js, so a top-level read held up every listener
	// registration and the replay of cached events until it finished, and it
	// needs the storage lock, which another context can hold for seconds.  a
	// cold-start alt-W was dropped as stale that way, after this read waited
	// 4.3 s for the lock.  the popup page imports this module too, so its
	// startup paid the same cost.  every function that reads or sets
	// currentWidth/currentHeight awaits this first, so a late seed can't
	// overwrite a newer size from resize() or create().
	//
	// the read doesn't take the lock.  a cold-start alt-shift-A spent 300-400 ms
	// waiting for it behind tasks too short to log, just to read two numbers.
	// if another context is changing them at the same moment, the worst case
	// is a popup that's a few pixels off, which create() measures and fixes.
function seedSize()
{
	sizeSeeded ??= storage.peek((data = {}) => {
		({ popupAdjustmentWidth = 0, popupAdjustmentHeight = 0 } = data);

			// 2.5.0's create() could drift these far out of range and save them,
			// and then every popup after a restart was sized off the screen or
			// below zero, so it failed to open until the profile was reset.
			// ignore a stored value that can't be a frame, and the next
			// successful create() measures and saves a real one.
		if (!isPlausibleFrame(popupAdjustmentWidth, popupAdjustmentHeight)) {
			log("popup size: ignoring stored adjustment",
				`${popupAdjustmentWidth}x${popupAdjustmentHeight}`);
			popupAdjustmentWidth = 0;
			popupAdjustmentHeight = 0;
		}

		currentWidth = PopupInnerWidth + popupAdjustmentWidth;
		currentHeight = PopupInnerHeight + popupAdjustmentHeight;

			// the popup page took control while this was being read, and its
			// size is newer than the stored one
		handoffSize && setCurrentSize(handoffSize);

			// TEMPORARY INSTRUMENTATION -- the adjustments outlive the worker, so
			// log what we start from.  a bad one persists across restarts and would
			// otherwise look like the popup being wrong for no reason.
		(popupAdjustmentWidth || popupAdjustmentHeight) &&
			log("popup size seeded from storage:", `${currentWidth}x${currentHeight}`,
				"adjustment:", `${popupAdjustmentWidth}x${popupAdjustmentHeight}`);
	})
			// let the next call retry, instead of every later create() or
			// show() rejecting on the same failed read
		.catch((error) => {
			sizeSeeded = null;

			throw error;
		});

	return sizeSeeded;
}


function setCurrentSize({
	width,
	height})
{
		// round these, since the popup page derives them from outerWidth and
		// outerHeight, which aren't integers on fractional display scaling, and
		// chrome.windows rejects a fraction
	currentWidth = Math.round(width);
	currentHeight = Math.round(height);
}


	// wait for everything that has to be known before touching the window: its
	// size, and its IDs, if this context just took control
function whenReady()
{
	return Promise.all([seedSize(), handoffDone]);
}


	// called in the popup page when it takes control from a worker that died.
	// until then, the worker's copy of this module's state was the one in use,
	// and this page's copy has whatever was true when it loaded: not visible,
	// the default size, and a window the popup may have since moved out of.  so
	// start from what the page knows about itself.  the visibility is set
	// synchronously, since a command can check it right away.  the window has
	// to be looked up, so the functions that use its ID wait for that.
	//
	// the worker doesn't need this.  it only takes over from the popup page
	// when that page is gone, and background.js calls close() when its port
	// disconnects, which resets everything.
function takeOver({
	visible,
	size})
{
	isVisible = visible;

	if (size) {
		handoffSize = size;
		setCurrentSize(size);
	}

	handoffDone = getExistingPopupID()
		.then((popup) => {
			({ windowID, tabID, isHiddenInTab } = popup);
			log("popup window: took over with", "windowID:", windowID,
				"tabID:", tabID, "isVisible:", isVisible,
				"isHiddenInTab:", isHiddenInTab,
				"size:", `${currentWidth}x${currentHeight}`);
		})
			// keep the IDs from when the page loaded.  if they're wrong,
			// retryAfterResync() will look them up again.
		.catch((error) => { log("popup window: lookup failed:", error.message); });

	return handoffDone;
}


async function getWindow(
	tabOrWindow)
{
	let result = tabOrWindow;

	if (tabOrWindow?.windowId) {
		try {
				// windows.get() throws if the ID doesn't exist
			result = await chrome.windows.get(tabOrWindow.windowId);
		} catch (e) {}
	}

	return result;
}


async function getLastWindow()
{
	const windows = await chrome.windows.getAll({
		windowTypes: ["normal"],
		populate: true
	});

		// return the last unfocused window, or just the last one, if
		// there's only one open and it's focused
	return windows.filter(({focused, incognito}) => !focused && !incognito).pop()
		|| windows.pop();
}


async function getExistingPopupID()
{
	const contexts = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.TAB] });
	const [popup] = contexts.filter(({ documentUrl }) => documentUrl.includes("popup.html"));
	let tabID = 0;
	let windowID = 0;
	let isHiddenInTab = false;

	if (popup) {
			// to check the type of the window containing the popup tab, we have
			// to get the actual window, since the window type is not returned
			// in the response from getContexts()
		const popupWindow = await getWindow(popup);

		tabID = popup.tabId;
		windowID = popup.windowId;

		if (popupWindow.type !== "popup") {
				// this means the popup was hidden in a tab, rather than hiding
				// behind the focused window in its own popup window.  so when
				// show() is called, it'll need to create a new popup window in
				// which to display the popup tab.
			isHiddenInTab = true;
			windowID = 0;
		}
	}

	return { tabID, windowID, isHiddenInTab };
}


async function createPopup(
	options)
{
	const defaultOptions = {
		type: "popup",
		focused: true
	};

	const createData = {
		...defaultOptions,
		...options,
	};

		// chrome.windows.create() rejects a non-integer bound, which takes the
		// popup out entirely -- seen 2026-09-04 as "Error at property 'left':
		// Invalid type: expected integer, found number".  calcBounds() rounds
		// everything it returns, and Math.round() can only produce a non-integer
		// from NaN, so a bad value here means some input to the position math was
		// undefined rather than that something forgot to round.  the likeliest
		// source is a screen with missing bounds, which getScreenFromWindow()
		// can hand back before chrome.system.display has populated.
		//
		// log what arrived and drop it, rather than throwing: an unpositioned
		// window in Chrome's default spot still gives the user a working popup.
	const badBounds = ["left", "top", "width", "height"]
		.filter(key => key in createData && !Number.isInteger(createData[key]));

	if (badBounds.length) {
		log("popup create: dropping non-integer bounds:",
			badBounds.map(key => [key, createData[key]]));
		badBounds.forEach(key => delete createData[key]);
	}

	const window = await chrome.windows.create(createData);

	windowID = window.id;
	tabID = window.tabs[0].id;
	popupEmitter.emit("create", { window });

	return window;
}


	// measure the frame of a newly created popup window, and resize it so its
	// tab gets the default inner size.  the frame is stored as the size
	// adjustment that seeds currentWidth/currentHeight for later popups.
	//
	// the frame is the requested outer size minus the measured inner size,
	// measured fresh each time.  this used to add the miss against the default
	// inner size to the stored adjustment, which is only right when the window
	// was requested at the default size plus that adjustment.  resize() changes
	// currentWidth/currentHeight to whatever the popup page asks for, so after
	// a popup was shrunk to fit a short list, every create() moved the stored
	// adjustment by the difference.  in 2.5.0 it drifted far enough to size
	// popups off the screen or below zero, so they failed to open at all.
async function fitToFrame(
	window,
	bounds)
{
	const [popupTab] = window.tabs ?? [];
	const frameWidth = bounds.width - popupTab?.width;
	const frameHeight = bounds.height - popupTab?.height;

		// TEMPORARY INSTRUMENTATION -- see logSize() in popup/app.jsx
	log("popup create: measured", `${popupTab?.width}x${popupTab?.height}`,
		"bounds", `${bounds.width}x${bounds.height}`,
		"frame", `${frameWidth}x${frameHeight}`,
		"stored adjustment", `${popupAdjustmentWidth}x${popupAdjustmentHeight}`);

	if (!isPlausibleFrame(frameWidth, frameHeight)) {
			// something other than the frame decided this window's size, so
			// leave it and the stored adjustment alone
		log("popup create: not using the measured frame");

		return;
	}

	const width = PopupInnerWidth + frameWidth;
	const height = PopupInnerHeight + frameHeight;
	const widthDelta = width - bounds.width;
	const heightDelta = height - bounds.height;

	if (widthDelta || heightDelta) {
		try {
			await chrome.windows.update(window.id, {
					// shift the position by half the change, to keep the
					// window centered in the target area
				left: bounds.left - Math.floor(widthDelta / 2),
				top: bounds.top - Math.floor(heightDelta / 2),
				width,
				height
			});
		} catch (error) {
				// the window is open at the size it was created with, which is
				// still usable, so don't fail the create.  don't record the
				// frame either, since the size it implies didn't take.
			log("popup create: resize to fit the frame failed:", error.message,
				"size", `${width}x${height}`);

			return;
		}

		currentWidth = width;
		currentHeight = height;
	}

	if (frameWidth !== popupAdjustmentWidth || frameHeight !== popupAdjustmentHeight) {
		popupAdjustmentWidth = frameWidth;
		popupAdjustmentHeight = frameHeight;
		await storage.set(() => ({ popupAdjustmentWidth, popupAdjustmentHeight }), "savePopupAdjustment");
	}
}


async function create(
	activeTab,
	props = {},
	alignment)
{
	await whenReady();

		// close any existing window, in case one was still open
	await close("create");

	const propsJSON = JSON.stringify(props);
		// get the full URL with the extension ID in it so that we can
		// delete it from the history below, which requires an exact match
	const url = `${PopupURL}?${new URLSearchParams({ props: propsJSON })}`;
		// we won't have an activeTab if the user is opening the popup with
		// a devtools window in the foreground
	const targetWindow = await getWindow(activeTab);
		// when navigating recents, the alignment is "right-center-screen", so
		// the popup goes at the side of the screen the browser window is on.
		// passing no window here used to put it on the first screen Chrome
		// listed, which may not be the one in use.
	const bounds = calcBounds(
		targetWindow,
		{
			alignment,
			width: currentWidth,
			height: currentHeight,
		}
	);
	let window;

	if (hideBehavior !== Tab) {
		window = await createPopup({ url, ...bounds });
	} else {
			// first create a tab in the last unfocused window
		const lastWindow = await getLastWindow();
		const tab = await chrome.tabs.create({
			url,
			active: false,
			windowId: lastWindow.id,
			index: lastWindow.tabs.length + 1
		});

			// the new tab starts out in a hidden state, by definition
		isHiddenInTab = true;
		tabID = tab.id;

			// calling show() will create a new popup window and move the
			// QuicKey tab to it
		window = await show(activeTab);

		if (!window) {
				// show() swallows its errors and returns nothing, and has
				// already logged why.  say what failed, instead of a TypeError
				// from reading the tabs of undefined below.
			throw new Error("popup create: couldn't move the popup tab into a window");
		}
	}

	currentWidth = bounds.width;
	currentHeight = bounds.height;
	await fitToFrame(window, bounds);

	lastActiveTab = activeTab;
	isVisible = true;

		// after opening the popup, we want to remove its entry from the
		// history, since it's not a real webpage.  doing this in a timeout
		// is kludgy, but the history doesn't seem to have been updated by
		// this point, so wait a second and then delete it.
	setTimeout(() => chrome.history.deleteUrl({ url }), 1000);

	return window;
}


	// re-derive windowID/tabID/isHiddenInTab from what the browser currently
	// reports.  this module is loaded by both the worker and the popup page,
	// and each context gets its own copy of that state.  takeOver() brings the
	// popup page's copy up to date when it takes control, but the window can
	// still change without us, like when the user drags the popup's tab.
async function refreshPopupID()
{
		// we only get here because showing failed, so the popup certainly isn't
		// visible.  that matters because showInWindow() checks isVisible before
		// isHiddenInTab, so a stale true would send us back to the windows
		// .update() branch even after we've learned the tab is stashed in a
		// normal window and has no popup window ID to update.
	isVisible = false;
	({ windowID, tabID, isHiddenInTab } = await getExistingPopupID());
}


	// run a chrome.windows call that depends on this context's cached windowID,
	// and if it throws -- most likely "No window with id", because some other
	// context has since replaced the popup window -- re-derive the IDs from live
	// browser state and try once more, rather than staying wedged until this
	// context's page happens to reload.  see the note on getExistingPopupID().
	//
	// fn has to read windowID/tabID when it's called, not close over them, so
	// the retry picks up the resynced values.
	//
	// keepVisible is for resize(), which can legitimately run while the popup is
	// showing.  every other caller has already given up on the window being
	// visible, which is what refreshPopupID() assumes.
async function retryAfterResync(
	name,
	fn,
	{ keepVisible, details } = {})
{
	try {
		return await fn();
	} catch (e) {
		log(`popup ${name} failed, resyncing:`, e.message,
			"windowID:", windowID, "tabID:", tabID,
			"isVisible:", isVisible, "isHiddenInTab:", isHiddenInTab,
			"hideBehavior:", hideBehavior,
			...(details ? [details] : []));

		const wasVisible = isVisible;

		await refreshPopupID();

		if (keepVisible) {
			isVisible = wasVisible;
		}

		try {
			const result = await fn();

			log(`popup ${name} resynced to windowID:`, windowID);

			return result;
		} catch (retryError) {
			log(`popup ${name} FAILED after resync:`, retryError.message,
				"windowID:", windowID, "tabID:", tabID,
				"isHiddenInTab:", isHiddenInTab);

				// let the caller decide what a second failure means.  hide()
				// falls back to close(); the others give up quietly.
			throw retryError;
		}
	}
}


	// the body of show()'s attempt, factored out so it can be retried after a
	// resync without duplicating the branch logic
async function showInWindow(
	bounds)
{
		// if we're already visible and show() is being called again, that
		// means the user is navigating recent tabs while keeping the popup
		// open, so focus the existing window even if it's in tab mode
	if (isVisible || !isHiddenInTab) {
			// to get a minimized window to change position, we seem to have
			// to make an additional update() call with the position, but
			// only if the window is currently not visible.  otherwise, it
			// won't move back to the focused window after it's shown while
			// navigating recents.
		if (hideBehavior == "minimize" && !isVisible) {
			await chrome.windows.update(windowID, { focused: true, left: bounds.left, top: bounds.top });
		}

			// we seem to have to pass width and height here, even if they
			// haven't changed, to keep the window from shifting size
		return chrome.windows.update(windowID, { focused: true, ...bounds });
	}

		// create a popup window with the tab that's hiding in another
		// window, instead of passing in a URL.  that will move the
		// existing tab into the new popup.
	return createPopup({ tabId: tabID, ...bounds });
}


async function show(
	activeTab,
	alignment)
{
	await whenReady();

	const targetWindow = await getWindow(activeTab);
	const bounds = calcBounds(
		targetWindow,
		{
			alignment,
			width: currentWidth,
			height: currentHeight,
		}
	);
	let window;

	try {
		window = await retryAfterResync("show", () => showInWindow(bounds),
			{ details: { bounds } });
	} catch (e) {
			// both attempts failed and retryAfterResync() has already logged
			// why.  fall through and emit "show" anyway, as before.
	}

	lastActiveTab = activeTab;
	isVisible = true;
	isHiddenInTab = false;

	popupEmitter.emit("show", { window });

	return window;
}


async function hideInTab()
{
	const lastWindow = await getLastWindow();

	if (lastWindow) {
		try {
			await chrome.tabs.move(tabID, {
				windowId: lastWindow.id,
				index: -1
			});
			isHiddenInTab = true;
		} catch (e) {
			// ignore this error, as it's most likely due to the user
			// switching to the hidden tab and then away, causing it to
			// lose focus, which then calls hide(), but the popup window
			// in which the tab was previously shown is already closed
		}
	} else {
			// there's no window in which to stash the tab, so just
			// close it
		await close("hide-in-tab-no-window");
		isHiddenInTab = false;
	}
}


async function hide(
	unfocus,
	targetTabOrWindow)
{
	isVisible = false;

	await whenReady();

	if (hideBehavior == Tab
		|| (hideBehavior == Behind && (!targetTabOrWindow || targetTabOrWindow.id === tabID))) {
			// if we didn't get a target to hide behind, probably because
			// a devtools window got focused, then temporarily fall back to
			// hiding in a tab, so that the popup is no longer visible.  the
			// target may also be the popup itself, usually when a window from a
			// different profile is focused, which means we can't get the bounds
			// of that window, so we have to hide in a tab.
		await hideInTab();
	} else {
		const options = {};
		let targetWindow = await getWindow(targetTabOrWindow);

		if (hideBehavior == Behind) {
				// hide the popup behind the focused window.  we have to pass in
				// the adjustment deltas so calcPosition() calculates the position
				// based on the correct size, which may shift slightly on screens
				// with different DPIs.
			const bounds = calcBounds(
				targetWindow,
				{
					width: currentWidth,
					height: currentHeight,
				}
			);

			Object.assign(options, bounds);

				// we only want to explicitly unfocus the popup if we're hiding
				// it behind the target window.  if it's being minimized,
				// unfocusing it as well can cause window stacking weirdness.
			if (unfocus) {
				options.focused = false;
			}
		} else if (hideBehavior == Minimize) {
			options.state = "minimized";
		}


		try {
			const {state} = await retryAfterResync("hide",
				() => chrome.windows.update(windowID, options),
				{ details: { options } });

			if (hideBehavior == Minimize && state !== "minimized") {
					// for some irritating reason, minimizing the popup after it
					// was blurred because another window was focused doesn't
					// work reliably.  and just trying it again immediately also
					// doesn't work.  waiting even 100ms wasn't reliable, so wait
					// a whole quarter second to minimize it again.  ffs
				setTimeout(() => chrome.windows.update(windowID, options), 250);
			}

				// get the target window's current state after updating the popup
			targetWindow = await getWindow(targetTabOrWindow);

				// there may be no target: the popup page only knows the active
				// tab if it handled the command that opened the popup, so esc
				// right after it takes control from the worker passes null.
				// minimizing doesn't need one, and focus moves on by itself.
			if (unfocus && targetWindow && !targetWindow.focused) {
					// we just unfocused the popup, but the targetWindow
					// didn't become focused, probably because we're on
					// macOS, so force it into focus
				await chrome.windows.update(targetWindow.id, { focused: true });
			}

			popupEmitter.emit("hide", { hideBehavior });
		} catch (e) {
			log("popup hide failed, closing it:", e.message, "options:", options,
				"target:", targetWindow && ["id", "windowId", "left", "top", "width", "height"]
					.map(key => [key, targetWindow[key]]));

				// we couldn't move the window for some reason, so close it
			await close("hide-failed");
		}
	}
}


async function blur()
{
	isVisible = false;
	await handoffDone;
!windowID && console.error("----- blur called without a window ID");

	try {
		await retryAfterResync("blur",
			() => chrome.windows.update(windowID, { focused: false }));
	} catch (e) {}

	popupEmitter.emit("blur", { windowID });
}


async function resize(
	width,
	height)
{
		// the popup page measures these from its own window, which can report
		// nonsense mid-transition.  storing it would size every later popup off
		// it, and calcBounds() would only paper over it, so ignore the call.
	if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) {
		log("popup resize: ignoring", `${width}x${height}`);

		return;
	}

		// seed first, so the stored size can't land after this and replace it
	await whenReady();

		// resize() is the one path to chrome.windows that doesn't go through
		// calcBounds(), so it depends on this rounding the size
	setCurrentSize({ width, height });

		// TEMPORARY INSTRUMENTATION -- every size the popup page asks for lands
		// here, so this is the single choke point for seeing a bad target
		// arrive, whichever call site sent it
	log("popup resize:", `${currentWidth}x${currentHeight}`);

	const size = {
		width: currentWidth,
		height: currentHeight
	};

	try {
			// keepVisible, since resize() is normally called on a popup that's
			// showing, and refreshPopupID() would otherwise clear isVisible and
			// send the next show() down the wrong branch
		await retryAfterResync("resize",
			() => chrome.windows.update(windowID, size),
			{ keepVisible: true, details: size });
	} catch (e) {}
}


	// close() deliberately doesn't use retryAfterResync().  it doesn't act on
	// the cached windowID at all -- it queries for the popup tabs by URL and
	// removes those -- so a stale ID can't wedge it.  windowID is only read to
	// decide whether to emit "close".
	//
	// reason is logged so a background-initiated close can be told apart from
	// the user clicking the close box, which never comes through here.
async function close(
	reason = "unknown")
{
		// don't let a lookup that's still running put the IDs back
	await handoffDone;

		// look for any open popup tabs.  there should only ever be one, but
		// at least one time, two got opened, so get them all to be safe.
	const openTabs = await chrome.tabs.query({ url: `${PopupURL}*` });
	const originalWindowID = windowID;

	if (openTabs.length) {
			// TEMPORARY INSTRUMENTATION -- when the popup page holds control,
			// this runs in the page itself, and removing the tabs below kills
			// it.  log() buffers its entries for a second before writing them,
			// so without flushing and waiting, this line and anything logged
			// just before it, like hide()'s "closing it", die with the page.
			// cap the wait in case storage is stalled.
		log("popup close:", reason,
			"tabs:", openTabs.map(({ id }) => id),
			"windowID:", windowID, "isVisible:", isVisible);
		await Promise.race([
			flushLog(),
			new Promise(resolve => setTimeout(resolve, 1000))
		]);
	}

		// set the IDs to 0 before calling remove(), so that if someone
		// calls isOpen() before the tab is fully closed, isOpen will
		// return false
	windowID = 0;
	tabID = 0;
	isVisible = false;

	try {
		await chrome.tabs.remove(openTabs.map(({id}) => id));
	} catch (e) {}

	if (originalWindowID) {
			// close() may be called even when there's no open popup, so only
			// dispatch the event if the window was actually open
		popupEmitter.emit("close", { windowID: originalWindowID });
	}
}


	// listen for calls to these functions from the popup.html page
if (isBackgroundContext) {
	const { receive } = connect("popup-window");

	receive({
		show,
		hide,
		blur,
		resize,
	});

		// these are all module-local, so there's no way to see from the service
		// worker console which branch show() will take.  dump them with:
		// popupState()
	if (globalThis.DEBUG) {
		globalThis.popupState = () => ({
			windowID,
			tabID,
			isVisible,
			isHiddenInTab,
			hideBehavior,
			currentWidth,
			currentHeight,
			lastActiveTab,
		});
	}
}


export default {
	seedSize,
	takeOver,
	create,
	show,
	hide,
	blur,
	resize,
	close,

	on(type, callback) {
		popupEmitter.on(type, callback);
	},

	removeListener(type, callback) {
		popupEmitter.removeListener(type, callback);
	},

	async isOpen() {
			// a tabID of 0 means getExistingPopupID() found no popup when this
			// module loaded and we haven't created one since, so getContexts()
			// can't match anything.  skip the call, which took up to 200 ms on
			// a cold start.
		if (!tabID) {
			return false;
		}

		const [popupWindowTab] = await chrome.runtime.getContexts({ tabIds: [tabID] });

		return !!popupWindowTab;
	},

	get hideBehavior() {
		return hideBehavior;
	},
	set hideBehavior(value) {
		if (hideBehavior !== value) {
			hideBehavior = value;

				// do this after updating hideBehavior, since we're not
				// awaiting the call
			close("hide-behavior-changed");
		}
	},

		// set the behavior read from storage, without the setter's close().
		// each context starts with the default, so loading the stored value
		// when one takes control isn't a change the user made.  going through
		// the setter there closed the popup whenever the worker went idle and
		// the popup took over with minimize or tab set, even while visible.
	loadHideBehavior(value) {
		hideBehavior = value;
	},

	get id() {
		return windowID;
	},

	get tabID() {
		return tabID;
	},

	get isVisible() {
		return isVisible;
	},

	get activeTab() {
		return lastActiveTab;
	}
};
