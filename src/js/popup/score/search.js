import { MapCache } from "@/popup/score/MapCache";

const SyntaxPattern = /[\^$\\.*+?()[\]{}|]/g;
	// single chars get a case-insensitive regex only if they have another
	// case.  null is cached for the rest, so they fall through to indexOf().
const singleCharCache = new MapCache();
const multiCharCache = new MapCache(1000);
// TODO: this maxSize should maybe be Math.pow(2, 16) to match maxIterations, which is much larger

function createSingleCharRegex(
	char)
{
	return char.toLowerCase() !== char.toUpperCase()
		? createRegexCI(char)
		: null;
}

function createRegexCI(
	searchString)
{
	return new RegExp(searchString.replace(SyntaxPattern, "\\$&"), "i");
}

export function search(
	string,
	searchString)
{
	const regex = searchString.length === 1
		? singleCharCache.get(searchString, createSingleCharRegex)
		: multiCharCache.get(searchString, createRegexCI);

	if (regex) {
		return string.search(regex);
	} else {
			// if we don't have a regex, it means the query is a single-char
			// string that has no other case, so we can just use indexOf()
		return string.indexOf(searchString);
	}
}
