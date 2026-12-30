import { vi } from "vitest";

	// a stand-in for the popupLink that background.js and the popup page give
	// startController(): how the controller reaches the popup or the toolbar
	// menu.  nothing is on the other end here.  the messages the controller
	// sends are recorded in messages as [name, payload], and failNext() makes
	// the next one report that it couldn't be delivered.
export function createPopupLinkFake({
	popupConnected = false,
	popupReady = true,
	menuConnected = false } = {})
{
	const messages = [];
	let failNext = false;

	return {
		isPopupConnected: () => popupConnected,
		isPopupReady: () => popupReady,
		isMenuConnected: () => menuConnected,
		notify: vi.fn(async (name, payload) => {
			const delivered = !failNext;

			messages.push([name, payload]);
			failNext = false;

			return delivered;
		}),
		messages,
		failNext: () => failNext = true,
	};
}
