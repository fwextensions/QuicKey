import ipcSource from "@/lib/ipc.js?raw";
import { PromiseWithResolvers } from "@/lib/promise-with-resolvers";
import { AbortablePromise } from "@/lib/abortable-promise";

	// runs the real ipc.js in several contexts at once, such as the worker, the
	// hidden popup page and the menu, with ports that connect them the way
	// Chrome's do.  ipc.js is evaluated from its source once per context, since
	// each needs its own chrome global, and only pages have a document.

const ipcBody = ipcSource
	.replace(/^import .*$/gm, "")
	.replace("export function connect", "function connect")
	+ "\nreturn connect;";


function makeEvent()
{
	const listeners = new Set();

	return {
		addListener: (listener) => listeners.add(listener),
		removeListener: (listener) => listeners.delete(listener),
		fire: (...args) => [...listeners].forEach((listener) => listener(...args)),
		hasListeners: () => listeners.size > 0,
	};
}


function makePort(
	name)
{
	return { name, onMessage: makeEvent(), onDisconnect: makeEvent() };
}


	// everything between contexts is asynchronous, and copied
const later = (fn) => setTimeout(fn, 0);


export function createContexts()
{
	const contexts = new Set();

		// runtime.connect() gives the opener one port that reaches every other
		// context with an onConnect listener.  the opener only hears a
		// disconnect once all of the receiving ends are gone.
	function openPort(
		opener,
		name)
	{
		const port = makePort(name);
		const ends = [...contexts]
			.filter((context) => context !== opener && context.onConnect.hasListeners())
			.map((context) => {
				const end = Object.assign(makePort(name), { context, isOpen: true });

				end.postMessage = (message) => {
					const data = structuredClone(message);

					later(() => port.onMessage.fire(data));
				};
				end.disconnect = () => {
					end.isOpen = false;

					if (ends.every(({ isOpen }) => !isOpen)) {
						later(() => port.onDisconnect.fire(port));
					}
				};
				later(() => context.onConnect.fire(end));

				return end;
			});

		port.postMessage = (message) => {
			const data = structuredClone(message);

			later(() => ends.forEach((end) => end.isOpen && end.onMessage.fire(data)));
		};
		port.disconnect = () => ends.forEach((end) => {
			if (end.isOpen) {
				end.isOpen = false;
				later(() => end.onDisconnect.fire(end));
			}
		});
		opener.ports.push({ port, ends });

		return port;
	}


	function open(
		isPage)
	{
		const context = { onConnect: makeEvent(), ports: [] };
		const chrome = {
			runtime: {
				onConnect: context.onConnect,
				getContexts: () => Promise.resolve([...contexts].map(() => ({}))),
				connect: ({ name }) => openPort(context, name),
			}
		};

		contexts.add(context);
		context.connect = new Function(
			"chrome", "document", "PromiseWithResolvers", "AbortablePromise", "DEBUG",
			ipcBody
		)(chrome, isPage ? {} : undefined, PromiseWithResolvers, AbortablePromise, false);

			// closing a page, or the worker dying, drops both the ports it
			// opened and its ends of the ones opened to it
		context.close = () => {
			contexts.delete(context);
			context.ports.forEach(({ port }) => port.disconnect());
			contexts.forEach(({ ports }) => ports.forEach(({ ends }) => ends
				.filter((end) => end.context === context && end.isOpen)
				.forEach((end) => end.disconnect())));
		};

		return context;
	}

	return {
		openWorker: () => open(false),
		openPage: () => open(true),
			// long enough for a connect or a call and its response to land
		settle: () => new Promise((resolve) => setTimeout(resolve, 30)),
	};
}
