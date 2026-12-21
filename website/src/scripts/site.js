const OSNames = ["win", "mac", "linux"];
const StorageKey = "quickey-os";
const root = document.documentElement;


// point the install links at the right store and report clicks on them

const isEdge = navigator.userAgent.includes("Edg/");

if (isEdge) {
	document.body.classList.add("edge");

	for (const el of document.querySelectorAll(".browser-name")) {
		el.textContent = "Edge";
	}
}

for (const link of document.querySelectorAll("a[data-install]")) {
	if (isEdge) {
		link.href = link.dataset.edgeHref;
	}

	link.addEventListener("click", () => {
		window.posthog?.capture("install_clicked", { location: link.dataset.install });
	});
}


// Shortcuts are written in the markdown pages as "<b>keys</b> (<b>keys</b> on
// macOS)", optionally followed by ", <b>keys</b> on Linux".  Find those and
// wrap each alternative in a span with a data-os-only attribute, so that the
// CSS shows only the shortcut for the selected OS.  Anything that doesn't
// match that pattern is left as is.  Shortcuts rendered by Keys.astro already
// have the attribute.

const isKeys = (node) => node?.nodeType === Node.ELEMENT_NODE && /^(B|KBD)$/.test(node.tagName);
const isText = (node) => node?.nodeType === Node.TEXT_NODE;
const wrap = (node, os) => {
	const span = document.createElement("span");

	span.className = "os-variant";
	span.dataset.osOnly = os;
	node.replaceWith(span);
	span.append(node);
};
const content = document.querySelector(".content");

if (content) {
	const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
	const openers = [];

	while (walker.nextNode()) {
			// allow a word or two between the default shortcut and the "("
		if (/^[\w ]{0,20}\($/.test(walker.currentNode.data) && isKeys(walker.currentNode.previousSibling)) {
			openers.push(walker.currentNode);
		}
	}

	for (const opener of openers) {
		const defaultKeys = opener.previousSibling;
		const macKeys = opener.nextSibling;
		const afterMac = macKeys?.nextSibling;

		if (!isKeys(macKeys) || !isText(afterMac)) {
			continue;
		}

		const linuxKeys = afterMac.nextSibling;
		const afterLinux = linuxKeys?.nextSibling;

		if (/^ on macOS\)/.test(afterMac.data)) {
			afterMac.data = afterMac.data.replace(/^ on macOS\)/, "");
			wrap(defaultKeys, "win linux");
			wrap(macKeys, "mac");
		} else if (/^ on macOS, $/.test(afterMac.data) && isKeys(linuxKeys) && isText(afterLinux)
				&& /^ on Linux\)/.test(afterLinux.data)) {
			afterMac.remove();
			afterLinux.data = afterLinux.data.replace(/^ on Linux\)/, "");
			wrap(defaultKeys, "win");
			wrap(macKeys, "mac");
			wrap(linuxKeys, "linux");
		} else {
			continue;
		}

		opener.data = opener.data.replace(/ ?\($/, "");
	}
}


// the OS switches set data-os on <html>, which the inline script in the head
// has already initialized from the saved or detected OS

const osButtons = [...document.querySelectorAll(".os-switch button")];
const showOS = (os) => {
	root.dataset.os = os;

	for (const button of osButtons) {
		button.setAttribute("aria-pressed", button.dataset.os === os);
	}
};

for (const button of osButtons) {
	button.addEventListener("click", () => {
		showOS(button.dataset.os);

		try {
			localStorage.setItem(StorageKey, button.dataset.os);
		} catch (e) {}
	});
}

showOS(OSNames.includes(root.dataset.os) ? root.dataset.os : "win");


// highlight the table of contents link for the last heading that's scrolled
// past the top third of the window

const tocLinks = [...document.querySelectorAll(".toc a")];

if (tocLinks.length) {
	const targets = tocLinks
		.map((link) => [document.getElementById(decodeURIComponent(link.hash.slice(1))), link])
		.filter(([heading]) => heading);
	const updateCurrent = () => {
		const threshold = window.innerHeight / 3;
		let current = targets[0]?.[1];

		for (const [heading, link] of targets) {
			if (heading.getBoundingClientRect().top <= threshold) {
				current = link;
			}
		}

		for (const link of tocLinks) {
			link.classList.toggle("current", link === current);
		}
	};
	let scheduled = false;

	addEventListener("scroll", () => {
		if (!scheduled) {
			scheduled = true;
			requestAnimationFrame(() => {
				scheduled = false;
				updateCurrent();
			});
		}
	}, { passive: true });
	updateCurrent();
}
