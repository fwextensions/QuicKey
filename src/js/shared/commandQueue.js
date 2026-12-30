import { enqueue } from "@/shared/enqueue";
import trackers from "@/background/page-trackers";
import log from "@/background/persistent-log";

	// a command older than this when it gets its turn is dropped rather than
	// run.  when chrome.storage stalls, the storage lock can be held for 30 s
	// or more, and every toggle queued behind it would then flip tabs out from
	// under the user long after they gave up, the same hazard sw.js guards
	// against with MaxCachedEventAge for events replayed after a worker start.
	// it was 2 s, but a toggle pressed right after a cold start could spend
	// that long just flushing the replayed focus change's addTab, so it was
	// dropped even though the user was still waiting on it.  the age includes
	// any time the shortcut spent waiting for the worker to start.
const MaxCommandAge = 5000;

const tracker = trackers.background;
	// numbers each command in the log, across all the queues, so its later
	// steps can be matched up
let commandCount = 0;


	// report a failed command once, the same way other caught errors are, and
	// let the command queue it came from carry on
function handleCommandError(
	error)
{
	tracker.exception(error);
	console.error(error);
}


	// log a command's progress through the queue, with the time since it
	// arrived, so a shortcut that seems to do nothing shows whether it was
	// never received, ignored, or stuck waiting on the previous command or a
	// lock.  the age is measured from receivedTime, not from being queued,
	// since handleCommand() can itself wait seconds on menuState.isOpen()
	// before queuing.  returns a function that runs the task, unless the
	// command is too old by then.
function trackCommand(
	command,
	task,
	{ receivedTime = Date.now(), tab } = {})
{
	const id = ++commandCount;
	const elapsed = () => `${Date.now() - receivedTime} ms`;
	const phases = {};
	let phaseStart;
	const context = {
			// when the shortcut was pressed
		receivedTime,
			// the active tab that onCommand passed, if any
		tab,
			// returns whether the command is now too old, so the task can bail
			// out before a late side effect
		isStale: () => {
			const stale = Date.now() - receivedTime > MaxCommandAge;

			stale && log(`command #${id} dropped after`, elapsed());

			return stale;
		},
			// records the time since the previous phase, like the storage tasks'
			// function of the same name.  the phases are logged with the finished
			// line, so a slow command shows which step the time went to.
		endPhase: (phase) => {
			const now = Date.now();

			phases[phase] = now - phaseStart;
			phaseStart = now;
		},
	};

	log(`command #${id} queued:`, command, "after", elapsed());

	return async () => {
		log(`command #${id} started after`, elapsed());

		if (context.isStale()) {
			return;
		}

		phaseStart = Date.now();

		try {
			return await task(context);
		} finally {
			log(`command #${id} finished after`, elapsed(),
				...(Object.keys(phases).length ? [phases] : []));
		}
	};
}


	// create a queue that runs commands one at a time, in the order they were
	// added.  a command that fails is reported, and the next one still runs.
export function createCommandQueue()
{
	let tail = Promise.resolve();
	let lastEndTime = 0;

	return {
			// when the last command to get its turn finished, whether or not it
			// was dropped, or 0 if none has
		get lastEndTime()
		{
			return lastEndTime;
		},

			// run task(context) after the commands ahead of it.  options can
			// have the receivedTime and tab for the context, which is described
			// in trackCommand().
		add(
			command,
			task,
			options)
		{
			const run = trackCommand(command, task, options);

			tail = enqueue(tail, async () => {
				try {
					return await run();
				} finally {
					lastEndTime = Date.now();
				}
			}, handleCommandError);
		},
	};
}
