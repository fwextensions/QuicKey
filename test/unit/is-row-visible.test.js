import { describe, it, expect } from "vitest";
import isRowVisible from "@/popup/is-row-visible";

// At a 2.25x scale factor, the popup's list was found resting at scrollTop
// 0.444 -- one device pixel past the top -- with the virtualizer agreeing.
// Hovering the second row selected it, and scrollToIndex() wrote scrollTop
// again even though the row was in view, which shifted the list by a px or
// two.  The list now skips the scroll for a row that's already visible, and
// these cases pin down what counts as visible.

const list = (scrollTop) => ({ scrollTop, clientHeight: 450 });

describe("isRowVisible", () => {
	it("treats every row in a list scrolled to the top as visible", () => {
		for (let index = 0; index < 10; index++) {
			expect(isRowVisible(index, list(0))).toBe(true);
		}
	});

	it("treats the rows just outside the viewport as hidden", () => {
		expect(isRowVisible(10, list(0))).toBe(false);
		expect(isRowVisible(0, list(45))).toBe(false);
		expect(isRowVisible(11, list(45))).toBe(false);
	});

	it("ignores a device pixel of rounding at a fractional scale factor", () => {
			// the state from the repro, and the offsets Chrome landed on when
			// scrolling to rows 10 and 11 at 2.25x
		expect(isRowVisible(0, list(0.4444444477558136))).toBe(true);
		expect(isRowVisible(1, list(0.4444444477558136))).toBe(true);
		expect(isRowVisible(9, list(0.4444444477558136))).toBe(true);
		expect(isRowVisible(1, list(44.88888931274414))).toBe(true);
		expect(isRowVisible(10, list(44.88888931274414))).toBe(true);
		expect(isRowVisible(2, list(90.22222137451172))).toBe(true);
		expect(isRowVisible(11, list(90.22222137451172))).toBe(true);
	});

	it("still scrolls to a row that's more than a pixel out of view", () => {
		expect(isRowVisible(0, list(2))).toBe(false);
		expect(isRowVisible(9, list(-2))).toBe(false);
	});

	it("treats every row as hidden in a list that hasn't been laid out", () => {
		expect(isRowVisible(0, { scrollTop: 0, clientHeight: 0 })).toBe(false);
	});
});
