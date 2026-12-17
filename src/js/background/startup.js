import * as k from "./constants";

	// the worker restarts every time Chrome wakes it, which made the startup
	// events about 90% of everything sent to analytics.  so report the load
	// time on every cold start, where it's visible to the user, but only on a
	// small sample of routine wake-ups, which is still plenty for a baseline.
const WakeupSampleRate = 0.01;

	// the tail of the background's boot sequence: record the running version,
	// restore the toolbar icon for the last-seen color scheme, and react to how this
	// startup came about (fresh install, extension update, plain worker
	// wake-up).  extracted from background.js so the version-change behavior
	// is testable: the deps are what background.js passes, and the returned
	// promise settles when the whole chain has run.
export default function handleStartup({
	storage,
	toolbarIcon,
	tracker,
	installedPromise,
	getInstallReason = () => null,
	isBrowserStartup = () => false })
{
	let lastUsedVersion;

	return storage.set(data => {
			// save the lastUsedVersion in a global before we return the current
			// version below, so the onInstalled promise handler knows whether
			// to open the options page.  of course, to do that, we need to make
			// sure that promise is handled as part of the chain started from
			// getting the lastUsedVersion.  otherwise, the onInstalled promise
			// below would always think it was being updated.
		({lastUsedVersion} = data);

			// set which icon to show in the toolbar based on the color scheme that
			// we saw the last time we were run.  if it's changed since then, we'll
			// need to wait for the popup or menu to open to update the icon, but
			// most of the time the last seen scheme is a reasonable default.
		toolbarIcon.setColorScheme(data.colorScheme);

			// returning undefined tells storage.set() to skip writing, so we
			// only pay for a full storage write when the version has changed
		return lastUsedVersion !== k.Version
			? { lastUsedVersion: k.Version }
			: undefined;
	}, "handleStartup")
		.then(() => {
				// onInstalled's reason is "install", "update" or
				// "chrome_update".  it also fires as "update" when an unpacked
				// build is reloaded, which doesn't change the version, so check
				// it first.  the version check is a fallback in case the event
				// was missed.  there used to be a pageview here too, from when
				// MV2's background page loaded once per browser session, but
				// under MV3 it just duplicated this event on every wake-up.
			const startType = getInstallReason()
				?? (lastUsedVersion !== k.Version
					? "update"
					: isBrowserStartup()
						? "browser-startup"
						: "wakeup");

				// an unpacked build reports every wake-up, like every other
				// event, which helps when debugging slow wake-ups
			const sampleWakeup = startType == "wakeup" && tracker.sampled !== false;

			if (!sampleWakeup || Math.random() < WakeupSampleRate) {
					// include the type, so a count of these can be scaled
					// back up by the sample rate.  the tracker folds
					// sample_rate into the weight PostHog gets.
				tracker.timing("loading", "background-loaded", performance.now(),
					sampleWakeup
						? { start_type: startType, sample_rate: WakeupSampleRate }
						: { start_type: startType });
			}
DEBUG && console.log("%c%s", "background: darkgreen; color: white;", "====== startup done ======", performance.now());
		})
			// pause the chain to wait for the installed promise to resolve,
			// which it will never do if the event doesn't fire.  if it does,
			// it should do so before we get here, but we use a promise just
			// in case it doesn't for some reason.
		.then(() => installedPromise)
		.then(({reason, previousVersion}) => {
			tracker.event("extension", reason, previousVersion);

				// any 1.x, not just 1.8: the Edge store sat on 1.7.4 until long
				// after Chrome got 2.0, so Edge users jump straight from 1.7.
			if (reason === "update" && /^1\./.test(lastUsedVersion)) {
					// open the options page with an update message about the new
					// popup window options.  Edge rejects the create when its
					// standalone sidebar is the only window, so return the promise
					// to let the catch below report it, and skip the welcome page
					// for those users.
				return chrome.tabs.create({
					url: chrome.runtime.getURL("options.html#/popup?welcome-v2")
				})
					.then(() => tracker.event("extension", "open-options"));
			}
		})
		.catch(error => tracker.exception(error));
}
