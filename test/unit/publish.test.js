import { generateKeyPairSync, createVerify } from "node:crypto";
import fs from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi } from "vitest";
import {
	addSubmission,
	checkChromeStatus,
	checkEdgeKey,
	checkRelease,
	ChromeItemID,
	compareVersions,
	parseArgs,
	permissionChanges,
	submitAll
} from "../../build/scripts/publish.mjs";
import { createChromeStore } from "../../build/scripts/stores/chrome.mjs";
import { createEdgeStore } from "../../build/scripts/stores/edge.mjs";


const sleep = () => Promise.resolve();
const zip = Buffer.from("zip");

const json = (body, status = 200, headers = {}) =>
	new Response(body === null ? null : JSON.stringify(body), { status, headers });

	// answers each request with the next response, and fails on any extras
function fakeFetch(
	...responses)
{
	return vi.fn(async () => {
		const response = responses.shift();

		if (!response) {
			throw new Error("unexpected request");
		}

		if (response instanceof Error) {
			throw response;
		}

		return response;
	});
}

const requests = (fetch) => fetch.mock.calls.map(([url, { method = "GET" }]) => `${method} ${url}`);


describe("Chrome store", () => {
	const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
	const item = "publishers/pub/items/ext";
	const api = "https://chromewebstore.googleapis.com";
	const token = () => json({ access_token: "token" });
	const create = (fetch) => createChromeStore({
		publisherId: "pub",
		itemId: "ext",
		serviceAccount: {
			client_email: "bot@example.com",
			private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
		},
		fetch,
		sleep,
	});

	it("signs a token request and reuses the token", async () => {
		const fetch = fakeFetch(token(), json({}), json({}));
		const store = create(fetch);

		await store.status();
		await store.status();

		const [url, { body }] = fetch.mock.calls[0];
		const [header, claims, signature] = body.get("assertion").split(".");

		expect(url).toBe("https://oauth2.googleapis.com/token");
		expect(JSON.parse(Buffer.from(claims, "base64url"))).toMatchObject({
			iss: "bot@example.com",
			scope: "https://www.googleapis.com/auth/chromewebstore",
			aud: url,
		});
		expect(createVerify("RSA-SHA256").update(`${header}.${claims}`)
			.verify(publicKey, signature, "base64url")).toBe(true);
		expect(fetch).toHaveBeenCalledTimes(3);
		expect(fetch.mock.calls[2][1].headers.Authorization).toBe("Bearer token");
	});

	it("waits for an upload that's still being processed", async () => {
		const fetch = fakeFetch(token(), json({ uploadState: "IN_PROGRESS" }),
			json({ lastAsyncUploadState: "IN_PROGRESS" }), json({}, 503),
			json({ lastAsyncUploadState: "SUCCEEDED" }));

		await create(fetch).upload(zip);

		expect(requests(fetch).slice(1)).toEqual([
			`POST ${api}/upload/v2/${item}:upload`,
			...Array(3).fill(`GET ${api}/v2/${item}:fetchStatus`)
		]);
		expect(fetch.mock.calls[1][1].body).toBe(zip);
	});

	it("rejects when the upload fails", async () => {
		await expect(create(fakeFetch(token(), json({ uploadState: "FAILED" }))).upload(zip))
			.rejects.toThrow("FAILED");
	});

	it("blocks on warnings unless they're allowed", async () => {
		const fetch = fakeFetch(token(), json({ state: "PENDING_REVIEW" }), json({
			state: "PENDING_REVIEW",
			warningInfo: { warnings: [{ reason: "R", description: "D" }] }
		}));
		const store = create(fetch);

		expect(await store.publish()).toBe("PENDING_REVIEW");
		expect(await store.publish({ allowWarnings: true })).toBe("PENDING_REVIEW; R: D");
		expect(fetch.mock.calls.slice(1).map(([, { body }]) => JSON.parse(body))).toEqual([
			{ publishType: "DEFAULT_PUBLISH", blockOnWarnings: true },
			{ publishType: "DEFAULT_PUBLISH", blockOnWarnings: false }
		]);
	});

	it("never repeats a failed publish", async () => {
		const fetch = fakeFetch(token(), json({ error: "busy" }, 503));

		await expect(create(fetch).publish()).rejects.toThrow("503");
		expect(fetch).toHaveBeenCalledTimes(2);
	});
});


