/*
This oracle owns the popup's promise about which tabs a typed query finds and
in what order they are listed, checked on the array that
`scoreItems(items, words)` returns.  It owns the modules under
`src/js/popup/score/` that `scoreItems` runs.

	scoreItems([tab("Документы")], ["дк"])            // → the tab matches: letters in order, ignoring case
	scoreItems([tab("Hacker News")], ["n", "ne"])     // → the same answer as ["ne", "n"]
	scoreItems([tab("Google")], ["goo", "goo"])       // → no match: two words never share a letter
	scoreItems([tab("stack overflow")], [fifteenLetters]) // → matches only when the title contains the word as written
	scoreItems([inboxA, inboxB], ["inb"])             // → most recent first, then title, then URL

Why does "д" not find "Документы" when "до" does?  The scorer looks for the
longest run of the query it can find and falls back to shorter runs.  Runs of
two or more letters are compared ignoring case, but a single letter outside a
built-in list of Latin letters used to be compared exactly, so a capital was
found only inside a longer run.

Three parts make the behavior.  The *letters in order* test decides whether
one word matches one string: each letter of the word appears in the string,
in the word's order, ignoring case.  A tab has two *fields*, its title and its
display URL, and a word may match in either.  With several words, each word
keeps its *own letters*: a letter that one word matched in a field is not
available to another word in that field.

The laws.  For every tab and one-word query of at most 14 letters, the tab
matches exactly when the word's letters appear in order in a field
(README, "typing just part of a page's title or URL").  For every such match
the highlighted positions in a field are increasing and spell the word.  For
every query of several words, a tab matches for one order of the words exactly
when it matches for every order (README: "all of which must match either the
tab's title or URL, in any order"), and it matches only when the words can
each take their own letters.  For every query longer than 28 letters in total,
or averaging more than 14 letters a word, a tab matches exactly when a field
contains each word as written, ignoring case; shorter queries stay fuzzy.  For
every pair of titles that differ only in whether the query starts a word or
sits one letter into it, the word-start title is listed first (README:
"contiguous matches at the beginning of words are higher in the list").  For
every list, the result is ordered by score, then most recent visit, then
title, then URL, so the same tabs come out in the same order whatever order
they went in.  No title, URL or query makes scoring throw.

How the oracle knows.  The model reads only the strings: a subsequence test
for one word, and an exhaustive search for a way to give every word its own
letters across the two fields.  The driver calls `scoreItems` on fresh items
and records each item's score and highlighted positions, or the error it
threw.  For order, the model sorts the observed list by the rule above, using
the scores production reported, and the check compares the two.

Limits.  Letters are drawn from Latin, Cyrillic and Greek letters whose
lowercase and uppercase forms are single characters, so ß, ς and İ are not
judged.  The laws say whether a tab matches and where it ranks against a tab
with the same score, not what its score is: of the ranking rules, only the
word-start rule is checked.  A tab can fail to match although its words could
each take their own letters, when the scorer's first choice of letters for
one word leaves none for the next; the laws allow that.  The pinyin fields and
the recency boost are not exercised.
*/

import fc from "fast-check";
import { oracleProperty, differs, pass, violation } from "@tanstack/oracles";
import scoreItems from "@/popup/score/score-items";

const DecidedBy = "Decision by John Dunning (GitHub fwextensions), 2026-12-13";
const LetterLimit = "Letters come from a fixed set of Latin, Cyrillic and Greek letters whose two cases are single characters.";

	// the letters and separators the generated titles, URLs and words use.
	// every letter has a one-character partner in the other case.
const Letters = [..."abcABCдкоДКОελΕΛ"];
const Separators = [..." -/."];
const wordArb = (minLength, maxLength) =>
	fc.string({ unit: fc.constantFrom(...Letters, "1"), minLength, maxLength });
const textArb = (maxLength) =>
	fc.string({ unit: fc.constantFrom(...Letters, ...Separators, "1"), maxLength });


	// --- the model's parts -------------------------------------------------

	// "ignoring case": two characters are the same letter when their
	// lowercase forms are equal
const sameLetter = (a, b) => a.toLowerCase() === b.toLowerCase();


	// letters in order: every letter of word appears in text, in word's order
function inOrder(
	text,
	word)
{
	let next = 0;

	for (const char of text) {
		if (next < word.length && sameLetter(char, word[next])) {
			next++;
		}
	}

	return next === word.length;
}


	// own letters: every word in words can be found in text, letters in order,
	// with no position of text used twice.  tries every choice of positions.
function canPlace(
	text,
	words)
{
	const used = new Array(text.length).fill(false);

	const place = (wordIndex, letterIndex, from) => {
		if (wordIndex === words.length) {
			return true;
		}

		const word = words[wordIndex];

		if (letterIndex === word.length) {
			return place(wordIndex + 1, 0, 0);
		}

		for (let i = from; i < text.length; i++) {
			if (!used[i] && sameLetter(text[i], word[letterIndex])) {
				used[i] = true;

				if (place(wordIndex, letterIndex + 1, i + 1)) {
					return true;
				}

				used[i] = false;
			}
		}

		return false;
	};

	return place(0, 0, 0);
}


	// a word may match in either field: some split of the words between the
	// title and the URL lets each side place its words on their own letters
