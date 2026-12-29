	// whether the menu on the toolbar icon is open.  this is the only module
	// that tracks that, in whichever context imports it.

	// the menu holds this web lock for as long as it's open.  it's acquired
	// in public/js/popup/init.js, which must use the same literal name.  we use a lock
	// instead of getContexts() because getContexts() can keep returning a
	// stale POPUP context after the menu has closed, whereas the browser
	// releases a lock the instant its page dies, even if the page is frozen.
const MenuOpenLockName = "__menu-open__";

	// whether the menu is open, tracked through its port connecting and
	// disconnecting.  chrome broadcasts runtime.onConnect to every extension
	// context, so this is correct in whichever context handles commands.  null
	// means this context hasn't seen a menu port event yet (it may have started
	// while the menu was already open), so the tracked state can't be trusted
	// and we ask the browser instead.
let trackedOpen = null;
	// the port of the menu that was opened last, until it disconnects
let menuPort = null;
let watchingLock = false;
let handlers = {};


	// the menu on the toolbar icon is the only context that holds the lock,
	// so a held lock with that name means the menu is currently open.  this
	// is true regardless of whether the background or the popup window
	// currently has control, unlike tracking the menu's port connections.
async function isLockHeld()
{
	const { held } = await navigator.locks.query();

	return held.some(({ name }) => name === MenuOpenLockName);
}


	// call onClose the next time the menu's lock is released.  a queued request
	// on the lock is granted as soon as the menu page releases it by going away.
function watchForLockRelease()
{
	if (watchingLock) {
		return;
	}

	watchingLock = true;
	navigator.locks.request(MenuOpenLockName, () => {})
		.then(() => {
			trackedOpen = false;
			handlers.onClose?.("menu lock released");
		})
		.catch(() => {})
		.finally(() => watchingLock = false);
}


	// if this context started while the menu was already open (like the worker
	// being woken by the menu's port connect), call onOpen now, and onClose
	// when the menu's lock is released.  we can't rely on the menu's port
	// disconnect here, since its port was connected to the previous worker, so
	// this context will never see it.  if the check fails, neither is called.
function checkAlreadyOpen()
{
	isLockHeld()
		.then((open) => {
			if (open && trackedOpen !== false) {
				handlers.onOpen?.("menu already open");
				watchForLockRelease();
			}
		})
		.catch(() => {});
}


	// resolves to whether the menu is open right now
async function isOpen()
{
	if (trackedOpen === false) {
			// we saw the menu's port disconnect, so we know it's closed without
			// asking the browser.  never falling through to the browser's state
			// here means anything stale in it after the menu closes can't
			// silently eat every subsequent command.
		return false;
	}

		// the tracked state is unknown or the menu looks open, so confirm
		// against live browser state.  if the call fails, fall back to the
		// tracked state rather than letting the rejection drop the command.
	return isLockHeld().catch(() => trackedOpen === true);
}


chrome.runtime.onConnect.addListener((port) => {
	if (port.name !== "menu") {
		return;
	}

	menuPort = port;
	trackedOpen = true;
	handlers.onOpen?.("menu connected");

	port.onDisconnect.addListener(() => {
			// if the menu was closed and quickly opened again, the new one's
			// port can connect before we hear that the old one's is gone.  the
			// menu is still open then, and the new port will say when it isn't.
		if (port === menuPort) {
			menuPort = null;
			trackedOpen = false;
			handlers.onClose?.("menu disconnected");
		}

		handlers.onDisconnect?.();
	});
});


export default {
		// set the functions to call when the menu opens and closes, replacing
		// any that were set before:
		//   onOpen(reason) - the menu has opened, or was already open
		//   onClose(reason) - no menu is open anymore
		//   onDisconnect() - a menu's page has gone, even if another menu has
		//     opened since.  called after onClose().
	watch(
		newHandlers)
	{
		handlers = newHandlers;
	},

	checkAlreadyOpen,
	isOpen,

		// the port to the open menu, or null if this context isn't connected to
		// one, which can be the case while the menu is open.  see
		// checkAlreadyOpen().
	get port()
	{
		return menuPort;
	},

		// what the port events say about whether the menu is open, or null if
		// there haven't been any.  this is for logging.  use isOpen() to decide.
	get trackedOpen()
	{
		return trackedOpen;
	},
};
