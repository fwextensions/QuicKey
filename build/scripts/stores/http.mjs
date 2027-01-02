	// helpers shared by the store modules.  error messages include the URL and
	// the store's response, but never the request headers or body, since those
	// hold the credentials.
const RequestTimeout = 30 * 1000;
const PollInterval = 5 * 1000;
const PollTimeout = 10 * 60 * 1000;

export const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function request(
	fetch,
	url,
	{ timeout = RequestTimeout, ...options } = {})
{
	const label = `${options.method ?? "GET"} ${url}`;
	let response;
	let text;

	try {
		response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeout) });
		text = await response.text();
	} catch (error) {
		throw Object.assign(
			new Error(`${label} failed: ${error.cause?.message ?? error.message}`),
			{ retryable: true }
		);
	}

	let body = null;

	try {
		body = text ? JSON.parse(text) : null;
	} catch {
			// leave the body null.  error pages can be HTML, and the text is
			// included in the message below.
	}

	if (!response.ok) {
		throw Object.assign(
			new Error(`${label} returned ${response.status}: ${text.slice(0, 2000)}`),
			{
				status: response.status,
				retryable: response.status === 429 || response.status >= 500
			}
		);
	}

	return { body, headers: response.headers };
}

	// call check() until it returns something other than undefined.  only pass
	// functions that read from the store, since failed calls get repeated.
export async function poll(
	check,
	description,
	{ sleep = defaultSleep, interval = PollInterval, timeout = PollTimeout } = {})
{
	let lastError;

	for (let waited = 0; waited < timeout; waited += interval) {
		await sleep(interval);

		try {
			const result = await check();

			if (result !== undefined) {
				return result;
			}

			lastError = undefined;
		} catch (error) {
			if (!error.retryable) {
				throw error;
			}

			lastError = error;
		}
	}

	throw new Error(`Timed out waiting for ${description}.  Check the store's dashboard ` +
		`before trying again.${lastError ? `  Last error: ${lastError.message}` : ""}`);
}
