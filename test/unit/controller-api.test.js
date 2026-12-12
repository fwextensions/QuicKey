import { describe, it, expect, beforeEach, vi } from "vitest";
import { createControllerClient } from "@/shared/controller-api";
import control from "@/shared/control";

	// the client the popup uses to call the controller, with ipc and the
	// control lock mocked: who answers a call, and what a dropped call gives

vi.mock("@/shared/control", () => ({
	default: { isHeld: vi.fn(() => false) },
}));

const ipc = vi.hoisted(() => ({ channels: [], call: null }));

vi.mock("@/lib/ipc", () => ({
	connect: (channelName) => {
		ipc.channels.push(channelName);

		return { call: (...args) => ipc.call(...args) };
	},
}));


beforeEach(() => {
	vi.clearAllMocks();
	control.isHeld.mockReturnValue(false);
	ipc.channels.length = 0;
	ipc.call = vi.fn(() => Promise.resolve({ id: 5 }));
});


describe("createControllerClient", () => {
	const localController = { api: { getActiveTab: vi.fn(() => ({ id: 9 })) } };

	it("connects the controller channel when it's created", () => {
		createControllerClient(() => localController);

		expect(ipc.channels).toEqual(["controller"]);
	});

	it("calls the worker over ipc when this context doesn't hold control", async () => {
		const client = createControllerClient(() => localController);

		expect(await client.getActiveTab()).toEqual({ id: 5 });
		expect(ipc.call).toHaveBeenCalledExactlyOnceWith("getActiveTab");
		expect(localController.api.getActiveTab).not.toHaveBeenCalled();
	});

	it("calls its own controller when this context holds control", async () => {
		control.isHeld.mockReturnValue(true);

		const client = createControllerClient(() => localController);

		expect(await client.getActiveTab()).toEqual({ id: 9 });
		expect(ipc.call).not.toHaveBeenCalled();
	});

	it("gives no answer, not an error object, when the worker goes away during a call", async () => {
			// ipc resolves a call with the reason when its channel disconnects
		ipc.call.mockResolvedValue(new Error("ChannelDisconnected"));

		const client = createControllerClient(() => localController);

		expect(await client.getActiveTab()).toBeUndefined();
	});

	it("has the methods the popup calls", () => {
		expect(Object.keys(createControllerClient())).toEqual(
			["getActiveTab", "flushAddTab", "stopNavigatingRecents"]);
	});
});
