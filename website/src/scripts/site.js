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


// add a copy button to each code block, which shows a check for a couple of
// seconds after it's clicked.  The icons are from the Octicons set.

const CopyIcons = `
	<svg class="copy-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"/><path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"/></svg>
	<svg class="check-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"/></svg>
`;

for (const pre of document.querySelectorAll(".content pre")) {
	const block = document.createElement("div");
	const button = document.createElement("button");
	const showCopied = (copied) => {
		button.classList.toggle("copied", copied);
		button.title = copied ? "Copied!" : "Copy";
		button.setAttribute("aria-label", button.title);
	};
	let timer;

	block.className = "code-block";
	button.type = "button";
	button.className = "copy-button";
	button.innerHTML = CopyIcons;
	showCopied(false);
	pre.replaceWith(block);
	block.append(pre, button);

	button.addEventListener("click", async () => {
		clearTimeout(timer);

		try {
			await navigator.clipboard.writeText(pre.textContent.trimEnd());
			showCopied(true);
			timer = setTimeout(() => showCopied(false), 2000);
		} catch (e) {
				// the browser blocked the copy, so select the code to make it
				// easy to copy by hand
			showCopied(false);
			getSelection().selectAllChildren(pre);
		}
	});
}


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
