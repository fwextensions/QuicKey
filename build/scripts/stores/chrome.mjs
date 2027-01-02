	// Chrome Web Store API v2, using a service account.
	// https://developer.chrome.com/docs/webstore/using-api
import { createSign } from "node:crypto";
import { defaultSleep, poll, request } from "./http.mjs";

const API = "https://chromewebstore.googleapis.com";
const TokenURL = "https://oauth2.googleapis.com/token";
const Scope = "https://www.googleapis.com/auth/chromewebstore";
const UploadTimeout = 5 * 60 * 1000;

const base64url = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function createChromeStore({
	publisherId,
	itemId,
	serviceAccount,
	fetch = globalThis.fetch,
	sleep = defaultSleep })
{
	const item = `publishers/${publisherId}/items/${itemId}`;
	let tokenPromise;

	async function fetchToken()
	{
		const issued = Math.floor(Date.now() / 1000);
		const unsigned = [
			base64url({ alg: "RS256", typ: "JWT" }),
			base64url({
				iss: serviceAccount.client_email,
				scope: Scope,
				aud: TokenURL,
				iat: issued,
				exp: issued + 3600,
			})
		].join(".");
		const signature = createSign("RSA-SHA256")
			.update(unsigned)
			.sign(serviceAccount.private_key, "base64url");
		const { body } = await request(fetch, TokenURL, {
			method: "POST",
			body: new URLSearchParams({
				grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
				assertion: `${unsigned}.${signature}`,
			}),
		});

		if (!body?.access_token) {
			throw new Error("Google didn't return an access token.");
		}

		return body.access_token;
	}

	async function call(
		path,
		{ headers, ...options } = {})
	{
			// the token lasts an hour, which is far longer than a submission
		tokenPromise ??= fetchToken();

		const { body } = await request(fetch, `${API}/${path}`, {
			...options,
			headers: { ...headers, Authorization: `Bearer ${await tokenPromise}` },
		});

		return body ?? {};
	}

	const status = () => call(`v2/${item}:fetchStatus`);

	async function upload(
		zip)
	{
		let { uploadState } = await call(`upload/v2/${item}:upload`, {
			method: "POST",
			headers: { "Content-Type": "application/zip" },
			body: zip,
			timeout: UploadTimeout,
		});

		if (uploadState === "IN_PROGRESS") {
			uploadState = await poll(async () => {
				const { lastAsyncUploadState: state } = await status();

				return state === "SUCCEEDED" || state === "FAILED" ? state : undefined;
			}, "Chrome to process the upload", { sleep });
		}

		if (uploadState !== "SUCCEEDED") {
			throw new Error(`Chrome didn't accept the upload (${uploadState}).`);
		}
	}

		// returns the state of the new submission
	async function publish({
		allowWarnings = false } = {})
	{
		const { state, warningInfo } = await call(`v2/${item}:publish`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				publishType: "DEFAULT_PUBLISH",
				blockOnWarnings: !allowWarnings,
			}),
		});

		if (state === "REJECTED" || state === "CANCELLED") {
			throw new Error(`Chrome didn't accept the submission (${state}).`);
		}

		const warnings = (warningInfo?.warnings ?? [])
			.map(({ reason, description }) => `${reason}: ${description}`);

		return [state ?? "submitted", ...warnings].join("; ");
	}

	return { upload, publish, status };
}
