import getChromeShortcuts from "./get-chrome-shortcuts";
import { CommandIDs, IsMac, Version } from "./constants";
import { areShortcutsIdentical } from "@/options/shortcut-utils";

	// reports which of the browser's shortcuts for QuicKey are set, and which
	// modifiers they use, once per install per version.  Chrome silently ignores
	// a suggested key that it already uses, like alt-E on Windows, so this shows
	// how many people don't have a shortcut for a command.  the keys themselves
	// aren't sent, other than whether ctrl-tab opens the popup.

	// this is stored under its own key, like clientID, rather than in the `data`
	// that quickey-storage manages.  adding a field there means a new storage
	// version, which would show everyone the badge for new options.
const ReportedVersionKey = "shortcutsReportedVersion";
const CommandNames = {
	menu: CommandIDs.OpenMenuCommand,
	popup: CommandIDs.OpenPopupCommand,
	search: CommandIDs.FocusPopupCommand,
	previous: CommandIDs.PreviousTabCommand,
	next: CommandIDs.NextTabCommand,
	toggle: CommandIDs.ToggleTabsCommand
};
	// in the order they should be listed in, so that the same combination is
	// always reported the same way
const ModifierNames = ["ctrl", "alt", "opt", "cmd", "shift"];


function getSuggestedShortcut(
	commandID)
{
	const {suggested_key: suggested} = chrome.runtime.getManifest().commands?.[commandID] ?? {};

	return ((IsMac && suggested?.mac) || suggested?.default || "").replace("MacCtrl", "Ctrl");
}


function getState(
	shortcut,
	commandID)
{
	if (!shortcut) {
		return "unset";
	}

	return areShortcutsIdentical(shortcut, getSuggestedShortcut(commandID))
		? "default"
		: "custom";
}


function getModifiers(
	{shortcut, modifiers = []} = {})
{
	if (!shortcut) {
		return "unset";
	} else if (!modifiers.length) {
			// a media key doesn't need a modifier
		return "none";
	} else if (!modifiers.every(modifier => ModifierNames.includes(modifier))) {
			// this is probably a translated name that we don't recognize
		return "other";
	}

	return ModifierNames.filter(name => modifiers.includes(name)).join("+");
}


	// call this when the browser starts, rather than right after an install, when
	// the user hasn't had a chance to change any of the shortcuts
export default async function reportShortcuts(
	tracker)
{
	try {
		const { [ReportedVersionKey]: reportedVersion } =
			await chrome.storage.local.get(ReportedVersionKey);

		if (reportedVersion === Version) {
			return;
		}

		const shortcuts = await getChromeShortcuts();
		const infoByName = Object.fromEntries(
			Object.entries(CommandNames).map(([name, commandID]) =>
				[name, shortcuts.find(({id}) => id == commandID)])
		);
		const states = Object.fromEntries(
			Object.entries(CommandNames).map(([name, commandID]) =>
				[name, getState(infoByName[name]?.shortcut, commandID)])
		);

			// save this first, so that if storage is failing, we don't send the
			// event again every time the browser starts
		await chrome.storage.local.set({ [ReportedVersionKey]: Version });
		tracker.event("shortcuts", {
			...states,
			menu_modifiers: getModifiers(infoByName.menu),
			popup_modifiers: getModifiers(infoByName.popup),
			popup_is_ctrl_tab: infoByName.popup?.shortcut == "ctrl+tab"
		});
	} catch (error) {
		tracker.exception(error);
	}
}
