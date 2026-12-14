const CharPattern = /./g;
	// use a NUL character to replace the matches so nothing in subsequent query
	// tokens will match an existing match
const ReplacementChar = "\x00";


const numerically = (a, b) => a - b;
const byLengthThenText = (a, b) => b.length - a.length || compareText(a, b);
	// with more tokens than this, there are too many orders to try them all
const MaxPermutedTokens = 4;


function compareText(
	a,
	b)
{
	const lowerA = a.toLocaleLowerCase();
	const lowerB = b.toLocaleLowerCase();

	return lowerA < lowerB ? -1 : lowerA > lowerB ? 1 : a < b ? -1 : a > b ? 1 : 0;
}


function* otherOrders(
	tokens,
	prefix = [],
	isFirst = { value: true })
{
	if (!tokens.length) {
			// the first order generated is the one the tokens came in
		if (!isFirst.value) {
			yield prefix;
		}

		isFirst.value = false;
	}

	for (let i = 0; i < tokens.length; i++) {
		yield* otherOrders([...tokens.slice(0, i), ...tokens.slice(i + 1)], [...prefix, tokens[i]], isFirst);
	}
}


function replaceMatches(
	string,
	matches)
{
	const start = matches[0];
	const end = matches[matches.length - 1];
	const replacementSection = string.slice(start, end + 1);
	const indexes = [...matches];
	let nextIndex = indexes.shift();

	return string.slice(0, start) +
		replacementSection.replace(CharPattern, (char, i) => {
			if (start + i === nextIndex) {
				nextIndex = indexes.shift();

				return ReplacementChar;
			} else {
				return char;
			}
		}) +
		string.slice(end + 1);
}


function sumScores(
	tokenScores)
{
	let total = 0;

	for (const score of tokenScores) {
		if (!score) {
			return 0;
		}

		total += score;
	}

	return total;
}



export default function(
	score,
	searchKeyInfo)
{
		// force keyNames to be an array
	const keys = [].concat(searchKeyInfo || "string").map(key =>
		typeof key != "object"
			? { key, score }
			: key
	);
	const defaultKeyName = keys[0].key;


		// order items by score, then by the most recent visit, then by each
		// keyed string in turn, so that items with equal scores always end
		// up in the same order, however the array was ordered coming in
	function compareScoredStrings(
		a,
		b)
	{
		let result = b.score - a.score || (b.lastVisit || 0) - (a.lastVisit || 0);

		for (let i = 0; !result && i < keys.length; i++) {
			result = compareText(a[keys[i].key] ?? "", b[keys[i].key] ?? "");
		}

		return result;
	}


	function initItems(
		items)
	{
		if (items.length && !items[0].scores) {
			items.forEach(function(item) {
				item.score = 0;
				item.scores = {};
				item.hitMasks = {};

				keys.forEach(({key}) => {
					item.scores[key] = 0;
					item.hitMasks[key] = [];
				});
			});
		}
	}


	function scoreSingleToken(
		items,
		query)
	{
		for (const item of items) {
				// find the highest score for each keyed string on this item
			item.score = keys.reduce((currentScore, {key, score}) => {
				const hitMask = [];
				const string = item[key];
					// score empty strings as 0
				const newScore = string
					? score(string, query, hitMask) * (item.recentBoost || 1)
					: 0;

				item.scores[key] = newScore;
				item.hitMasks[key] = hitMask;

				return Math.max(currentScore, newScore);
			}, 0);
		}
	}


	function matchesEachToken(
		item,
		tokens)
	{
		return tokens.every((token) =>
			keys.some(({key, score}) => item[key] && score(item[key], token, [])));
	}


	function scoreTokens(
		item,
		tokens)
	{
			// init the array with 0 for each token, so we don't have to
			// handle missing scores in Math.max() below
		const tokenScores = new Array(tokens.length).fill(0);

		for (const { key, score } of keys) {
			const hitMask = [];
			let string = item[key];
			let keyScore = 0;

				// empty strings will get a score of 0
			if (string) {
				for (let i = 0, len = tokens.length; i < len; i++) {
					const token = tokens[i];
					const tokenMatches = [];
					const tokenScore = score(string, token, tokenMatches);

					if (tokenScore) {
						string = replaceMatches(string, tokenMatches);
						hitMask.push(...tokenMatches);
						keyScore += tokenScore;
						tokenScores[i] = Math.max(tokenScore, tokenScores[i]);
					}
				}

				if (keyScore) {
					hitMask.sort(numerically);
				}
			}

			item.scores[key] = keyScore;
			item.hitMasks[key] = hitMask;
		}

			// the total is 0 if every token doesn't match at least one of
			// the keys
		return sumScores(tokenScores);
	}


	return function scoreArray(
		items,
		tokens)
	{
		initItems(items);

			// if the query is empty, the only thing we'll do is sort the items
			// array below, so it's alphabetized
		if (tokens.length === 1) {
				// use a simpler loop when there's just one token
			scoreSingleToken(items, tokens[0]);
		} else if (tokens.length > 1) {
				// a token keeps the chars it matched from the tokens after
				// it, so whether every token finds a match can depend on
				// their order.  the user shouldn't have to care about that,
				// so when the typed order fails, try the others.  a long
				// list of tokens has too many orders, so score those in one
				// fixed order instead, longest first.
			const sortedTokens = tokens.length > MaxPermutedTokens &&
				[...tokens].sort(byLengthThenText);

			for (const item of items) {
				let total = scoreTokens(item, sortedTokens || tokens);

				if (!total && !sortedTokens && matchesEachToken(item, tokens)) {
					for (const order of otherOrders(tokens)) {
						total = scoreTokens(item, order);

						if (total) {
							break;
						}
					}
				}

				item.score = total * (item.recentBoost ?? 1);
			}
		}

		items.sort(compareScoredStrings);

		return items;
	}
}
