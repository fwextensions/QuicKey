import { getEventTime } from "@/shared/eventTime";

	// pressing the shortcut for the menu or the popup window again right after
	// it opens closes it, and that double-press toggles to the previous tab.
	// Chrome doesn't tell the extension about either press of the menu's
	// shortcut, and the popup window's page is the one going away, so the
	// worker has to work it out from the page's port.

	// if the popup or menu is opened and closed within this time, it's taken
	// for a second press of the shortcut that opened it
const MaxPopupLifetime = 450;
	// when the menu's page saw the second press itself, how long after the
	// page started the key can have gone down.  the port's lifetime is a poor
	// measure of the time between the presses: it starts when the page
	// connects, some 70-110 ms after the page starts, and ends when the page
	// has gone, which was 230-350 ms after the second press on a fast machine
	// with few tabs, and longer the busier the page is.  so the same pair of
	// presses could land on either side of MaxPopupLifetime.
	// the page starts some tens of ms after the first press, so this allows
	// a little over half a second between the presses, about the default
	// double-click time on Windows.  it was 300 at first, which is what
	// MaxPopupLifetime allowed at its best, and that turned out to be right
	// in the middle of an unhurried double-press: in one run of ten, the key
	// went down 242-335 ms after the page started, and only half toggled.
	// it can be this generous because only a second press of the menu's own
	// shortcut counts.  a click outside the menu or a slow page can't.
const MaxPressGap = 500;

const ModifierFlags = ["altKey", "ctrlKey", "shiftKey", "metaKey"];
	// the names get-chrome-shortcuts.js gives the modifiers, on any platform
const FlagsByModifier = {
	alt: "altKey",
	opt: "altKey",
	ctrl: "ctrlKey",
	shift: "shiftKey",
	cmd: "metaKey",
	search: "metaKey"
};
const KeyNames = {
	" ": "space"
};
	// the letter or digit on a key, whatever a modifier turned it into
const CodePattern = /^(?:Key|Digit)(.)$/;


	// whether a keydown the menu page reported is the given shortcut, which is
	// an entry from get-chrome-shortcuts.js.  the modifiers have to match
	// exactly, since Chrome wouldn't take anything else for the shortcut.
export function isShortcutKey(
	{ type, repeat, key, code, ...flags },
	shortcut)
{
	const { baseKey, modifiers = [] } = shortcut || {};

	if (type !== "keydown" || repeat || !baseKey || !modifiers.length) {
		return false;
	}

	const shortcutFlags = modifiers.map((modifier) => FlagsByModifier[modifier]);
	const lcKey = String(key).toLowerCase();
		// with a modifier down, the key can be a different character, like !
		// for shift-1, or a dead key for opt-E on a Mac, so check the code too
	const names = [KeyNames[lcKey] || lcKey, CodePattern.exec(code)?.[1].toLowerCase()];

	return !shortcutFlags.includes(undefined)
		&& ModifierFlags.every((flag) => Boolean(flags[flag]) == shortcutFlags.includes(flag))
		&& names.includes(baseKey);
}


	// call onDoublePress if the page behind port was closed by a second press
	// of the shortcut that opened it.  call this from an onConnect handler,
	// since the port's lifetime is counted from the call.
	//
	// getShortcut is passed for the menu.  it returns a promise of the menu's
	// shortcut, and it's called now, so the answer is ready by the time the
	// port closes.  the user can change the shortcut at any time and Chrome
	// doesn't say when, so it's asked for each time the menu opens.  if the
	// page reported a press of that shortcut, when the key went down decides
	// it.  otherwise it's whether the port closed within MaxPopupLifetime,
	// which is all there is to go on when:
	//   - it's the popup window's port
	//   - the press came before the menu had the focus.  it goes to the
	//     browser window then, and Chrome closes the menu before it's shown.
	//   - Chrome didn't return the shortcut, which it sometimes doesn't
	//
	// neither catches a press that comes after the menu has the focus but
	// before it has painted, a stretch of 50-90 ms.  Chrome doesn't deliver a
	// key that goes down then to the page, and doesn't close the menu either,
	// so the menu just stays open.  that's true of any key, not only the
	// shortcut, and the page can't tell it from a single press held past the
	// paint, since all it sees of either is the key coming up.
	//
	// onDoublePress is passed how it was decided, for logging: { pressTime }
	// in ms from the page starting, or { lifetime } in ms.
export default function watchForDoublePress(
	port,
	onDoublePress,
	getShortcut)
{
		// if sw.js is replaying a connect that arrived while the worker was
		// still starting, use when it arrived.  the time of the replay would
		// make a menu that had been open through a slow start look like it had
		// only just opened, and closing it would be taken for a double-press.
	const connectTime = getEventTime();
	const shortcutPromise = getShortcut
		? Promise.resolve().then(getShortcut).catch(() => null)
		: null;
	const keys = [];
	let closedOnPurpose = false;

	port.onMessage.addListener((message) => {
			// the page says when it's closing because of something the user
			// did in it, either pressing esc or picking an item.  without
			// that, picking a tab within MaxPopupLifetime of opening the menu
			// switched to it and then toggled straight back.  the message is
			// a string, or an object with the string in its message key.
			// once said, it stays said, since the page posts other things on
			// this port too, and one of those arriving afterwards mustn't
			// turn a pick back into a double-press.
		const name = message?.message ?? message;

		if (name == "closedByEsc" || name == "pickedItem") {
			closedOnPurpose = true;
		} else if (name == "menuKey") {
			keys.push(message);
		}
	});

	port.onDisconnect.addListener(() => {
		if (closedOnPurpose) {
			return;
		}

		const lifetime = Date.now() - connectTime;
		const checkLifetime = () => {
			if (lifetime < MaxPopupLifetime) {
				onDoublePress({ lifetime });
			}
		};

		if (!shortcutPromise || !keys.length) {
			checkLifetime();

			return;
		}

		shortcutPromise.then((shortcut) => {
			const press = keys.find((key) => isShortcutKey(key, shortcut));

			if (!press) {
				checkLifetime();
			} else if (press.time < MaxPressGap) {
				onDoublePress({ pressTime: press.time });
			}
		});
	});
}