describe("Edge store", () => {
	const base = "https://api.addons.microsoftedge.microsoft.com/v1/products/prod/submissions";
	const accepted = (location = "op") => json(null, 202, { Location: location });
	const create = (fetch) => createEdgeStore({
		productId: "prod", clientId: "client", apiKey: "secret-key", fetch, sleep
	});

	it("uploads and waits for the operation, whichever success code is used", async () => {
		const fetch = fakeFetch(accepted(), json({ status: "InProgress" }, 202),
			json({ status: "Succeeded" }));

		await create(fetch).upload(zip);

		expect(requests(fetch)).toEqual([
			`POST ${base}/draft/package`,
			...Array(2).fill(`GET ${base}/draft/package/operations/op`)
		]);

		for (const [, { headers }] of fetch.mock.calls) {
			expect(headers).toMatchObject({
				Authorization: "ApiKey secret-key", "X-ClientID": "client"
			});
		}
	});

	it("accepts a full URL as the operation's location", async () => {
		const fetch = fakeFetch(accepted(`${base}/operations/op2`),
			json({ status: "Succeeded", message: "created" }));

		expect(await create(fetch).publish()).toBe("created");
		expect(requests(fetch)[1]).toBe(`GET ${base}/operations/op2`);
	});

	it("reports why a submission failed", async () => {
		await expect(create(fakeFetch(accepted(), json({
			status: "Failed", errorCode: "InProgressSubmission", message: "in review"
		}))).publish()).rejects.toThrow("InProgressSubmission: in review");
	});

	it("treats a response with no status as a failure", async () => {
		await expect(create(fakeFetch(accepted(), json({ id: "1", message: "oops" }))).publish())
			.rejects.toThrow("oops");
	});

	it("fails without an operation ID", async () => {
		await expect(create(fakeFetch(json(null, 202))).publish())
			.rejects.toThrow("operation ID");
	});

	it("gives up eventually, and keeps the key out of the error", async () => {
		const fetch = vi.fn(async (url, { method }) =>
			method === "POST" ? accepted() : json({ error: "down" }, 500));
		const error = await create(fetch).upload(zip).catch((e) => e);

		expect(error.message).toContain("Timed out");
		expect(error.message).toContain("500");
		expect(error.message).not.toContain("secret-key");
	});
});


describe("parseArgs", () => {
	it("defaults to both stores", () => {
		expect(parseArgs(["submit", "2.5.8"])).toMatchObject({
			command: "submit", version: "2.5.8", stores: ["chrome", "edge"], yes: false
		});
		expect(parseArgs(["submit", "2.5.8", "edge", "--yes"])).toMatchObject({
			stores: ["edge"], yes: true
		});
	});

	it.each([
		[[]],
		[["submit"]],
		[["submit", "edge"]],
		[["submit", "2.5.8", "egde"]],
		[["submit", "2.5.8", "toString"]],
		[["submit", "2.5.8", "--store"]],
		[["status", "2.5.8"]],
	])("rejects %j", (args) => {
		expect(() => parseArgs(args)).toThrow("Usage");
	});
});


