import log from "@/background/persistent-log";


	// a dev-only stand-in for a slow worker start, for testing what happens
	// when events arrive before the worker is ready for them.  build with
	// VITE_WORKER_START_DELAY set to a number of ms:
	//
	//   VITE_WORKER_START_DELAY=1500 npm run build:dev
	//
	// this has to be the first thing background.js imports after the error
	// handler.  the bundle runs its modules in order inside one async function
	// (see build.mjs), so waiting here holds back everything after it,
	// including every listener, the same way a slow storage read in one of the
	// other modules' top-level awaits does.  sw.js caches the events that
	// arrive in the meantime, and replays them once background.js says it has
	// loaded.
	//
	// commands, port connections and messages more than 2 s old are dropped at
	// that replay rather than run late (MaxCachedEventAge in sw.js), so keep
	// the delay under that, unless the dropping is what's being tested.
	//
	// MODE is a constant in a production build, so none of this is included.
const delay = import.meta.env.MODE !== "production"
	? Number(import.meta.env.VITE_WORKER_START_DELAY) || 0
	: 0;

if (delay > 0) {
	log("delaying the worker's start by", delay, "ms (VITE_WORKER_START_DELAY)");

	await new Promise((resolve) => setTimeout(resolve, delay));
}
