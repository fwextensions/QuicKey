(() => {
	const content = document.querySelector(".content");
	const sidebar = document.querySelector(".sidebar");


	// point the install links at the right store and report clicks on them

	const isEdge = navigator.userAgent.includes("Edg/");

	if (isEdge) {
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


	// build the table of contents from the page's h2 headings

	const toc = sidebar.querySelector(".toc");
	const headings = [...content.querySelectorAll("h2")];

	if (headings.length >= 3) {
		const list = toc.querySelector("ul");
		const links = new Map();

		for (const heading of headings) {
			const anchor = heading.querySelector("a[name]");
			const id = anchor?.name || heading.id;

			if (!id) {
				continue;
			}

			const item = document.createElement("li");
			const link = document.createElement("a");

			link.href = `#${id}`;

			for (const node of heading.childNodes) {
				if (node !== anchor) {
					link.append(node.cloneNode(true));
				}
			}

			item.append(link);
			list.append(item);
			links.set(heading, link);
		}

		// highlight the link for the last heading that's scrolled past the
		// top third of the window
		const updateCurrent = () => {
			const threshold = window.innerHeight / 3;
			let current = headings[0];

			for (const heading of headings) {
				if (heading.getBoundingClientRect().top <= threshold) {
					current = heading;
				}
			}

			for (const [heading, link] of links) {
				link.classList.toggle("current", heading === current);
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

		toc.hidden = false;
		sidebar.hidden = false;
	}


	// Shortcuts are written in the markdown as "<b>keys</b> (<b>keys</b> on
	// macOS)", optionally followed by ", <b>keys</b> on Linux".  Find those
	// and wrap each alternative, so that only the shortcut for the selected
	// OS is shown.  Anything that doesn't match that pattern is left as is.

	const isKeys = (node) => node?.nodeType === Node.ELEMENT_NODE && /^(B|KBD)$/.test(node.tagName);
	const isText = (node) => node?.nodeType === Node.TEXT_NODE;
	const wrap = (node, os) => {
		const span = document.createElement("span");

		span.className = "os-variant";
		span.dataset.os = os;
		node.replaceWith(span);
		span.append(node);

		return span;
	};
	const variants = [];
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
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
			variants.push(wrap(defaultKeys, "win linux"), wrap(macKeys, "mac"));
		} else if (/^ on macOS, $/.test(afterMac.data) && isKeys(linuxKeys) && isText(afterLinux)
				&& /^ on Linux\)/.test(afterLinux.data)) {
			afterMac.remove();
			afterLinux.data = afterLinux.data.replace(/^ on Linux\)/, "");
			variants.push(wrap(defaultKeys, "win"), wrap(macKeys, "mac"), wrap(linuxKeys, "linux"));
		} else {
			continue;
		}

		opener.data = opener.data.replace(/ ?\($/, "");
	}

	if (variants.length) {
		// only pages with os_switch in their front matter get the picker, but
		// every page shows the shortcuts for the saved or detected OS
		const osPicker = sidebar.querySelector(".os-picker");
		const buttons = osPicker ? [...osPicker.querySelectorAll("button")] : [];
		const OSNames = ["win", "mac", "linux"];
		const StorageKey = "quickey-os";
		const platform = navigator.userAgentData?.platform || navigator.platform || "";
		const detectedOS = /mac|iphone|ipad/i.test(platform)
			? "mac"
			: /linux|cros/i.test(platform) ? "linux" : "win";
		const showOS = (os) => {
			for (const variant of variants) {
				variant.hidden = !variant.dataset.os.split(" ").includes(os);
			}

			for (const button of buttons) {
				button.setAttribute("aria-pressed", button.dataset.os === os);
			}
		};
		let savedOS;

		try {
			savedOS = localStorage.getItem(StorageKey);
		} catch (e) {}

		for (const button of buttons) {
			button.addEventListener("click", () => {
				showOS(button.dataset.os);

				try {
					localStorage.setItem(StorageKey, button.dataset.os);
				} catch (e) {}
			});
		}

		showOS(OSNames.includes(savedOS) ? savedOS : detectedOS);

		if (osPicker) {
			osPicker.hidden = false;
			sidebar.hidden = false;
		}
	}
})();
