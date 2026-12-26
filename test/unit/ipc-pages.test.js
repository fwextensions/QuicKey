import { describe, it, expect, beforeEach } from "vitest";
import { createContexts } from "../support/ipc-contexts";

	// the hidden popup page and the toolbar menu both connect the tabCount and
	// colorScheme channels to the worker.  a connect reaches every context, and
	// each side used to keep one channel per name, so the menu opening cut the
	// popup page off from the worker until the worker restarted.

let contexts;
let received;


function startWorker()
{
	const worker = contexts.openWorker();

	worker.connect("tabCount").receive({
		setTabCount(
			count)
		{
			received.push(count);

			return `got ${count}`;
		}
	});

	return worker;
}


async function openPage()
{
	const page = contexts.openPage();

	page.channel = page.connect("tabCount");
	await contexts.settle();

	return page;
}


beforeEach(async () => {
	contexts = createContexts();
	received = [];
});


describe("ipc with more than one page open", () => {
	it("keeps the popup page's channel when the menu opens and closes", async () => {
		startWorker();

		const popup = await openPage();

		expect(await popup.channel.call("setTabCount", 1)).toBe("got 1");

		const menu = await openPage();

		expect(await menu.channel.call("setTabCount", 2)).toBe("got 2");
		expect(await popup.channel.call("setTabCount", 3)).toBe("got 3");

		menu.close();
		await contexts.settle();

		expect(await popup.channel.call("setTabCount", 4)).toBe("got 4");
			// each call reached the worker once
		expect(received).toEqual([1, 2, 3, 4]);
	});

	it("reconnects both pages when the worker restarts", async () => {
		const worker = startWorker();
		const popup = await openPage();
		const menu = await openPage();

		worker.close();
		await contexts.settle();
		startWorker();
		await contexts.settle();

		await popup.channel.call("setTabCount", 1);
		await menu.channel.call("setTabCount", 2);

		expect(received).toEqual([1, 2]);
	});

	it("delivers a call made while there's no worker once one starts", async () => {
		const worker = startWorker();
		const popup = await openPage();

		await openPage();
		worker.close();
		await contexts.settle();

		const call = popup.channel.call("setTabCount", 5);

		startWorker();

		expect(await call).toBe("got 5");
		expect(received).toEqual([5]);
	});
});
