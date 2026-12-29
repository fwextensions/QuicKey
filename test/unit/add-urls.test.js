import { describe, it, expect } from "vitest";
import addURLs from "@/popup/data/add-urls";
import initTabs from "@/popup/data/init-tabs";
import scoreItems from "@/popup/score/score-items";


	// Yandex returns some tabs without a url, and Chrome's API leaves out the
	// title along with it when it hides a tab's details
describe("addURLs() with a tab that has no URL", () => {
	it("gives it an empty displayURL and leaves its url alone", () => {
		const tab = addURLs({ id: 1, title: "Tablo" });

		expect(tab.displayURL).toBe("");
		expect(tab.title).toBe("Tablo");
		expect(tab.url).toBeUndefined();
		expect(tab.unsuspendURL).toBeUndefined();
	});

	it("gives it a title to show when that's missing too", () => {
		expect(addURLs({ id: 1 }).title).toBe("Untitled");
	});

	it("leaves the title empty when there's a URL to show instead", () => {
		const tab = addURLs({ id: 1, url: "https://a.example.com/" });

		expect(tab.title).toBe("");
		expect(tab.displayURL).toBe("a.example.com/");
	});

	it("can be sorted and searched along with other tabs", async () => {
		const tabs = await initTabs(
			Promise.resolve([
				addURLs({ id: 1 }),
				addURLs({ id: 2, url: "https://b.example.com/", title: "Beta" }),
				addURLs({ id: 3 }),
			]),
			null,
			{}
		);

		expect(scoreItems(tabs, []).map(({ id }) => id)).toContain(1);
		expect(scoreItems(tabs, ["beta"])[0].id).toBe(2);
	});
});
