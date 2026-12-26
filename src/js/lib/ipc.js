import { PromiseWithResolvers } from "@/lib/promise-with-resolvers";
import { AbortablePromise } from "@/lib/abortable-promise";

	// a connect reaches every other context, so the port's name says which side
	// opened it.  calls only ever go between a page and the worker, so a page
	// can then turn away a port from another page.
const WorkerChannelPrefix = "ipc://";
const PageChannelPrefix = "ipc-page://";
const isWorker = typeof document === "undefined";
const ChannelPrefix = isWorker ? WorkerChannelPrefix : PageChannelPrefix;

class Channel {
	#port;
	#receiversByName;
	#promisesByID = {};
	#receiveQueue = new Set();
	#currentCallID = 0;
	#initiatorName = "unnamed";
	#controller = new AbortController();
	#onDisconnect;

	constructor(
		port,
		receiversByName,
		onDisconnect,
		initiatorName)
	{
		this.#port = port;
		this.#receiversByName = receiversByName;
		this.#onDisconnect = onDisconnect;
		this.#initiatorName = initiatorName || this.#initiatorName;

		this.#port.onMessage.addListener(this.#handleMessage);
		this.#port.onDisconnect.addListener(this.#handleDisconnect);
	}

	call(
		name,
		data)
	{
		const id = this.#currentCallID++;
		const promise = this.createPromise();

		this.#promisesByID[id] = promise;
		this.#post({ type: "call", id, name, data });

		return promise;
	}

	handleNewReceiver(
		name)
	{
		setTimeout(async () => {
			for (const message of this.#receiveQueue) {
				if (message.name === name) {
					this.#receiveQueue.delete(message);
					await this.#handleCall(message);
				}
			}
		});
	}

	createPromise()
	{
		return new AbortablePromise(this.#controller);
	}

	disconnect()
	{
			// calling disconnect() doesn't trigger the onDisconnect event on
			// this side, so call our handler directly
		this.#port.disconnect();
		this.#handleDisconnect();
	}

	get name()
	{
// TODO: should this be the port name, or the initiator name?
		return this.#port.name;
	}

	#post(
		message)
	{
//!this.#port && console.warn("---------- post NO PORT", message, this.#port, this.#promisesByID);
		this.#port?.postMessage(message);
	}

	#handleDisconnect = () =>
	{
			// connect() opens a channel to every other context whenever
			// getContexts() reports more than one, without knowing whether any
			// of them listens for it.  when none does, as with the options page,
			// or a popup page that's already gone, the port disconnects with
			// "Receiving end does not exist", which Chrome reports as an
			// unchecked runtime.lastError unless it's read here.  a worker
			// starting up runs connect() three times, once each for
			// popup-window, colorScheme and tabCount.
		const error = chrome.runtime.lastError;

		globalThis.DEBUG && error &&
			console.log("ipc channel disconnected:", this.#port?.name, error.message);

		this.#onDisconnect?.(this);
		this.#port?.onMessage.removeListener(this.#handleMessage);
		this.#port = null;
		this.#controller.abort(new Error("ChannelDisconnected"));
	}

	#handleMessage = async (
		message) =>
	{
		if (!message || typeof message !== "object") {
			return;
		}

		switch (message.type) {
			case "call":
				await this.#handleCall(message);
				break;

			case "response":
				this.#handleResponse(message);
				break;

			case "error":
				this.#handleError(message);
				break;
		}
	};

