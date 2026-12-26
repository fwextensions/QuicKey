import { connect } from "@/lib/ipc";
import { bindApi } from "@/shared/api";

	// the ipc channel the worker serves the controller's api on
export const ControllerChannel = "controller";

	// the methods on controller.api that the popup calls.  this lives apart
	// from controller.js so that naming them doesn't load the controller and
	// everything it imports.
export const ControllerApiNames = [
	"getActiveTab",
	"flushAddTab",
	"stopNavigatingRecents",
];


	// return a client for the controller's api.  when this context holds
	// control, the calls go straight to getController()'s api.  otherwise
	// they go over ipc to the worker, which holds control whenever this
	// context doesn't.  each method returns a promise.  only one page at a
	// time can have a client, since a restarted worker's answers go to every
	// page on the channel, and a second page could take one meant for the first.
export function createControllerClient(
	getController)
{
		// connect now, not on the first call, so the channel is up by the
		// time the popup asks for the active tab as it opens
	const { call } = connect(ControllerChannel);

	return bindApi(
		ControllerApiNames,
		getController && (() => getController().api),
			// if the worker goes away during a call, ipc resolves the call
			// with the error instead of rejecting.  the callers expect a tab
			// or nothing, so treat that as no answer.
		(name, ...args) => call(name, ...args)
			.then((result) => result instanceof Error ? undefined : result)
	);
}