function canMatch(
	title,
	url,
	words)
{
	for (let split = 0; split < (1 << words.length); split++) {
		const inTitle = words.filter((_, i) => (split >> i) & 1);
		const inURL = words.filter((_, i) => !((split >> i) & 1));

		if (canPlace(title, inTitle) && canPlace(url, inURL)) {
			return true;
		}
	}

	return false;
}


	// the fuzzy search applies up to 28 letters in total and an average of 14
	// a word.  the constants are restated here from the documented rule, not
	// imported from production.
const isFuzzy = (words) => {
	const total = words.reduce((sum, word) => sum + word.length, 0);

	return total <= 28 && total / words.length <= 14;
};
const contains = (text, word) => text.toLowerCase().includes(word.toLowerCase());


	// --- the driver's parts ------------------------------------------------

const tab = (title, url = "", lastVisit) => ({
	title,
	displayURL: url,
	recentBoost: 1,
	...(lastVisit ? { lastVisit } : {}),
});
const permutations = (list) => list.length < 2
	? [list]
	: list.flatMap((item, i) =>
		permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [item, ...rest]));


	// calls production on one fresh tab and returns what a user would see of
	// it: whether it is listed as a match, each field's score and the
	// positions shown in bold
function scoreOne(
	title,
	url,
	words,
	earlier = "")
{
	const items = [tab(title, url)];

		// the popup scores the same item objects on every keystroke, so an
		// earlier query may have left its scores and highlights on the item
	if (earlier) {
		scoreItems(items, [earlier]);
	}

	const [item] = scoreItems(items, [...words]);

	return {
		score: item.score,
		matched: item.score > 0,
		title: { score: item.scores.title, bold: [...item.hitMasks.title] },
		url: { score: item.scores.displayURL, bold: [...item.hitMasks.displayURL] },
	};
}


	// production errors are observations, so a check can reject them
function recording(
	observe,
	run)
{
	try {
		run();
	} catch (error) {
		observe("error", String(error?.stack ?? error));
	}
}


const errorOf = (observations) => observations.find(({ checkpoint }) => checkpoint === "error");
const valueAt = (observations, name) => observations.find(({ checkpoint }) => checkpoint === name)?.value;
const threw = (observations, law) => {
	const error = errorOf(observations);

	return error && violation("error", `scoring threw: ${error.value}`, law);
};


	// --- one word ----------------------------------------------------------

	// one word against one field: letters in order up to 14 letters, the word
	// as written beyond that
const fieldMatches = (text, word) => word.length > 14 ? contains(text, word) : inOrder(text, word);

const oneWordArb = fc.record({
	title: textArb(20),
	url: textArb(8),
	word: wordArb(1, 16),
		// a query typed before this one, scored on the same item; "" for none
	earlier: fc.constantFrom("", "a", "ок", "abcabcabcabcabc"),
});
const oneWordStates = (plan) => {
	const states = [];
	const inTitle = fieldMatches(plan.title, plan.word);
	const inURL = fieldMatches(plan.url, plan.word);

	if (plan.word.length > 14 && inTitle) {
		states.push("a long word, as written");
	}

	if (plan.earlier && inOrder(plan.title, plan.earlier) && !inTitle) {
		states.push("an earlier query matched, this one does not");
	}

	if (!inTitle && !inURL) {
		states.push("no field has the letters");
	}

	if (!inTitle && inURL) {
		states.push("only the URL has the letters");
	}

	if (plan.word.length === 1 && /[дкоελ]/.test(plan.word) && plan.title.includes(plan.word.toUpperCase())
		&& !plan.title.includes(plan.word)) {
		states.push("one letter, capital in the title, outside Latin");
	}

	if (inTitle && !contains(plan.title, plan.word)) {
		states.push("letters apart");
	}

	return states;
};
const oneWordHistories = {
	arbitrary: oneWordArb,
	states: [
		"no field has the letters",
		"only the URL has the letters",
		"one letter, capital in the title, outside Latin",
		"letters apart",
		"a long word, as written",
		"an earlier query matched, this one does not",
	],
	runs: 100,
	fixedSeeds: [20261213],
	constructed: [
		{
				// the capital finding: a lone lowercase letter against its capital
			name: "lone letter against a capital outside Latin",
			enters: ["one letter, capital in the title, outside Latin"],
			build: ({ url, earlier }) => ({ title: "ДОК", url, word: "д", earlier }),
		},
		{
				// the same letters with another between them, so no run of two
			name: "scattered letters against capitals outside Latin",
			enters: ["letters apart"],
			build: ({ url, earlier }) => ({ title: "ДоК aΕ1Λ", url, word: "дк", earlier }),
		},
		{
			name: "word found only in the URL",
			enters: ["only the URL has the letters"],
			build: ({ title, earlier }) => ({ title: title.replace(/[cCкК]/g, "1"), url: "a/Cк", word: "cк", earlier }),
		},
		{
			name: "word found nowhere",
			enters: ["no field has the letters"],
			build: ({ title, url, earlier }) => ({ title: title.replace(/[оО]/g, "-"), url: url.replace(/[оО]/g, "-"), word: "о", earlier }),
		},
		{
				// exact search highlights a run, in the other case
			name: "fifteen letters, as written in the title",
			enters: ["a long word, as written"],
			build: ({ url, earlier }) => ({ title: "1 ABCABCABCABCABC a", url, word: "abcabcabcabcabc", earlier }),
		},
		{
				// the earlier query's highlight must not survive
			name: "a query after one that matched",
			enters: ["an earlier query matched, this one does not"],
			build: ({ url }) => ({ title: "abc ок", url: url.replace(/[дД]/g, "-"), word: "д", earlier: "ок" }),
		},
	],
};
const oneWordDriver = (plan, observe) => recording(observe, () =>
	observe("scored", scoreOne(plan.title, plan.url, [plan.word], plan.earlier)));


