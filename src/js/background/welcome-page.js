import { enqueue } from "@/shared/enqueue";

	// opens the options page with the v2 welcome message after an update from
	// 1.x.  the update can arrive when there's no window to put the tab in, such
	// as when Edge is running in the background or only has its desktop sidebar
	// open, and tabs.create() then rejects.  that was about a quarter of the
	// updates from 1.7.4 on Edge.  since lastUsedVersion has already been saved by
	// then, the next startup doesn't look like an update from 1.x, so remember
	// that the page is still owed and open it in the next normal window.

	// this is stored under its own key, like clientID, rather than in the `data`
	// that quickey-storage manages.  adding a field there means a new storage
	// version, which would show everyone the badge for new options.
const PendingKey = "welcomePagePending";
const WelcomePath = "options.html#/popup?welcome-v2";
	// Edge's standalone sidebar fires windows.onCreated with type "normal", but
	// rejects tabs.create() with "Tab creation is restricted in standalone sidebar
	// mode."  the first failure has already been reported, so don't report it
	// again each time the sidebar opens.
const SidebarErrorPattern = /standalone sidebar/i;

	// run one attempt at a time, so a window that's created while the first
	// attempt is failing waits for the flag to be saved, and several windows
	// being restored at once don't each open the page
let lastAttempt = Promise.resolve();


async function createWelcomeTab(
	tracker,
	tabProps)
{
	await chrome.tabs.create({
		url: chrome.runtime.getURL(WelcomePath),
		...tabProps
	});
	tracker.event("extension", "open-options");
}


export function openWelcomePage(
	tracker)
{
	lastAttempt = enqueue(lastAttempt, async () => {
		try {
			await createWelcomeTab(tracker);
		} catch (error) {
			await chrome.storage.local.set({ [PendingKey]: true });

			throw error;
		}
	}, error => tracker.exception(error));

	return lastAttempt;
}


	// call this with each new window, in case the welcome page is waiting for one
export function openPendingWelcomePage(
	window,
	tracker)
{
		// the popup is a window, too, and extension pages can't be opened in an
		// incognito window
	if (window.type !== "normal" || window.incognito) {
		return Promise.resolve();
	}

	lastAttempt = enqueue(lastAttempt, async () => {
		const { [PendingKey]: pending } = await chrome.storage.local.get(PendingKey);

		if (pending) {
				// pass the window's ID, since it may not count as the current
				// window yet.  if this fails, the flag is still set, so the page
				// will be tried again in the next window.
			await createWelcomeTab(tracker, { windowId: window.id });
			await chrome.storage.local.remove(PendingKey);
		}
	}, error => {
		if (!SidebarErrorPattern.test(error?.message)) {
			tracker.exception(error);
		}
	});

	return lastAttempt;
}
