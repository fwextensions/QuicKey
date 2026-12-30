export const site = {
	name: "QuicKey",
	title: "QuicKey | Jump between recent tabs in Chrome via keyboard or menu",
	description: "Have dozens of tabs open? Quickly jump between them with QuicKey, a Chrome extension that adds keyboard shortcuts to switch tabs with a Quicksilver-style search or a most recently used (MRU) menu.",
	tagline: "Add keyboard shortcuts to switch tabs with a Quicksilver-style search or a most recently used (MRU) menu",
	author: "John Dunning",
	twitter: "fwextensions",
	image: "img/og-image.png",
	repo: "https://github.com/fwextensions/QuicKey",
	chromeStoreURL: "https://chromewebstore.google.com/detail/ldlghkoiihaelfnggonhjnfiabmaficg",
	edgeStoreURL: "https://microsoftedge.microsoft.com/addons/detail/mcjciddpjefdpndgllejgcekmajmehnd",
	posthogKey: "phc_9xd4G5AYHtZCBizFaVnQRsguCsDTTPmX0Sp0sQW20lN",
	disqusShortname: "quickey",
};

const base = import.meta.env.BASE_URL.replace(/\/$/, "");

	// returns a root-relative URL that includes the site's base path
export function url(
	path = "/")
{
	return base + (path.startsWith("/") ? path : `/${path}`);
}