oracleProperty({
	id: "letters-in-order",
	owns: [
		"src/js/popup/score/score-items.js",
		"src/js/popup/score/array-score.js",
		"src/js/popup/score/quick-score.js",
		"src/js/popup/score/simple-score.js",
		"src/js/popup/score/search.js",
	],
	law: {
		statement: "For every tab and one-word query of at most 14 letters, the tab matches exactly when the word's letters appear in order in its title or its display URL, ignoring case; a longer word matches exactly when a field contains it as written.  The answer is the same whatever query was scored on the tab before.",
		authority: "README.md, top: \"navigate all of your Chrome tabs by typing just part of a page's title or URL\"; src/js/popup/score/search.js builds its patterns case-insensitive.  Capitals outside the built-in list: " + DecidedBy + ": a lone letter that misses its capital is a bug.",
		limits: LetterLimit + "  Says whether the tab matches, not its score.",
	},
	histories: oneWordHistories,
	reached: oneWordStates,
		// each field matches exactly when it holds the letters in order, and
		// the tab matches when either field does
	model: (plan) => ({
		title: fieldMatches(plan.title, plan.word),
		url: fieldMatches(plan.url, plan.word),
	}),
	driver: oneWordDriver,
	check: (plan, observations, expected) => {
		const law = "letters in order";
		const scored = valueAt(observations, "scored");

		return threw(observations, law)
			?? differs("scored", law, scored.title.score > 0, expected.title, "the title's match differs from letters in order")
			?? differs("scored", law, scored.url.score > 0, expected.url, "the URL's match differs from letters in order")
			?? differs("scored", law, scored.matched, expected.title || expected.url, "the tab's match differs from its fields'")
			?? pass;
	},
	calibrations: [
		{
			name: "a matching tab reported as no match",
			law: "letters in order",
			history: { constructed: "word found only in the URL" },
			corrupt: (trace) => trace.map((observation) => observation.checkpoint === "scored"
				? { ...observation, value: { ...observation.value, matched: false, url: { score: 0, bold: [] } } }
				: observation),
		},
	],
});


oracleProperty({
	id: "highlight-spells-word",
	owns: [
		"src/js/popup/score/score-items.js",
		"src/js/popup/score/array-score.js",
		"src/js/popup/score/quick-score.js",
		"src/js/popup/score/simple-score.js",
		"src/js/popup/score/search.js",
	],
	law: {
		statement: "For every tab and one-word query, the positions highlighted in a field that matches are increasing and spell the word, ignoring case, as one run when the word is longer than 14 letters, and a field that does not match highlights nothing, whatever query was scored on the tab before.",
		authority: "README.md, \"Search for a tab quickly\" screenshot and src/js/popup/matched-string.jsx, which bolds string[hitIndex] for each hit in order.",
		limits: LetterLimit + "  Says the highlight spells the word, not which of several spellings is chosen.",
	},
	histories: oneWordHistories,
	reached: oneWordStates,
		// what the bold letters of a matching field must read as, per field;
		// null where the field must show nothing
	model: (plan) => ({
		title: fieldMatches(plan.title, plan.word) ? plan.word.toLowerCase() : null,
		url: fieldMatches(plan.url, plan.word) ? plan.word.toLowerCase() : null,
	}),
	driver: oneWordDriver,
	check: (plan, observations, expected) => {
		const law = "highlight spells the word";
		const scored = valueAt(observations, "scored");
		const read = (text, bold) => bold.length
			? bold.map((index) => (text[index] ?? "?").toLowerCase()).join("")
			: null;
		const increasing = (bold) => bold.every((index, i) => i === 0 || index > bold[i - 1]);
		const adjacent = (bold) => bold.every((index, i) => i === 0 || index === bold[i - 1] + 1);

		return threw(observations, law)
			?? differs("scored", law, read(plan.title, scored.title.bold), expected.title, "the title's highlight does not spell the word")
			?? differs("scored", law, read(plan.url, scored.url.bold), expected.url, "the URL's highlight does not spell the word")
			?? differs("scored", law, increasing(scored.title.bold) && increasing(scored.url.bold), true, "highlighted positions are not increasing")
			?? differs("scored", law, plan.word.length > 14 ? [scored.title.bold, scored.url.bold].every(adjacent) : true, true,
				"a word matched as written is not highlighted as one run")
			?? pass;
	},
	calibrations: [
		{
			name: "highlight moved one letter to the right",
			law: "highlight spells the word",
			history: { constructed: "scattered letters against capitals outside Latin" },
			corrupt: (trace) => trace.map((observation) => observation.checkpoint === "scored"
				? { ...observation, value: { ...observation.value, title: { ...observation.value.title, bold: observation.value.title.bold.map((index) => index + 1) } } }
				: observation),
		},
	],
});


	// --- several words -----------------------------------------------------