	async #handleCall(
		message)
	{
		const { id, name, data } = message;
		const receiver = this.#receiversByName[name];

		if (receiver) {
			try {
				const result = await receiver(...data, this);

				this.#post({ type: "response", id, name, data: result });
			} catch (error) {
					// the Figma postMessage() seems to just stringify everything, but that
					// turns an Error into {}. So explicitly walk its own properties and
					// stringify that.
				const errorJSON = JSON.stringify(error, Object.getOwnPropertyNames(error));

				this.#post({ type: "error", id, name, errorJSON });
			}
		} else {
//console.error("---------- #handleCall no receiver", name, id, data);
				// queue this message until a receiver is registered for it
			this.#receiveQueue.add(message);
		}
	}

	#handleResponse(
		message)
	{
		if (message?.id in this.#promisesByID) {
			const { id, data } = message;
			const promise = this.#promisesByID[id];

			promise.resolve(data);
			delete this.#promisesByID[id];
		} else {
//			DEBUG && console.error("No matching promise:", message.id, message.data, Object.keys(this.#promisesByID));
		}
	}

	#handleError(
		message)
	{
		if (message?.id in this.#promisesByID) {
			const { id, name, errorJSON } = message;
			const promise = this.#promisesByID[id];
				// parse the stringified error, turn it back into an Error, and reject the
				// promise with it
			const { message: errorMessage, ...rest } = JSON.parse(errorJSON);
				// passing a cause to the constructor is available in Chrome 93+
			const error = new Error(`Error calling ${name}(): ${errorMessage}`, { cause: rest });

			promise.reject(error);
			delete this.#promisesByID[id];
		} else {
			DEBUG && console.error("No matching promise for error:", message.id, message.errorJSON, Object.keys(this.#promisesByID));
		}
	}
}

export function connect(
	channelName)
{
	const receiversByName = {};
	const callQueue = [];
	const channels = [];

	chrome.runtime.onConnect.addListener(handleConnect);

	chrome.runtime.getContexts({}).then((initialViews) => {
		if (channels.length === 0 && initialViews.length > 1) {
//console.error("---------- calling createChannel because views open", ChannelPrefix + channelName, location.pathname + location.search.slice(0, 10));
			createChannel(chrome.runtime.connect({ name: ChannelPrefix + channelName }));
// TODO: create a single shared port for all channels.  then a single handler would call handleMessage() on the associated channel.
		}
	});

	function handleConnect(
		newPort)
	{
		const isFromPage = newPort.name.startsWith(PageChannelPrefix);

		if (!isWorker && isFromPage) {
				// another page is connecting to the worker, and this one has
				// nothing to do with it.  taking the port would replace our own
				// channel to the worker, which is how the toolbar menu opening
				// used to cut off the hidden popup page.  close our end, or else
				// the other page wouldn't hear about the worker's end closing.
			newPort.disconnect();

			return;
		}

		const [prefix, newPortName] = newPort.name.split(
			isFromPage ? PageChannelPrefix : WorkerChannelPrefix);
		const nameMatches = channelName instanceof RegExp
			? channelName.test(newPortName)
			: newPortName && (!channelName || newPortName.startsWith(channelName) || channelName.startsWith(newPortName));

//nameMatches && console.error("---------- got onConnect", channelName, ":", nameMatches, `newPortName="${newPortName}"`, `newPort.name="${newPort.name}"`, location.pathname + location.search.slice(0, 10), channels.some((channel) => channel.name.startsWith(newPort.name)));

			// prefix will be empty if the name starts with one of ours
		if (!prefix && nameMatches) {
			if (!isWorker) {
					// a page has one channel to the worker, so this port, from a
					// worker that just started, replaces any existing one.  the
					// worker keeps a channel for each page that connects, and
					// drops it when the page goes away.
				channels[0]?.disconnect();
			}

			createChannel(newPort);
		}
	}

	function handleDisconnect(
		channel)
	{
		const index = channels.indexOf(channel);

		if (index > -1) {
			channels.splice(index, 1);

//console.error("---------- handleDisconnect", channelName, index, channel.name, channels.length);
		}
	}

	function createChannel(
		newPort)
	{
		const channel = new Channel(newPort, receiversByName, handleDisconnect, channelName);

		channels.push(channel);
//console.error("---------- createChannel", channelName);

		if (callQueue.length) {
//console.error("---------- clearing queue", callQueue.length);
			callQueue.forEach(({ name, data, promise }) => promise.resolve(channel.call(name, data)));
			callQueue.length = 0;
		}
	}

	function callChannels(
		method,
		...args)
	{
		return channels.map((channel) => channel[method](...args));
	}

	function call(
		name,
		...data)
	{
		if (!channels.length) {
			const promise = new PromiseWithResolvers();

			callQueue.push({ name, data, promise });

				// there's no existing channel, so call runtime.connect() to
				// cause the background script to reload, which should then call
				// ipc.connect() from there and trigger our onConnect() above.
				// if the port name matches, then we'll set up the new channel
				// and forward all the queued calls.
			chrome.runtime.connect({ name: "__WAKEUP__" });
//console.error("---------- call QUEUE", name, callQueue.length);

			return promise;
		} else if (channels.length === 1) {
//console.error("---------- call", name);
			return channels[0].call(name, data);
		}

console.error("---------- call MULTIPLE CHANNELS", name, channels);
		return Promise.allSettled(callChannels("call", name, data));
	}

	function receive(
		name,
		fn)
	{
		if (typeof name === "string") {
			receiversByName[name] = fn;
			callChannels("handleNewReceiver", name);
		} else if (typeof name === "object" && name) {
			for (const [fnName, fn] of Object.entries(name)) {
				receiversByName[fnName] = fn;
				callChannels("handleNewReceiver", fnName);
			}
		}
	}

	function ignore(
		name)
	{
		delete receiversByName[name];
	}

	return {
		call,
		receive,
		ignore
	};
}
