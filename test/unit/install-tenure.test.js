import { describe, it, expect } from "vitest";
import { getInstallDate, getInstallWeek } from "@/lib/install-tenure";


describe("getInstallDate", () => {
	it("returns the install day in UTC", () => {
		expect(getInstallDate(Date.UTC(2026, 10, 26, 0))).toBe("2026-11-26");
		expect(getInstallDate(Date.UTC(2026, 10, 26, 23, 59))).toBe("2026-11-26");
		expect(getInstallDate(Date.UTC(2027, 0, 1, 12))).toBe("2027-01-01");
	});
});


describe("getInstallWeek", () => {
	it("returns the Monday of the install week in UTC", () => {
			// Mon Nov 23 2026 through Sun Nov 29 2026
		expect(getInstallWeek(Date.UTC(2026, 10, 23, 0))).toBe("2026-11-23");
		expect(getInstallWeek(Date.UTC(2026, 10, 26, 12))).toBe("2026-11-23");
		expect(getInstallWeek(Date.UTC(2026, 10, 29, 23, 59))).toBe("2026-11-23");
		expect(getInstallWeek(Date.UTC(2026, 10, 30, 0))).toBe("2026-11-30");
	});

	it("crosses month and year boundaries", () => {
			// Fri Jan 1 2027 is in the week of Mon Dec 28 2026
		expect(getInstallWeek(Date.UTC(2027, 0, 1))).toBe("2026-12-28");
	});
});
