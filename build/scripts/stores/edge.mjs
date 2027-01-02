	// Microsoft Edge Add-ons API v1.1, whose paths still say v1.
	// https://learn.microsoft.com/en-us/microsoft-edge/extensions/update/api/addons-api-reference
import { defaultSleep, poll, request } from "./http.mjs";

const API = "https://api.addons.microsoftedge.microsoft.com/v1/products";
const UploadTimeout = 5 * 60 * 1000;

export function createEdgeStore({
	productId,
	clientId,
	apiKey,
	fetch = globalThis.fetch,
	sleep = defaultSleep })
{
	const submissions = `${API}/${productId}/submissions`;
	const auth = { Authorization: `ApiKey ${apiKey}`, "X-ClientID": clientId };

		// both calls only queue an operation, and report whether it worked
		// through a separate URL
	async function runOperation(
		url,
		description,
		{ headers, ...options })
	{
		const { headers: responseHeaders } = await request(fetch, url, {
			...options,
			method: "POST",
			headers: { ...headers, ...auth },
		});
			// this is documented as a bare ID, but allow for a full URL
		const operationId = responseHeaders.get("location")?.split("/").filter(Boolean).pop();

		if (!operationId) {
			throw new Error(`Edge didn't return an operation ID for ${description}.  ` +
				"Check Partner Center before trying again.");
		}

		const result = await poll(async () => {
			const { body } = await request(fetch, `${url}/operations/${operationId}`,
				{ headers: auth });

			return body?.status === "InProgress" ? undefined : body ?? {};
		}, `Edge to finish ${description}`, { sleep });

		if (result.status !== "Succeeded") {
			const details = [
				result.errorCode,
				result.message,
				result.errors?.length && JSON.stringify(result.errors)
			].filter(Boolean).join(": ");

			throw new Error(`Edge failed ${description}: ${details || "no details given"}`);
		}

		return result;
	}

	async function upload(
		zip)
	{
		await runOperation(`${submissions}/draft/package`, "the upload", {
			headers: { "Content-Type": "application/zip" },
			body: zip,
			timeout: UploadTimeout,
		});
	}

	async function publish()
	{
			// the body is for certification notes, which we don't send.  the docs
			// disagree on whether those are JSON or plain text.
		const { message } = await runOperation(submissions, "the submission", {
			headers: { "Content-Type": "application/json" },
			body: "{}",
		});

		return message ?? "submitted";
	}

	return { upload, publish };
}
