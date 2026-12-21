// Shared by SearchDemo.astro at build time and by its script in the browser,
// so the list that's in the HTML matches what typing the same query renders.

import scoreItems from "@/popup/score/score-items";

// these mirror the constants in the extension's popup/app.jsx
const MinScore = .04;
const NearlyZeroScore = .02;
const MinItems = 4;
const MinScoreDiff = .1;
const WhitespacePattern = /\s+/;


// Returns the tabs that match the query, best first, scored by the same
// Quicksilver-style code the extension uses.  An empty query returns all of
// the tabs in their existing most-recently-used order.
export function searchTabs(
	tabs,
	query)
{
	const tokens = query.trim().split(WhitespacePattern).filter(Boolean);

	if (!tokens.length) {
		return tabs.map((tab) => ({ ...tab, hitMasks: {} }));
	}

		// score copies of the tabs, since scoreItems() sorts the array and
		// stores the scores on the items
	const items = scoreItems(tabs.map((tab) => ({ ...tab })), tokens);
	const minScore = MinScore * tokens.length;
	const minScoreDiff = MinScoreDiff * tokens.length;
	const nearlyZeroScore = NearlyZeroScore * tokens.length;
	const firstScoresDiff = (items.length > 1 && items[0].score > minScore)
		? items[0].score - items[1].score
		: 0;
	let count = items.length;

		// drop barely-matching results from the end of the list, like the popup
	while (count > 0) {
		const { score } = items[count - 1];

		if (score < nearlyZeroScore || (score < minScore && (count > MinItems || firstScoresDiff > minScoreDiff))) {
			count--;
		} else {
			break;
		}
	}

	return items.slice(0, count);
}


const Entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escape = (string) => string.replace(/[&<>"]/g, (char) => Entities[char]);


function matchedString(
	string,
	hitMask = [])
{
	const hits = new Set(hitMask);
	let html = "";
	let run = "";
	let runIsHit = false;
	const flush = () => {
		if (run) {
			html += runIsHit ? `<b>${escape(run)}</b>` : escape(run);
			run = "";
		}
	};

		// the hit mask holds string indexes, so don't iterate by code point
	for (let i = 0; i < string.length; i++) {
		const isHit = hits.has(i);

		if (isHit !== runIsHit) {
			flush();
			runIsHit = isHit;
		}

		run += string[i];
	}

	flush();

	return html;
}


export function resultsHTML(
	items,
	selectedIndex = 0)
{
	return items.map((item, i) => {
		const selected = i === selectedIndex;

		return `<li role="option" id="demo-option-${i}" data-index="${i}" aria-selected="${selected}"${selected ? ` class="selected"` : ""}>`
			+ `<span class="favicon" aria-hidden="true" style="background: ${item.color}">${escape(item.icon)}</span>`
			+ `<div class="title">${matchedString(item.title, item.hitMasks.title)}</div>`
			+ `<div class="url">${matchedString(item.displayURL, item.hitMasks.displayURL)}</div>`
			+ `</li>`;
	}).join("");
}