const wordsArb = fc.record({
	title: textArb(9),
	url: textArb(6),
	words: fc.array(wordArb(1, 3), { minLength: 2, maxLength: 5 }),
});
	// no letter, ignoring case, appears in two of the words
const shareNoLetter = (words) => {
	const all = words.join("").toLowerCase();

	return new Set(all).size === all.length;
};
const wordsStates = (plan) => {
	const states = [];
	const possible = canMatch(plan.title, plan.url, plan.words);
	const each = plan.words.every((word) => inOrder(plan.title, word) || inOrder(plan.url, word));

	if (possible) {
		states.push("words can take their own letters");
	}

	if (each && !possible) {
		states.push("each word fits alone but not together");
	}

	if (plan.words.length > 4) {
		states.push("five words");
	}

	if (shareNoLetter(plan.words) && possible) {
		states.push("words with no letter in common, all present");
	}

	return states;
};
const wordsHistories = {
	arbitrary: wordsArb,
	states: [
		"words can take their own letters", "each word fits alone but not together", "five words",
		"words with no letter in common, all present",
	],
	runs: 100,
	fixedSeeds: [20261213],
	constructed: [
		{
				// the word-order finding: "c" first takes the c that "ca" needs
			name: "an earlier word takes a later word's letter",
			enters: ["words can take their own letters"],
			build: () => ({ title: "cac", url: "", words: ["c", "ca"] }),
		},
		{
				// the same finding through the second field
			name: "the URL offers a second letter",
			enters: ["words can take their own letters"],
			build: () => ({ title: "ab", url: "ab.a", words: ["a", "ab"] }),
		},
		{
				// "goo goo" against one "goo": the words would have to share
			name: "a repeated word with one set of letters",
			enters: ["each word fits alone but not together"],
			build: () => ({ title: "abc", url: "", words: ["abc", "abc"] }),
		},
		{
				// too many words to try every order: a short word first
				// takes the letter the longest word needs
			name: "five words, a short one first",
			enters: ["words can take their own letters", "five words"],
			build: () => ({ title: "cac b1 ДК", url: "", words: ["c", "ca", "b", "1", "дк"] }),
		},
		{
				// each word's letters lie between the other's, and after it
			name: "words with no letter in common, interleaved",
			enters: ["words can take their own letters", "words with no letter in common, all present"],
			build: () => ({ title: "aдbк Ε1", url: "", words: ["ab", "дк", "ε1"] }),
		},
		{
				// two words of one length whose order decides the match
			name: "five words, two of one length",
			enters: ["five words"],
			build: () => ({ title: "aBaAB 1", url: "к.о", words: ["ba", "aa", "1", "к", "о"] }),
		},
	],
};
const wordsDriver = (plan, observe) => recording(observe, () => {
	observe("typed", scoreOne(plan.title, plan.url, plan.words));
	observe("orders", permutations(plan.words).map((words) =>
		({ words, matched: scoreOne(plan.title, plan.url, words).matched })));
});


oracleProperty({
	id: "words-in-any-order",
	owns: [
		"src/js/popup/score/score-items.js",
		"src/js/popup/score/array-score.js",
		"src/js/popup/score/quick-score.js",
		"src/js/popup/score/simple-score.js",
		"src/js/popup/score/search.js",
	],
	law: {
		statement: "For every tab and query of several words, the tab matches for one order of the words exactly when it matches for every order.",
		authority: "README.md, \"Search for a tab quickly\": \"Typing a space lets you enter multiple tokens in the query, all of which must match either the tab's title or URL, in any order.\"",
		limits: LetterLimit + "  Two to five words of up to three letters.  Says the orders agree, not which answer they agree on.",
	},
	histories: wordsHistories,
	reached: wordsStates,
		// the orders of the words, each owed the same answer as the first
	model: (plan) => permutations(plan.words),
	driver: wordsDriver,
	check: (plan, observations, expected) => {
		const law = "words in any order";
		const orders = valueAt(observations, "orders");

		return threw(observations, law)
			?? differs("orders", law, orders.map(({ words }) => words), expected, "the driver did not try every order")
			?? differs("orders", law, orders.map(({ matched }) => matched), orders.map(() => orders[0].matched),
				"the tab matches for some orders of the words and not for others")
			?? pass;
	},
	calibrations: [
		{
			name: "one order reported differently",
			law: "words in any order",
			history: { constructed: "a repeated word with one set of letters" },
			corrupt: (trace) => trace.map((observation) => observation.checkpoint === "orders"
				? { ...observation, value: observation.value.map((order, i) => i === 1 ? { ...order, matched: !order.matched } : order) }
				: observation),
		},
	],
});


