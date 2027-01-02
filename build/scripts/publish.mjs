	// submits an already-built release zip to the Chrome and Edge stores.
	//
	// usage: node build/scripts/publish.mjs check|submit <version> [chrome] [edge]
	//   [--yes] [--permissions-reviewed] [--allow-warnings]
	//        node build/scripts/publish.mjs status
	//
	// the stores are positional, rather than a --store option, because npm and
	// PowerShell can both swallow options when this is run via npm run.  losing
	// an option here only ever makes the script stricter.
	//
	// this never builds anything.  the zip in release/ is the one that gets
	// submitted and attached to the GitHub release.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import AdmZip from "adm-zip";
import { createChromeStore } from "./stores/chrome.mjs";
import { createEdgeStore } from "./stores/edge.mjs";

export const ChromeItemID = "ldlghkoiihaelfnggonhjnfiabmaficg";

const StoreNames = { chrome: "Chrome", edge: "Edge" };
const Flags = ["--yes", "--permissions-reviewed", "--allow-warnings"];
const KeyWarningDays = 14;
const DayMS = 24 * 60 * 60 * 1000;
const Usage = `Usage:
  npm run release:check -- <version> [chrome] [edge]
  npm run release:submit -- <version> [chrome] [edge] [${Flags.join("] [")}]
  npm run release:status`;

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export function parseArgs(
	args)
{
	const [command, ...rest] = args;
	const flags = rest.filter((arg) => arg.startsWith("-"));
	const [version, ...stores] = rest.filter((arg) => !arg.startsWith("-"));
	const unknown = [
		...flags.filter((flag) => !Flags.includes(flag)),
		...stores.filter((store) => !Object.hasOwn(StoreNames, store))
	];

	if (!["check", "submit", "status"].includes(command)) {
		throw new Error(Usage);
	}

	if (unknown.length) {
		throw new Error(`Unknown arguments: ${unknown.join(", ")}\n${Usage}`);
	}

	if (command === "status" ? rest.length : !/^\d+(\.\d+){1,3}$/.test(version ?? "")) {
		throw new Error(Usage);
	}

	return {
		command,
		version,
		stores: stores.length ? [...new Set(stores)] : Object.keys(StoreNames),
		yes: flags.includes("--yes"),
		permissionsReviewed: flags.includes("--permissions-reviewed"),
		allowWarnings: flags.includes("--allow-warnings"),
	};
}

export function compareVersions(
	a,
	b)
{
	const aParts = a.split(".").map(Number);
	const bParts = b.split(".").map(Number);

	for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
		const difference = (aParts[i] ?? 0) - (bParts[i] ?? 0);

		if (difference) {
			return difference;
		}
	}

	return 0;
}

	// everything that could need a new justification in the stores' dashboards
function accessList(
	manifest)
{
	const keys = ["permissions", "optional_permissions", "host_permissions",
		"optional_host_permissions"];

	return [
		...keys.flatMap((key) => (manifest[key] ?? []).map((value) => `${key}: ${value}`)),
		...(manifest.content_scripts ?? []).flatMap(({ matches = [] }) =>
			matches.map((match) => `content_scripts: ${match}`))
	];
}

export function permissionChanges(
	oldManifest,
	newManifest)
{
	const before = new Set(accessList(oldManifest));
	const after = new Set(accessList(newManifest));

	return [
		...[...after].filter((item) => !before.has(item)).map((item) => `added ${item}`),
		...[...before].filter((item) => !after.has(item)).map((item) => `removed ${item}`)
	];
}

	// returns a list of problems with the zip itself, whichever store it's for
export function checkRelease({
	version,
	manifest,
	releaseNotes,
	previous,
	permissionsReviewed })
{
	const problems = [];

	if (manifest.version !== version) {
		problems.push(`The zip's manifest is version ${manifest.version}, not ${version}.`);
	}

	if (/\bDEV\b/.test(`${manifest.name} ${manifest.short_name}`)) {
		problems.push("The zip holds a development build.");
	}

	if (!releaseNotes.split(/\r?\n/).some((line) => line.startsWith(`## ${version} - `))) {
		problems.push(`docs/releases/index.md has no section for ${version}.`);
	}

	if (!previous) {
		problems.push("There's no earlier release tag to compare permissions with.  " +
			"Try git fetch --tags.");
	} else if (!permissionsReviewed) {
		const changes = permissionChanges(previous.manifest, manifest);

		if (changes.length) {
			problems.push(`Permissions changed since ${previous.tag}: ${changes.join(", ")}.  ` +
				"Update the justifications in the dashboards, then pass --permissions-reviewed.");
		}
	}

	return problems;
}

