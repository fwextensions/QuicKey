import { describe, it, expect } from "vitest";
import createPointerTracker from "@/popup/pointer-tracker";


	// the results list selects the row under the mouse on mousemove, but the
	// browser sends that event for more than the mouse moving.  on macOS,
	// navigating recents with the popup got stuck when the pointer sat where the
	// popup opens: each step brought the popup forward under the still pointer,
	// which sent a mousemove, which moved the selection back to that row.
describe("pointer tracker", () => {
	const at = (screenX, screenY) => ({ screenX, screenY });

	it("doesn't count the first event, which only says where the pointer is", () => {
		const pointer = createPointerTracker();

		expect(pointer.hasMoved(at(400, 300))).toBe(false);
	});

	it("doesn't count events from a pointer that hasn't moved", () => {
		const pointer = createPointerTracker();

		pointer.hasMoved(at(400, 300));

			// the popup comes forward under the pointer on each recents step
		expect(pointer.hasMoved(at(400, 300))).toBe(false);
		expect(pointer.hasMoved(at(400, 300))).toBe(false);
		expect(pointer.hasMoved(at(400, 300))).toBe(false);
	});

	it("counts a pointer that moved in either direction", () => {
		const pointer = createPointerTracker();

		pointer.hasMoved(at(400, 300));

		expect(pointer.hasMoved(at(400, 345))).toBe(true);
		expect(pointer.hasMoved(at(380, 345))).toBe(true);
		expect(pointer.hasMoved(at(380, 345))).toBe(false);
	});

	it("ignores a pixel of rounding, but lets a slow drag add up", () => {
		const pointer = createPointerTracker();

		pointer.hasMoved(at(400, 300));

		expect(pointer.hasMoved(at(401, 300))).toBe(false);
		expect(pointer.hasMoved(at(400, 299))).toBe(false);
			// one pixel at a time, measured from the last counted position
		expect(pointer.hasMoved(at(401, 300))).toBe(false);
		expect(pointer.hasMoved(at(402, 300))).toBe(true);
		expect(pointer.hasMoved(at(403, 300))).toBe(false);
		expect(pointer.hasMoved(at(404, 300))).toBe(true);
	});

	it("starts over after a reset, so showing the popup under the pointer isn't a move", () => {
		const pointer = createPointerTracker();

		pointer.hasMoved(at(400, 300));

			// the popup was hidden, the mouse went elsewhere, and the popup is
			// shown again with the pointer over a different row
		pointer.reset();

		expect(pointer.hasMoved(at(900, 620))).toBe(false);
		expect(pointer.hasMoved(at(900, 620))).toBe(false);
		expect(pointer.hasMoved(at(900, 665))).toBe(true);
	});
});