oracleProperty({
	id: "words-keep-own-letters",
	owns: [
		"src/js/popup/score/score-items.js",
		"src/js/popup/score/array-score.js",
		"src/js/popup/score/quick-score.js",
		"src/js/popup/score/simple-score.js",
		"src/js/popup/score/search.js",
	],
	law: {
		statement: "For every tab and query of several words, the tab matches only when the words can be split between its title and its display URL so that, within a field, each word's letters appear in order and no letter serves two words; and no position is highlighted twice, and the highlighted letters of a field are the letters of the words matched there.  When no letter appears in two of the words, the tab matches exactly when each word's letters appear in order in a field.",
		authority: DecidedBy + ": two words of a query cannot share the same letters, so \"goo goo\" does not match a tab with one \"goo\".  src/js/popup/score/array-score.js replaces matched letters \"so nothing in subsequent query tokens will match an existing match\".",
		limits: LetterLimit + "  One direction only: a tab whose words could each take their own letters may still not match, when the letters the scorer picks for one word leave none for the next.",
	},
	histories: wordsHistories,
	reached: wordsStates,
		// whether any split of the words between the fields gives each word
		// its own letters
	model: (plan) => ({
		possible: canMatch(plan.title, plan.url, plan.words),
			// words that share no letter cannot take each other's, so the tab
			// matches exactly when every word fits a field.  null: not decided.
		owed: shareNoLetter(plan.words)
			? plan.words.every((word) => inOrder(plan.title, word) || inOrder(plan.url, word))
			: null,
	}),
	driver: wordsDriver,
	check: (plan, observations, expected) => {
		const law = "words keep their own letters";
		const typed = valueAt(observations, "typed");
		const distinct = (bold) => new Set(bold).size === bold.length;
		const increasing = (bold) => bold.every((index, i) => i === 0 || index > bold[i - 1]);
		const letters = (text) => [...text.toLowerCase()].sort().join("");
			// the bold letters of a field are exactly the letters of the
			// words that matched there, so they are those of some of the words
		const spellsSomeWords = (text, bold) => bold.every((index) => index < text.length)
			&& Array.from({ length: 1 << plan.words.length }, (_, pick) =>
				plan.words.filter((_, i) => (pick >> i) & 1).join(""))
				.some((picked) => letters(picked) === letters(bold.map((index) => text[index]).join("")));

		return threw(observations, law)
			?? differs("typed", law, typed.matched && !expected.possible, false, "the tab matches although its words cannot each take their own letters")
			?? differs("typed", law, expected.owed ?? typed.matched, typed.matched, "words with no letter in common: the tab's match differs from every word fitting a field")
			?? differs("typed", law, increasing(typed.title.bold) && increasing(typed.url.bold), true, "highlighted positions are not increasing")
			?? differs("typed", law, !typed.matched || typed.title.bold.length + typed.url.bold.length >= plan.words.join("").length, true,
				"a matching tab highlights fewer letters than its words have")
			?? differs("typed", law, distinct(typed.title.bold) && distinct(typed.url.bold), true, "a position is highlighted for two words")
			?? differs("typed", law, !typed.matched || (spellsSomeWords(plan.title, typed.title.bold) && spellsSomeWords(plan.url, typed.url.bold)), true,
				"the highlighted letters are not the letters of the words")
			?? pass;
	},
	calibrations: [
		{
			name: "a tab with one set of letters reported as matching both words",
			law: "words keep their own letters",
			history: { constructed: "a repeated word with one set of letters" },
			corrupt: (trace) => trace.map((observation) => observation.checkpoint === "typed"
				? { ...observation, value: { ...observation.value, matched: true } }
				: observation),
		},
	],
});


	// --- long queries ------------------------------------------------------

	// a title built around one or two words, each either whole or split by a
	// space.  the first word uses a, b, c and the second д, к, о, and the
	// filler uses neither, so the two words never compete for a letter and
	// the model needs no own-letters search here.
const piece = (letters, minLength, maxLength) => fc.record({
	word: fc.string({ unit: fc.constantFrom(...letters), minLength, maxLength }),
	splitAt: fc.nat({ max: 20 }),
	upper: fc.boolean(),
});
const longArb = fc.record({
	filler: fc.string({ unit: fc.constantFrom("1", " ", "-"), maxLength: 4 }),
	first: piece("abc", 12, 17),
	second: piece("дко", 0, 16),
});
const longPlan = ({ filler, first, second }) => {
	const written = ({ word, splitAt, upper }) => {
		const text = upper ? word.toUpperCase() : word;
		const at = splitAt % (word.length + 1);

			// a split at either end leaves the word whole
		return at === 0 || at === word.length ? text : text.slice(0, at) + " " + text.slice(at);
	};
	const words = [first.word, second.word].filter((word) => word.length);

	return {
		title: [filler, written(first), filler, second.word.length ? written(second) : ""].join(""),
		words,
	};
};
const longStates = (plan) => {
	const total = plan.words.reduce((sum, word) => sum + word.length, 0);
	const split = plan.words.some((word) => !contains(plan.title, word));
	const states = [isFuzzy(plan.words) ? "fuzzy" : "exact"];

	if (split) {
		states.push(isFuzzy(plan.words) ? "fuzzy, a word is split" : "exact, a word is split");
	}

	if (plan.words.length === 1 && plan.words[0].length === 14) states.push("one word of 14");
	if (plan.words.length === 1 && plan.words[0].length === 15) states.push("one word of 15");
	if (plan.words.length === 2 && total === 28) states.push("two words, 28 letters");
	if (plan.words.length === 2 && total === 29) states.push("two words, 29 letters");

	return states;
};
const whole = (word, upper = false) => ({ word, splitAt: 0, upper });
const splitIn = (word, splitAt) => ({ word, splitAt, upper: true });


