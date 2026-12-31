// Acts out the shortcuts on the home page's feature cards and then the one in
// the ctrl-tab callout, one at a time, like the key animations in the
// extension's options page.  Each element that contains shortcuts to animate has
// a data-anim attribute naming one of the animations below.

const TapTime = 180;
const CardDelay = 1100;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const setPressed = (keys, pressed) => keys.forEach((key) => key.classList.toggle("pressed", pressed));

async function tap(
	keys,
	time = TapTime)
{
	setPressed(keys, true);
	await sleep(time);
	setPressed(keys, false);
}

// A combo contains a row of keys for each OS that has its own shortcut, only
// one of which is visible.  Animate the matching keys in all of them, so that
// it doesn't matter if the OS is switched in the middle of an animation.
function getKeys(
	combo)
{
	const rows = [...combo.querySelectorAll(".keys")].map((row) => [...row.children]);

	return {
		all: rows.flat(),
		modifiers: rows.flatMap((row) => row.slice(0, -1)),
		last: rows.flatMap((row) => row.slice(-1)),
	};
}

const animations = {
		// hold the modifier while tapping the last key, then release it
	async hold(combos)
	{
		const { modifiers, last } = getKeys(combos[0]);

		setPressed(modifiers, true);
		await sleep(250);

		for (let i = 0; i < 4; i++) {
			await tap(last);
			await sleep(370);
		}

		await sleep(250);
		setPressed(modifiers, false);
	},

		// press all of a combo's keys at once
	async press(combos)
	{
		for (const [i, combo] of combos.entries()) {
			i && await sleep(700);
			await tap(getKeys(combo).all, 350);
		}
	},

		// press the same combo again to go back
	async pressTwice([combo])
	{
		await animations.press([combo, combo]);
	},

		// type a combo's keys one after the other
	async type(combos)
	{
		for (const [i, combo] of combos.entries()) {
			i && await sleep(700);

			for (const key of getKeys(combo).all) {
				await tap([key]);
				await sleep(120);
			}
		}
	},
};

const cards = [...document.querySelectorAll("[data-anim]")];
const visibleCards = new Set();
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let lastIndex = -1;
let running = false;

function nextCard()
{
	if (document.hidden || reducedMotion.matches) {
		return;
	}

		// start looking after the last card that was played, and wrap around
	for (let i = 1; i <= cards.length; i++) {
		const index = (lastIndex + i) % cards.length;

		if (visibleCards.has(cards[index])) {
			lastIndex = index;

			return cards[index];
		}
	}
}

async function run()
{
	if (running) {
		return;
	}

	running = true;
	await sleep(400);

	for (let card = nextCard(); card; card = nextCard()) {
		await animations[card.dataset.anim]([...card.children]);
		await sleep(CardDelay);
	}

	running = false;
}

// only play the cards whose keys are fully in view
const observer = new IntersectionObserver((entries) => {
	for (const { target, isIntersecting } of entries) {
		visibleCards[isIntersecting ? "add" : "delete"](target);
	}

	visibleCards.size && run();
}, { threshold: 1 });

cards.forEach((card) => observer.observe(card));
document.addEventListener("visibilitychange", run);
reducedMotion.addEventListener("change", run);