export function checkChromeStatus(
	status,
	version)
{
	const problems = [];
	const submitted = status.submittedItemRevisionStatus?.state;
	const published = status.publishedItemRevisionStatus?.distributionChannels
		?.map(({ crxVersion }) => crxVersion)
		.filter(Boolean) ?? [];

	if (submitted === "PENDING_REVIEW" || submitted === "STAGED") {
		problems.push(`Chrome already has a submission that's ${submitted}.  ` +
			"Wait for it, or cancel it in the Developer Dashboard.");
	}

	if (published.some((current) => compareVersions(current, version) >= 0)) {
		problems.push(`Chrome has already published ${published.join(", ")}.`);
	}

	if (status.takenDown) {
		problems.push("Chrome has taken the extension down.  See the Developer Dashboard.");
	}

	return problems;
}

export function checkEdgeKey(
	expires,
	now = Date.now())
{
	const time = /^\d{4}-\d\d-\d\d$/.test(expires ?? "") ? Date.parse(expires) : NaN;

	if (Number.isNaN(time)) {
		return { problem: "edge.apiKeyExpires in keys/stores.json should be a YYYY-MM-DD date." };
	}

	const days = Math.ceil((time - now) / DayMS);

	if (days <= 0) {
		return { problem: `The Edge API key expired on ${expires}.  Create one in Partner Center.` };
	}

	return days <= KeyWarningDays
		? { warning: `The Edge API key expires in ${days} day(s), on ${expires}.` }
		: {};
}

	// matches the format of the entries that were added by hand
export function addSubmission(
	log,
	version,
	store,
	date)
{
	const pad = (number) => String(number).padStart(2, "0");
	const hours = date.getHours();
	const time = `${hours % 12 || 12}:${pad(date.getMinutes())}${hours < 12 ? "am" : "pm"}`;
	const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
	const entry = `  - submitted: ${StoreNames[store]} ${day} ${time}`;
	const lines = log.split("\n");
	const start = lines.findIndex((line) => line.trimEnd() === `- ${version}:`);

	if (start >= 0) {
		let end = start + 1;

		while (lines[end]?.startsWith("  ")) {
			end++;
		}

		lines.splice(end, 0, entry);
	} else {
		const first = lines.findIndex((line) => line.startsWith("- "));

		lines.splice(first < 0 ? lines.length : first, 0, `- ${version}: `, entry, "");
	}

	return lines.join("\n");
}

	// one store failing doesn't stop the other, and nothing here is retried,
	// since a submission that seems to have failed may still have gone through
export async function submitAll({
	stores,
	zip,
	allowWarnings,
	onSubmitted,
	log = console.log })
{
	const results = await Promise.all(Object.entries(stores).map(async ([name, store]) => {
		const label = StoreNames[name];
		let uploaded = false;

		try {
			log(`${label}: uploading`);
			await store.upload(zip);
			uploaded = true;
			log(`${label}: uploaded, submitting for review`);
			log(`${label}: ${await store.publish({ allowWarnings })}`);
		} catch (error) {
			log(`${label}: FAILED ${uploaded ? "after" : "during"} the upload.  ${error.message}`);

			return false;
		}

		onSubmitted(name);

		return true;
	}));

	return results.every(Boolean);
}

function git(
	...args)
{
	return execFileSync("git", args, { cwd: rootDir, encoding: "utf8" });
}

function previousRelease(
	version)
{
	const [tag] = git("tag", "--list", "v*").split(/\r?\n/)
		.filter((name) => /^v\d+(\.\d+)+$/.test(name)
			&& compareVersions(name.slice(1), version) < 0)
		.sort((a, b) => compareVersions(b.slice(1), a.slice(1)));

	return tag && { tag, manifest: JSON.parse(git("show", `${tag}:src/manifest.json`)) };
}

function readKeyFile(
	name)
{
	const path = `keys/${name}`;

	try {
			// this fails for files that are tracked, as well as ones not ignored
		git("check-ignore", "-q", path);
	} catch {
		throw new Error(`${path} isn't ignored by git.  Add /keys to .git/info/exclude.`);
	}

	try {
		return JSON.parse(fs.readFileSync(join(rootDir, path), "utf8"));
	} catch (error) {
			// JSON errors can quote the file, which holds credentials
		throw new Error(error.code === "ENOENT"
			? `${path} doesn't exist.  See .plans/store-publishing.md.`
			: `${path} couldn't be read as JSON.`);
	}
}

function requireFields(
	object,
	fields,
	source)
{
	const missing = fields.filter((field) => !object?.[field]);

	if (missing.length) {
		throw new Error(`${source} is missing ${missing.join(", ")}.`);
	}

	return object;
}