oracleProperty({
	id: "long-queries-are-exact",
	owns: [
		"src/js/popup/score/score-items.js",
		"src/js/popup/score/array-score.js",
		"src/js/popup/score/quick-score.js",
		"src/js/popup/score/simple-score.js",
		"src/js/popup/score/search.js",
	],
	law: {
		statement: "For every query of more than 28 letters in total, or averaging more than 14 letters a word, a tab matches exactly when its title or display URL contains each word as written, ignoring case; for every shorter query it matches when each word's letters appear in order.",
		authority: "README.md, \"Search for a tab quickly\": \"If you type more than 28 letters ... QuicKey switches to an exact string search to stay fast.\"  " + DecidedBy + ": the limit of 14 letters a word in src/js/popup/score/score-items.js stands, and the documentation follows the code.",
		limits: "One or two words over disjoint letters, in the title only, so the words never compete for a letter.",
	},
	histories: {
		arbitrary: longArb,
		states: [
			"fuzzy", "exact", "fuzzy, a word is split", "exact, a word is split",
			"one word of 14", "one word of 15", "two words, 28 letters", "two words, 29 letters",
		],
		runs: 100,
		fixedSeeds: [20261213],
		constructed: [
			{
				name: "14 letters, split in the title",
				enters: ["fuzzy", "fuzzy, a word is split", "one word of 14"],
				build: ({ filler }) => ({ filler, first: splitIn("abcabcabcabcab", 5), second: whole("") }),
			},
			{
				name: "15 letters, split in the title",
				enters: ["exact", "exact, a word is split", "one word of 15"],
				build: ({ filler }) => ({ filler, first: splitIn("abcabcabcabcabc", 5), second: whole("") }),
			},
			{
				name: "15 letters, whole in the title, other case",
				enters: ["exact", "one word of 15"],
				build: ({ filler }) => ({ filler, first: whole("abcabcabcabcabc", true), second: whole("") }),
			},
			{
				name: "28 letters in two words, one split",
				enters: ["fuzzy", "fuzzy, a word is split", "two words, 28 letters"],
				build: ({ filler }) => ({ filler, first: whole("abcabcabcabcab"), second: splitIn("дкодкодкодкодк", 3) }),
			},
			{
				name: "29 letters in two words, one split",
				enters: ["exact", "exact, a word is split", "two words, 29 letters"],
				build: ({ filler }) => ({ filler, first: whole("abcabcabcabcab"), second: splitIn("дкодкодкодкодко", 3) }),
			},
			{
				name: "29 letters in two words, both whole",
				enters: ["exact", "two words, 29 letters"],
				build: ({ filler }) => ({ filler, first: whole("abcabcabcabcab"), second: whole("дкодкодкодкодко", true) }),
			},
		],
	},
	resolve: longPlan,
	reached: longStates,
		// fuzzy: letters in order.  exact: the word as written.
	model: (plan) => plan.words.every((word) => isFuzzy(plan.words)
		? inOrder(plan.title, word)
		: contains(plan.title, word)),
	driver: (plan, observe) => recording(observe, () =>
		observe("scored", scoreOne(plan.title, "", plan.words))),
	check: (plan, observations, expected) => {
		const law = "long queries are exact";

		return threw(observations, law)
			?? differs("scored", law, valueAt(observations, "scored").matched, expected,
				isFuzzy(plan.words) ? "a short query did not match letters in order" : "a long query did not match the words as written")
			?? pass;
	},
	calibrations: [
		{
			name: "a split 15-letter word reported as a match",
			law: "long queries are exact",
			history: { constructed: "15 letters, split in the title" },
			corrupt: (trace) => trace.map((observation) => observation.checkpoint === "scored"
				? { ...observation, value: { ...observation.value, matched: true } }
				: observation),
		},
	],
});


	// --- ranking -----------------------------------------------------------

	// two titles made of the same letters: in one the query starts a word, in
	// the other it sits one letter into that word.  the filler shares no
	// letter with the query, so the query matches in one place only.
const rankArb = fc.record({
	before: fc.string({ unit: fc.constantFrom("x", "y", "z"), minLength: 1, maxLength: 6 }),
	query: fc.string({ unit: fc.constantFrom("a", "b", "c"), minLength: 2, maxLength: 4 }),
	after: fc.string({ unit: fc.constantFrom("x", "y", "z"), minLength: 2, maxLength: 6 }),
	startFirst: fc.boolean(),
});
const rankPlan = ({ before, query, after, startFirst }) => ({
	query,
	start: `${before} ${query}${after}`,
	inside: `${before} ${after[0]}${query}${after.slice(1)}`,
	startFirst,
});