describe("checks", () => {
	const manifest = { name: "QuicKey", short_name: "QuicKey", version: "2.5.8", permissions: ["tabs"] };
	const release = {
		version: "2.5.8",
		manifest,
		releaseNotes: "# Release history\r\n\r\n## 2.5.8 - 2027-01-02\r\n",
		previous: { tag: "v2.5.7", manifest },
	};

	it("uses the same Chrome ID as the extension", () => {
		const constants = fs.readFileSync(
			resolve(import.meta.dirname, "../../src/js/background/constants.js"), "utf8");

		expect(constants).toContain(`ChromeStoreID = "${ChromeItemID}"`);
	});

	it("compares versions numerically", () => {
		expect(compareVersions("2.5.10", "2.5.9")).toBeGreaterThan(0);
		expect(compareVersions("2.5", "2.5.0")).toBe(0);
	});

	it("passes a good release", () => {
		expect(checkRelease(release)).toEqual([]);
	});

	it("finds the wrong version, a dev build, missing notes and a missing tag", () => {
		const problems = checkRelease({
			version: "2.5.8",
			manifest: { ...manifest, name: "QuicKey DEV", version: "3.0.0" },
			releaseNotes: "## 2.5.80 - 2027-01-02",
		});

		expect(problems).toHaveLength(4);
	});

	it("stops for permission changes until they've been reviewed", () => {
		const changed = {
			...release,
			manifest: {
				...manifest, permissions: ["history"], content_scripts: [{ matches: ["<all_urls>"] }]
			}
		};

		expect(permissionChanges(manifest, changed.manifest)).toEqual([
			"added permissions: history",
			"added content_scripts: <all_urls>",
			"removed permissions: tabs"
		]);
		expect(checkRelease(changed)).toHaveLength(1);
		expect(checkRelease({ ...changed, permissionsReviewed: true })).toEqual([]);
	});

	it("stops for a pending Chrome review or an already published version", () => {
		const published = (crxVersion) => ({
			publishedItemRevisionStatus: { state: "PUBLISHED", distributionChannels: [{ crxVersion }] }
		});

		expect(checkChromeStatus(published("2.5.7"), "2.5.8")).toEqual([]);
		expect(checkChromeStatus(published("2.5.8"), "2.5.8")).toHaveLength(1);
		expect(checkChromeStatus({ submittedItemRevisionStatus: { state: "PENDING_REVIEW" } }, "2.5.8"))
			.toHaveLength(1);
		expect(checkChromeStatus({ submittedItemRevisionStatus: { state: "REJECTED" } }, "2.5.8"))
			.toEqual([]);
	});

	it("checks when the Edge key expires", () => {
		const now = Date.parse("2027-01-01");

		expect(checkEdgeKey("2027-03-01", now)).toEqual({});
		expect(checkEdgeKey("2027-01-10", now).warning).toContain("9 day");
		expect(checkEdgeKey("2027-01-01", now).problem).toContain("expired");
		expect(checkEdgeKey(undefined, now).problem).toContain("YYYY-MM-DD");
	});
});


describe("addSubmission", () => {
	const log = "# Releases\n\n- 2.5.7: \n  - submitted: Edge 2026-12-31 5:00pm\n\n- 2.5.6: \n  - released: x\n";

	it("adds to an existing entry", () => {
		expect(addSubmission(log, "2.5.7", "chrome", new Date(2027, 0, 2, 0, 5)))
			.toBe(log.replace("5:00pm\n", "5:00pm\n  - submitted: Chrome 2027-01-02 12:05am\n"));
	});

	it("puts a new entry first", () => {
		expect(addSubmission(log, "2.5.8", "edge", new Date(2027, 0, 2, 13, 30)))
			.toBe(log.replace("- 2.5.7", "- 2.5.8: \n  - submitted: Edge 2027-01-02 1:30pm\n\n- 2.5.7"));
	});
});


describe("submitAll", () => {
	it("still submits to one store when the other fails", async () => {
		const onSubmitted = vi.fn();
		const chrome = { upload: vi.fn().mockRejectedValue(new Error("nope")), publish: vi.fn() };
		const edge = { upload: vi.fn(), publish: vi.fn().mockResolvedValue("created") };
		const log = vi.fn();

		expect(await submitAll({ stores: { chrome, edge }, zip, onSubmitted, log })).toBe(false);
		expect(chrome.publish).not.toHaveBeenCalled();
		expect(edge.upload).toHaveBeenCalledWith(zip);
		expect(onSubmitted.mock.calls).toEqual([["edge"]]);
		expect(log.mock.calls.flat().join("\n")).toContain("Chrome: FAILED during the upload.  nope");
	});
});
