	// when the event that's being handled really happened.  an event can be held
	// and handled later in two places: sw.js, while the worker is starting, and
	// controlledEvent.js, until this context has control.  on a cold start, one
	// event can go through both.
	//
	// the time is kept on globalThis because sw.js is bundled separately from
	// background.js, so the two have their own copies of this module.


	// get the time the current event happened, which is now unless it's being
	// replayed.  only call this synchronously from an event's listener, since
	// the time is only there while the listeners are being called.
export function getEventTime()
{
	return globalThis.replayedEventTime ?? Date.now();
}


	// call func, which should call an event's listeners, with getEventTime()
	// returning time
export function replayAtTime(
	time,
	func)
{
	globalThis.replayedEventTime = time;

	try {
		func();
	} finally {
		globalThis.replayedEventTime = undefined;
	}
}