oracleProperty({
	id: "word-start-ranks-higher",
	owns: [
		"src/js/popup/score/score-items.js",
		"src/js/popup/score/array-score.js",
		"src/js/popup/score/quick-score.js",
		"src/js/popup/score/simple-score.js",
		"src/js/popup/score/search.js",
	],
	law: {
		statement: "For every pair of titles that differ only in whether the query starts a word or sits one letter into that word, the title where it starts the word is listed first.",
		authority: "README.md, \"Search for a tab quickly\": \"contiguous matches at the beginning of words are higher in the list\".",
		limits: "A query of two to four letters, contiguous in both titles, after a space.  The rule for capital letters in the same sentence is not checked.",
	},
	histories: {
		arbitrary: rankArb,
		states: ["word start given second"],
		runs: 100,
		fixedSeeds: [20261213],
		constructed: [
			{
					// the list arrives with the lower-ranked title first, so
					// the order must come from the scores
				name: "word-start title arrives second",
				enters: ["word start given second"],
				build: (base) => ({ ...base, startFirst: false }),
			},
		],
	},
	resolve: rankPlan,
	reached: (plan) => plan.startFirst ? [] : ["word start given second"],
		// the listed order of the two titles
	model: (plan) => [plan.start, plan.inside],
	driver: (plan, observe) => recording(observe, () => {
		const titles = plan.startFirst ? [plan.start, plan.inside] : [plan.inside, plan.start];

		observe("listed", scoreItems(titles.map((title) => tab(title)), [plan.query])
			.map(({ title, score }) => ({ title, score })));
	}),
	check: (plan, observations, expected) => {
		const law = "word start ranks higher";
		const listed = valueAt(observations, "listed");

		return threw(observations, law)
			?? differs("listed", law, listed.map(({ title }) => title), expected, "the word-start title is not listed first")
			?? differs("listed", law, listed[0].score > listed[1].score, true, "the word-start title does not score higher")
			?? pass;
	},
	calibrations: [
		{
			name: "the two titles listed the other way round",
			law: "word start ranks higher",
			history: { constructed: "word-start title arrives second" },
			corrupt: (trace) => trace.map((observation) => observation.checkpoint === "listed"
				? { ...observation, value: [...observation.value].reverse() }
				: observation),
		},
	],
});


	// --- order of equal scores ---------------------------------------------

	// tabs that all match the query equally in the title, so the tie rule
	// decides.  0 stands for a tab with no recorded visit.
const tieArb = fc.record({
	tabs: fc.array(fc.record({
		title: fc.constantFrom("Inbox", "inbox", "Inbox 1"),
		url: fc.constantFrom("a.com", "b.com", "B.com"),
		lastVisit: fc.constantFrom(0, 1, 2),
	}), { minLength: 2, maxLength: 5 }),
	query: fc.constantFrom("inb", "", "none"),
	turn: fc.nat({ max: 4 }),
});
const describeTab = ({ title, displayURL, lastVisit, score }) =>
	({ title, url: displayURL, lastVisit: lastVisit ?? 0, score });
	// the tie rule: score, then the most recent visit, then title, then URL.
	// titles and URLs are compared ignoring case first, then as written, so
	// two tabs tie only when every one of these is equal.
const byText = (a, b) => {
	const [lowerA, lowerB] = [a.toLowerCase(), b.toLowerCase()];

	return lowerA < lowerB ? -1 : lowerA > lowerB ? 1 : a < b ? -1 : a > b ? 1 : 0;
};
const listedOrder = (a, b) =>
	b.score - a.score || b.lastVisit - a.lastVisit || byText(a.title, b.title) || byText(a.url, b.url);
const tieStates = (plan) => {
	const states = [];
	const pairs = plan.tabs.flatMap((a, i) => plan.tabs.slice(i + 1).map((b) => [a, b]));

	if (pairs.some(([a, b]) => a.title === b.title && !a.lastVisit !== !b.lastVisit)) {
		states.push("same title, one never visited");
	}

	if (pairs.some(([a, b]) => a.title === b.title && a.lastVisit === b.lastVisit && a.url !== b.url)) {
		states.push("same title and visit, URLs differ");
	}

	return states;
};