const storeFactories = {
	chrome()
	{
		const { publisherId } = requireFields(readKeyFile("stores.json").chrome,
			["publisherId"], "chrome in keys/stores.json");
		const serviceAccount = requireFields(readKeyFile("chrome-service-account.json"),
			["client_email", "private_key"], "keys/chrome-service-account.json");

		return createChromeStore({ publisherId, itemId: ChromeItemID, serviceAccount });
	},
	edge()
	{
		const config = requireFields(readKeyFile("stores.json").edge,
			["productId", "clientId", "apiKey"], "edge in keys/stores.json");
		const { problem, warning } = checkEdgeKey(config.apiKeyExpires);

		if (problem) {
			throw new Error(problem);
		}

		if (warning) {
			console.warn(`Warning: ${warning}`);
		}

		return createEdgeStore(config);
	}
};

async function prepare({
	version,
	stores: names,
	permissionsReviewed })
{
	const zipPath = join(rootDir, `release/${version}/QuicKey.zip`);

	if (!fs.existsSync(zipPath)) {
		throw new Error(`${zipPath} doesn't exist.  Run npm run build:release first.`);
	}

		// read the zip once, so that what's checked is what's uploaded
	const zip = fs.readFileSync(zipPath);
	const manifest = JSON.parse(new AdmZip(zip).readAsText("manifest.json"));
	const problems = checkRelease({
		version,
		manifest,
		releaseNotes: fs.readFileSync(join(rootDir, "docs/releases/index.md"), "utf8"),
		previous: previousRelease(version),
		permissionsReviewed,
	});
	const stores = {};

	for (const name of names) {
		try {
			stores[name] = storeFactories[name]();

			if (name === "chrome") {
				problems.push(...checkChromeStatus(await stores.chrome.status(), version));
			}
		} catch (error) {
			problems.push(`${StoreNames[name]}: ${error.message}`);
		}
	}

	console.log(`Zip:     ${zipPath}`);
	console.log(`Version: ${manifest.version}`);
	console.log(`SHA-256: ${createHash("sha256").update(zip).digest("hex")}`);
	console.log(`Stores:  ${names.map((name) => StoreNames[name]).join(", ")}`);

	return { zip, stores, problems };
}

async function confirm()
{
	if (!process.stdin.isTTY) {
		throw new Error("Can't ask for confirmation here.  Pass --yes to submit without it.");
	}

	const readline = createInterface({ input: process.stdin, output: process.stdout });
	const answer = await readline.question("Submit this zip for review?  (y/N) ");

	readline.close();

	return /^y(es)?$/i.test(answer.trim());
}

function recordSubmission(
	version,
	store)
{
	const path = join(rootDir, ".plans/releases.md");

	try {
		fs.writeFileSync(path,
			addSubmission(fs.readFileSync(path, "utf8"), version, store, new Date()));
	} catch (error) {
			// the submission went through, so this shouldn't look like it didn't
		console.warn(`${StoreNames[store]}: submitted, but .plans/releases.md ` +
			`couldn't be updated: ${error.message}`);
	}
}

function describeRevision(
	revision)
{
	if (!revision) {
		return "none";
	}

	const channels = (revision.distributionChannels ?? [])
		.map(({ crxVersion, deployPercentage }) => `${crxVersion} at ${deployPercentage ?? 100}%`);

	return [revision.state, ...channels].join(", ");
}

async function showStatus()
{
		// Edge has no call for this, so say so first, in case Chrome's fails
	console.log("Edge: its API can't report review progress, so check Partner Center:\n" +
		"  https://partner.microsoft.com/dashboard/microsoftedge/overview");

	const status = await storeFactories.chrome().status();

	console.log(`Chrome published: ${describeRevision(status.publishedItemRevisionStatus)}`);
	console.log(`Chrome submitted: ${describeRevision(status.submittedItemRevisionStatus)}`);

	if (status.warned || status.takenDown) {
		console.log(`Chrome: the extension has been ${status.takenDown ? "taken down" : "warned"}.`);
	}
}

async function main()
{
	const options = parseArgs(process.argv.slice(2));

	if (options.command === "status") {
		return showStatus();
	}

	const { zip, stores, problems } = await prepare(options);

	if (problems.length) {
		throw new Error(`Not ready to submit:\n${problems.map((text) => `  - ${text}`).join("\n")}`);
	}

	console.log("All checks passed.");

	if (options.command === "check") {
		return;
	}

	if (!options.yes && !await confirm()) {
		console.log("Nothing was submitted.");

		return;
	}

	const succeeded = await submitAll({
		stores,
		zip,
		allowWarnings: options.allowWarnings,
		onSubmitted: (store) => recordSubmission(options.version, store),
	});

	if (!succeeded) {
		process.exitCode = 1;
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().catch((error) => {
		console.error(error.message);
		process.exitCode = 1;
	});
}
