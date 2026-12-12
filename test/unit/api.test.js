import { describe, it, expect, vi } from "vitest";
import { createApiDispatcher } from "@/shared/api";


describe("createApiDispatcher", () => {
	it("calls the method a message names, with the rest of the message as its payload", () => {
		const api = { greet: vi.fn(({ name }) => `hi ${name}`) };
		const dispatch = createApiDispatcher(api);

		expect(dispatch({ message: "greet", name: "Q" })).toBe("hi Q");
		expect(api.greet).toHaveBeenCalledExactlyOnceWith({ name: "Q" });
	});

	it("ignores messages that don't name one of the api's own methods", () => {
		const dispatch = createApiDispatcher({ greet: vi.fn() });

		expect(dispatch({ message: "toString" })).toBeUndefined();
		expect(dispatch("closedByEsc")).toBeUndefined();
		expect(dispatch()).toBeUndefined();
	});
});