oracleProperty({
	id: "equal-scores-have-one-order",
	owns: [
		"src/js/popup/score/score-items.js",
		"src/js/popup/score/array-score.js",
		"src/js/popup/score/quick-score.js",
		"src/js/popup/score/simple-score.js",
		"src/js/popup/score/search.js",
	],
	law: {
		statement: "For every list of tabs and every query, the result is ordered by score, highest first, then by most recent visit, then by title, then by display URL, so the same tabs are listed in the same order whatever order they arrive in.",
		authority: DecidedBy + ": tabs with equal scores are listed most recent first, then by title, then by URL.  A tab with no recorded visit counts as the least recent.",
		limits: "Three titles, three URLs and three visit times; the scores are the ones production reports.",
	},
	histories: {
		arbitrary: tieArb,
		states: ["same title, one never visited", "same title and visit, URLs differ"],
		runs: 100,
		fixedSeeds: [20261213],
		constructed: [
			{
					// the ordering finding: recency used to apply only when
					// both tabs had a visit, and contradicted the title rule
				name: "visited and unvisited tabs with one title",
				enters: ["same title, one never visited"],
				build: ({ query, turn }) => ({
					tabs: [
						{ title: "Inbox", url: "a.com", lastVisit: 1 },
						{ title: "Inbox", url: "b.com", lastVisit: 2 },
						{ title: "Inbox", url: "a.com", lastVisit: 0 },
						{ title: "Inbox 1", url: "b.com", lastVisit: 0 },
					],
					query,
					turn,
				}),
			},
			{
				name: "only the URL tells two tabs apart",
				enters: ["same title and visit, URLs differ"],
				build: ({ query, turn }) => ({
					tabs: [
						{ title: "inbox", url: "b.com", lastVisit: 0 },
						{ title: "inbox", url: "B.com", lastVisit: 0 },
						{ title: "inbox", url: "a.com", lastVisit: 0 },
					],
					query,
					turn,
				}),
			},
		],
	},
	reached: tieStates,
		// the observed tabs, with the scores production gave them, put in the
		// order the rule gives.  the scores are evidence; the order is the law.
	model: (plan, trace) => (valueAt(trace, "listed") ?? []).map((list) => [...list].sort(listedOrder)),
	driver: (plan, observe) => recording(observe, () => {
		const words = plan.query === "none" ? [] : [plan.query];
		const turn = plan.turn % plan.tabs.length;
			// the same tabs in three arrival orders
		const arrivals = [
			plan.tabs,
			[...plan.tabs].reverse(),
			[...plan.tabs.slice(turn), ...plan.tabs.slice(0, turn)],
		];

		observe("listed", arrivals.map((tabs) =>
			scoreItems(tabs.map(({ title, url, lastVisit }) => tab(title, url, lastVisit)), [...words]).map(describeTab)));
	}),
	check: (plan, observations, expected) => {
		const law = "equal scores have one order";
		const listed = valueAt(observations, "listed");

		return threw(observations, law)
			?? differs("listed", law, listed?.map((list) => list.length), listed?.map(() => plan.tabs.length), "a tab is missing from the result")
			?? differs("listed", law, listed, expected, "the result is not in score, recency, title, URL order")
			?? differs("listed", law, listed, listed.map(() => listed[0]), "the same tabs are listed differently for another arrival order")
			?? pass;
	},
	calibrations: [
		{
			name: "two tied tabs swapped",
			law: "equal scores have one order",
			history: { constructed: "only the URL tells two tabs apart" },
			corrupt: (trace) => trace.map((observation) => observation.checkpoint === "listed"
				? { ...observation, value: observation.value.map((list, i) => i === 0 ? [list[1], list[0], ...list.slice(2)] : list) }
				: observation),
		},
	],
});


	// --- any strings -------------------------------------------------------

const anyArb = fc.record({
	title: fc.string({ maxLength: 12 }),
	url: fc.string({ maxLength: 12 }),
	words: fc.array(fc.string({ unit: fc.constantFrom(..."aB1д.*+?^$()[]{}|\\/-_\u0000😀\ud800"), minLength: 1, maxLength: 16 }),
		{ minLength: 1, maxLength: 3 }),
});


oracleProperty({
	id: "scoring-returns",
	owns: [
		"src/js/popup/score/score-items.js",
		"src/js/popup/score/array-score.js",
		"src/js/popup/score/quick-score.js",
		"src/js/popup/score/simple-score.js",
		"src/js/popup/score/search.js",
	],
	law: {
		statement: "For every title and display URL that are strings and every query of non-empty words, scoreItems returns the tab with a score that is a number of at least 0.",
		authority: "src/js/popup/app.jsx getMatchingItems() calls scoreItems on every keystroke with the query split on whitespace, and renders its result without a try/catch.",
		limits: "Titles and URLs that are strings; a tab whose title is undefined is not judged.",
	},
	histories: {
		arbitrary: anyArb,
		states: ["a word has pattern syntax", "long query"],
		runs: 100,
		fixedSeeds: [20261213],
		constructed: [
			{
				name: "a word made of pattern syntax",
				enters: ["a word has pattern syntax"],
				build: ({ title, url }) => ({ title, url, words: ["(", "[a", "\\"] }),
			},
			{
				name: "pattern syntax in a long word",
				enters: ["a word has pattern syntax", "long query"],
				build: ({ title, url }) => ({ title, url, words: ["a(B[1\\д*a+B?1^$"] }),
			},
		],
	},
	reached: (plan) => [
		...(plan.words.some((word) => /[.*+?^$()[\]{}|\\]/.test(word)) ? ["a word has pattern syntax"] : []),
		...(isFuzzy(plan.words) ? [] : ["long query"]),
	],
		// a returned score that is a number of at least 0
	model: () => true,
	driver: (plan, observe) => recording(observe, () =>
		observe("scored", scoreOne(plan.title, plan.url, plan.words).score)),
	check: (plan, observations, expected) => {
		const law = "scoring returns";
		const score = valueAt(observations, "scored");

		return threw(observations, law)
			?? differs("scored", law, typeof score === "number" && score >= 0, expected, "the score is not a number of at least 0")
			?? pass;
	},
	calibrations: [
		{
			name: "a scorer that throws",
			law: "scoring returns",
			history: { constructed: "a word made of pattern syntax" },
			driver: (plan, observe) => observe("error", "TypeError: thrown by the calibration"),
		},
	],
});
