import ga4mp from "@/lib/ga4mp";
import { createPostHogClient } from "@/lib/posthog";
import { createExceptionList, scrubURLs } from "@/lib/exception-list";


	// GA event names that PostHog has native equivalents for, which light
	// up its built-in error tracking UI
const PostHogEventNames = {
	exception: "$exception"
};
	// PostHog bills every event past 1M a month, and these per-use events
	// were 80% of 2.5.1's volume, from a heavy tail of installs that toggle
	// thousands of times a week.  so PostHog gets a random sample of each one,
	// while GA still gets them all.  a rate can be a function of the event's
	// params.  sampled events carry sample_rate and a weight of 1 / sample_rate,
	// so summing weight instead of counting events gives the real total, even
	// across releases that used different rates.
const PostHogSampleRates = {
	"toggle-shortcut": 0.1,
	"popup-session": 0.1,
	"focus-mru": 0.1,
		// routine wake-ups are already sampled at 1% before reaching here, so
		// this makes PostHog's rate 0.1%.  other start types are rare.
	"background-loaded": ({ start_type }) => start_type == "wakeup" ? 0.1 : 1
};
const PathPattern = /chrome-extension:\/\/[^\n]+\//g;
const MaxStackLength = 2000;
	// conditions in the browser rather than bugs in QuicKey: the user's disk is
	// full, a tab closed between us looking it up and using it, a drag is in
	// progress.  there's nothing to fix in any of them, and they arrive often
	// enough to crowd out the errors we can act on, since GA buckets everything
	// past 500 distinct descriptions into "(other)".  matched anywhere in the
	// description, since these arrive both as bare messages and buried in a
	// stack or an unhandled-rejection wrapper.
	//
	// "The browser is shutting down" is deliberately not in this list.  It's the
	// single biggest source of noise, but coalescing the badge writes should
	// have taken most of it out, and dropping it now would hide whether that
	// worked.  Revisit once there's a month of numbers to compare.
const IgnoredErrors = [
	"FILE_ERROR_NO_SPACE",
	"No tab with id:",
	"Tabs cannot be edited right now"
];
const DefaultSettings = {
	client_id: crypto.randomUUID(),
	user_id: undefined,
	non_personalized_ads: true,
	debug: false,
};


export default class Tracker {
	constructor({
		id,
		posthog = {},
		settings = {},
		enabled = true })
	{
		if (!id || typeof id !== "string") {
			throw new Error("A Google Analytics 4 tracker ID is required.");
		}

		const mergedSettings = { ...DefaultSettings, ...settings };

		this.ga4 = ga4mp([id], mergedSettings);
			// send every event to PostHog as well, so the two services can
			// be compared for a release before GA is dropped.  reuse the GA
			// client_id as the distinct_id, so if we later cut over fully,
			// install continuity is preserved.
		const persistentEventParameters =
			mergedSettings.persistentEventParameters ?? {};

		this.posthog = createPostHogClient({
			...posthog,
			distinctID: mergedSettings.client_id,
			superProperties: {
					// properties only PostHog gets, like the browser name, so
					// they don't show up in GA as unregistered parameters
				...posthog.superProperties,
				...persistentEventParameters,
					// PostHog's web analytics UI keys off $current_url
				$current_url: persistentEventParameters.page_location
			}
		});
		this.enabled = enabled;
			// unpacked builds send every event, so local changes can be
			// debugged from PostHog.  there are few enough of them not to
			// matter to the bill.
		this.sampled = persistentEventParameters.installType != "development";
	}

	enable()
	{
		this.enabled = true;
	}

	disable()
	{
		this.enabled = false;
	}

		// a caller that has already sampled an event passes the rate it used
		// as params.sample_rate, which is folded into PostHog's weight.  GA
		// doesn't get it, so its params stay what they were before sampling.
	send(
		event,
		params,
		posthogParams = params)
	{
		if (!this.enabled) {
			return;
		}

		const { sample_rate: priorRate = 1, ...gaParams } = params ?? {};

		this.ga4.trackEvent(event, params && gaParams);

		const { sample_rate: _, ...capturedParams } = posthogParams ?? {};
		const rate = this.sampled ? PostHogSampleRates[event] : 1;
		const localRate = (typeof rate == "function" ? rate(capturedParams) : rate) ?? 1;

		if (localRate < 1 && Math.random() >= localRate) {
			return;
		}

		const weight = Math.round(1 / (priorRate * localRate));

		if (weight > 1) {
			capturedParams.sample_rate = 1 / weight;
			capturedParams.weight = weight;
		}

		this.posthog.capture(PostHogEventNames[event] ?? event, capturedParams);
	}

	set(
		name,
		value)
	{
		if (name && typeof name == "object") {
			Object.entries(name).forEach(([key, value]) => this.ga4.setEventsParameter(key, value));
			this.posthog.register(name);
		} else {
			this.ga4.setEventsParameter(name, value);
			this.posthog.register({ [name]: value });
		}
	}

	event(
		category,
		action,
		value)
	{
		const eventName = (action && typeof action == "string")
			? action
			: category;
		let params;

		if (action) {
			if (typeof action == "object") {
				params = action;
			} else {
				params = { event_category: category };

				if (typeof value == "string") {
					params.event_label = value;
				} else if (typeof value == "number") {
					params.count = value;
				}
			}
		}

		this.send(eventName, params);
	}

	timing(
		category,
		name,
		value,
		params = {})
	{
		const roundedValue = Math.round(value);

		if (category == "loading") {
			this.send(name, {
				...params,
				event_category: category,
				ms: roundedValue
			});
		} else {
			this.event(category, name, roundedValue);
		}
	}

		// source is the original error, when what's passed as error is a
		// description that's already been built from it.  GA gets the
		// description, while PostHog gets the type, message and stack frames
		// parsed from the source, which its error tracking groups issues on.
	exception(
		error,
		fatal,
		source = error)
	{
		let description;

		try {
			if (!error) {
				description = "Generic error";
			} else if (typeof error == "string") {
				description = error;
			} else if (error.stack) {
					// reduce the noise of the protocol repeating in every URL
				description = error.stack.replace(PathPattern, "").slice(0, MaxStackLength);
			} else if (error.message) {
				const location = error.lineno
					? `\n${error.lineno}, ${error.colno}: ${error.filename}`
					: "";

				description = `${error.message}${location}`;
			}

				// PostHog's copy of the message is scrubbed the same way in
				// createExceptionList()
			description = scrubURLs(description);

			if (IgnoredErrors.some((text) => description?.includes(text))) {
				return;
			}

			this.send("exception", {
				description: description,
				fatal: Boolean(fatal)
			}, {
				fatal: Boolean(fatal),
					// fatal is only passed for errors that nothing caught
				$exception_list: createExceptionList(source, { handled: !fatal })
			});
		} catch (e) {
			DEBUG && console.error("Calling tracker.exception() failed.", e);
		}
	}
}
