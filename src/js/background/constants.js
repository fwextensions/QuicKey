	// use navigator values instead of chrome.runtime.getPlatformInfo() so
	// we don't have to await the response everywhere constants are used
const {userAgent, platform, languages} = navigator;
const languagePattern = /^(?<lang>[-a-z]+)-(?<locale>[a-z]+)$/i;
const primaryLanguage = languages[0];
const languageMatch = primaryLanguage.match(languagePattern);


export const { version: Version } = chrome.runtime.getManifest();
export const IsMac = /Mac/i.test(platform);
export const IsLinux = /Linux/i.test(platform);
export const IsWin = !IsMac && !IsLinux;
export const IsEdge = /Edg\//i.test(userAgent);
export const IsFirefox = /Firefox\//i.test(userAgent);
export const Platform = IsMac ? "mac" : "win";
export const Language = languageMatch && languageMatch.groups.lang || primaryLanguage;
	// key off the build mode rather than whether the extension is unpacked, so
	// that dist/prod loaded unpacked to check a production build behaves like
	// the shipped one.  check MODE rather than import.meta.env.DEV: vite build
	// sets NODE_ENV to production even with --mode development, so DEV is false
	// in both builds.  vitest's mode is "test", which counts as dev.
export const IsDev = import.meta.env.MODE !== "production";
export const IncognitoNameUC = IsFirefox
	? "Private"
	: IsEdge
		? "InPrivate"
		: "Incognito";
export const IncognitoNameLC = IsEdge
	? "InPrivate"
	: IncognitoNameUC.toLowerCase();
export const IncognitoPermission = IsFirefox
	? "Run in Private Windows"
	: `Allow in ${IncognitoNameLC}`;
export const Homepage = "https://fwextensions.github.io/QuicKey/";
const ChromeStoreID = "ldlghkoiihaelfnggonhjnfiabmaficg";
const EdgeStoreID = "mcjciddpjefdpndgllejgcekmajmehnd";
const ChromeStoreURL = `https://chrome.google.com/webstore/detail/quickey-%E2%80%93-the-quick-tab-s/${ChromeStoreID}`;
const EdgeStoreURL = `https://microsoftedge.microsoft.com/addons/detail/quickey-%E2%80%93-the-quick-tab-s/${EdgeStoreID}`;
	// go by which store the extension was installed from, not which browser
	// it's running in, since people do install the Chrome store build in Edge.
	// an unpacked build has neither ID, so fall back to the browser.
const IsEdgeStoreInstall = chrome.runtime.id === EdgeStoreID
	|| (chrome.runtime.id !== ChromeStoreID && IsEdge);
export const StoreURL = IsEdgeStoreInstall ? EdgeStoreURL : ChromeStoreURL;
	// the Edge listing has no separate reviews page; its reviews are on the
	// detail page
export const StoreReviewsURL = IsEdgeStoreInstall ? EdgeStoreURL : `${ChromeStoreURL}/reviews`;
export const MinTabDwellTime = 1250;
	// the most tabs we keep in the recents list
export const MaxRecentTabs = 50;
	// how many times the banner explaining the seeded recents order is shown
	// before it hides itself for good
export const MaxSeededRecentsBannerDisplays = 5;
export const PopupURL = chrome.runtime.getURL("popup.html");
export const PopupInnerWidth = 500;
export const PopupInnerHeight = 488;
export const PopupPadding = 50;
export const ResultsListRowHeight = 45;
export const CommandIDs = {
	OpenMenuCommand: "_execute_action",
	OpenPopupCommand: "010-open-popup-window",
	FocusPopupCommand: "020-focus-search",
	PreviousTabCommand: "1-previous-tab",
	NextTabCommand: "2-next-tab",
	ToggleTabsCommand: "30-toggle-recent-tabs"
};
	// the modifier to use for navigating the MRU list when the shortcut that
	// opens the menu or popup isn't set
export const DefaultPopupModifier = IsMac ? "ctrl" : "alt";
export const SpaceBehavior = {
	Key: "spaceBehavior",
	Select: "select",
	Space: "space",
	Both: "both"
};
export const EscBehavior = {
	Key: "escBehavior",
	Clear: "clear",
	Close: "close"
};
export const HomeEndBehavior = {
	Key: "homeEndBehavior",
	ResultsList: "resultsList",
	SearchBox: "searchBox"
};
export const HidePopupBehavior = {
	Key: "hidePopupBehavior",
	Behind: "behind",
	Tab: "tab",
	Minimize: "minimize"
};
export const MarkTabsInOtherWindows = {
	Key: "markTabsInOtherWindows"
};
export const MarkSuspendedTabs = {
	Key: "markSuspendedTabs"
};
export const IncludeClosedTabs = {
	Key: "includeClosedTabs"
};
export const ShowTabCount = {
	Key: "showTabCount"
};
export const UsePinyin = {
	Key: "usePinyin"
};
export const RestoreLastQuery = {
	Key: "restoreLastQuery"
};
export const ShowBookmarkPaths = {
	Key: "showBookmarkPaths"
};
export const CurrentWindowLimitRecents = {
	Key: "currentWindowLimitRecents"
};
export const CurrentWindowLimitSearch = {
	Key: "currentWindowLimitSearch"
};
export const NavigateRecentsWithPopup = {
	Key: "navigateRecentsWithPopup"
};
export const Shortcuts = {
	Key: "shortcuts",
	MRUSelect: "mruSelect",
	CloseTab: "closeTab",
	MoveTabLeft: "moveTabLeft",
	MoveTabRight: "moveTabRight",
	CopyURL: "copyURL",
	CopyTitleURL: "copyTitleURL"
};
