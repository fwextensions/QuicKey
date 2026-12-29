import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createCommandQueue } from "@/shared/commandQueue";

const mocks = vi.hoisted(() => ({
	exception: vi.fn(),
	log: vi.fn(),
}));

vi.mock("@/background/page-trackers", () => ({
	default: { background: { exception: mocks.exception } },
}));

vi.mock("@/background/persistent-log", () => ({ default: mocks.log }));

const Tab = { id: 1, windowId: 1, url: "https://one.example.com/" };

let queue;


	// let the queued promise chains run
const settle = () => vi.advanceTimersByTimeAsync(0);


beforeEach(() => {
	vi.useFakeTimers();
	vi.clearAllMocks();
	vi.spyOn(console, "error").mockImplementation(() => {});
	queue = createCommandQueue();
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});


describe("a command queue", () => {
	it("runs each command after the one before it settles", async () => {
		const first = Promise.withResolvers();
		const second = vi.fn();

		queue.add("first", () => first.promise);
		queue.add("second", second);
		await settle();
		expect(second).not.toHaveBeenCalled();

		first.resolve();
		await settle();
		expect(second).toHaveBeenCalledOnce();
	});

	it("doesn't hold up another queue", async () => {
		const other = vi.fn();

		queue.add("stuck", () => new Promise(() => {}));
		createCommandQueue().add("other", other);
		await settle();

		expect(other).toHaveBeenCalledOnce();
	});

	it("reports a command that fails once, and runs the next one", async () => {
		const error = new Error("boom");
		const next = vi.fn();

		queue.add("bad", () => { throw error; });
		queue.add("next", next);
		await settle();

		expect(mocks.exception).toHaveBeenCalledExactlyOnceWith(error);
		expect(next).toHaveBeenCalledOnce();
	});

	it("passes the command when it arrived and the tab it came with", async () => {
		const task = vi.fn();
		const receivedTime = Date.now() - 100;

		queue.add("command", task, { receivedTime, tab: Tab });
		await settle();

		expect(task).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ receivedTime, tab: Tab }));
	});

	it("drops a command that's too old when it gets its turn", async () => {
		const first = Promise.withResolvers();
		const late = vi.fn();

		queue.add("first", () => first.promise);
		queue.add("late", late);
		await vi.advanceTimersByTimeAsync(5001);
		first.resolve();
		await settle();

		expect(late).not.toHaveBeenCalled();
	});

	it("measures a command's age from when it arrived, not when it was added", async () => {
		const task = vi.fn();

		queue.add("old", task, { receivedTime: Date.now() - 5001 });
		await settle();

		expect(task).not.toHaveBeenCalled();
	});

	it("tells a running command when it becomes too old", async () => {
		const stale = [];

		queue.add("slow", async ({ isStale }) => {
			stale.push(isStale());
			await new Promise((resolve) => setTimeout(resolve, 5001));
			stale.push(isStale());
		});
		await vi.advanceTimersByTimeAsync(5001);

		expect(stale).toEqual([false, true]);
	});

	it("logs how long each phase of a command took", async () => {
		queue.add("phased", async ({ endPhase }) => {
			await new Promise((resolve) => setTimeout(resolve, 20));
			endPhase("first");
			await new Promise((resolve) => setTimeout(resolve, 30));
			endPhase("second");
		});
		await vi.advanceTimersByTimeAsync(50);

		expect(mocks.log).toHaveBeenLastCalledWith(
			expect.stringMatching(/^command #\d+ finished after$/), "50 ms", { first: 20, second: 30 });
	});

	it("says when its last command finished, even one that failed", async () => {
		expect(queue.lastEndTime).toBe(0);

		queue.add("slow", async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
			throw new Error("boom");
		});
		await settle();
		expect(queue.lastEndTime).toBe(0);

		await vi.advanceTimersByTimeAsync(20);
		expect(queue.lastEndTime).toBe(Date.now());
	});
});
