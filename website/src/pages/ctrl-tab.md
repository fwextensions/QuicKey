---

layout: ../layouts/Doc.astro
title: Use ctrl-tab as a QuicKey shortcut
comments: true
os_switch: true

---

# Use <b><kbd>ctrl</kbd><kbd>tab</kbd></b> as a QuicKey shortcut

Do you wish Chrome had the same <b><kbd>ctrl</kbd><kbd>tab</kbd></b> tab navigation as Firefox?  There are two key features Chrome is missing:

- <strong>Switch to the previously used tab</strong>
  - Press <b><kbd>ctrl</kbd><kbd>tab</kbd></b> and then release both keys
- <strong>Select an open tab from a menu using the keyboard</strong>
  - Press <b><kbd>ctrl</kbd><kbd>tab</kbd></b> but then release just <kbd>tab</kbd>
  - Press <kbd>tab</kbd> repeatedly to select older tabs in the menu
  - Release <kbd>ctrl</kbd> to switch to the selected tab

*QuicKey* 2.0 now provides this functionality right out of the box using the default <b><kbd>alt</kbd><kbd>Q</kbd></b> shortcut (<b><kbd>ctrl</kbd><kbd>Q</kbd></b> on macOS).  To change that shortcut to <b><kbd>ctrl</kbd><kbd>tab</kbd></b>, which the *Keyboard shortcuts* screen normally blocks you from using, you'll need to use Chrome's developer tools.  Just follow the steps below.

1. <a name="option-1-1"></a>[Install QuicKey](https://chrome.google.com/webstore/detail/quickey-%E2%80%93-the-quick-tab-s/ldlghkoiihaelfnggonhjnfiabmaficg).

2. Click the <img src="../img/chrome-menu.png" style="height: 18px; vertical-align: text-bottom;"> button in the top-right of the browser window and then select *Manage Extensions*.

    <img src="../img/manage-extensions.png">

3. Then click *Keyboard shortcuts* in the top-left of the page. 

    <img src="../img/keyboard-shortcuts.png">

4. Press <b><kbd>ctrl</kbd><kbd>shift</kbd><kbd>J</kbd></b> (<b><kbd>cmd</kbd><kbd>opt</kbd><kbd>J</kbd></b> on macOS) to open the Chrome DevTools.

    <img src="../img/console-open.png">

5. Copy this block of code:

       chrome.developerPrivate.updateExtensionCommand({
           extensionId: "ldlghkoiihaelfnggonhjnfiabmaficg",
           commandName: "010-open-popup-window",
           keybinding: "Ctrl+Tab"
       });

    <button class="copy" onclick="copyCode(0)">Copy to Clipboard</button>

6. Click into the console area of DevTools and paste the code next to the `>`.

    <img src="../img/code-pasted.png">

7. Press <kbd>enter</kbd> to run it.

    <img src="../img/ctrl-tab-selected.png">

That's it!

Now you can press <b><kbd>ctrl</kbd><kbd>tab</kbd></b> to open the <em>QuicKey</em> popup window.  Keep holding <kbd>ctrl</kbd> to leave the window open as long as you like.  Press <kbd>tab</kbd> to move the selection down the list, or <b><kbd>shift</kbd><kbd>tab</kbd></b> to move the selection up.  Release <kbd>ctrl</kbd> to switch to the selected tab.

When the first tab is selected, you can also press <b><kbd>shift</kbd><kbd>tab</kbd></b> to move the focus up into the search box.  Then release <kbd>ctrl</kbd> and start typing to search for the desired tab.

Note that you'll naturally lose the <b><kbd>ctrl</kbd><kbd>tab</kbd></b> and <b><kbd>ctrl</kbd><kbd>shift</kbd><kbd>tab</kbd></b> keyboard shortcuts to move to the next or previous tab within the current window.  On Windows and Linux, you can still use <b><kbd>ctrl</kbd><kbd>pg dn</kbd> / <kbd>pg up</kbd></b> to move to the next/previous tab, and on macOS you can use <b><kbd>cmd</kbd><kbd>opt</kbd><kbd>→</kbd> / <kbd>←</kbd></b>.

<p class="edge">Also note that since you're using Microsoft Edge, the code above uses <code>mcjciddpjefdpndgllejgcekmajmehnd</code>, which is <em>QuicKey</em>'s extension ID in the Edge Add-ons store.  If you installed <em>QuicKey</em> from the Chrome Web Store instead, you'll need to replace that string with <code>ldlghkoiihaelfnggonhjnfiabmaficg</code>, its ID in the Chrome store.  To check which one you have, click <em>Details</em> under <em>QuicKey</em> on the <em>Manage Extensions</em> page and look at the <code>id=</code> part of the page's address.</p>

<p class="no-edge">(You should always be cautious about copying code from a website and running it in DevTools, but even if you don't know JavaScript, it's hopefully relatively clear what the snippet above is doing.  It's calling a private <code>updateExtensionCommand()</code> function to set a <b><kbd>ctrl</kbd><kbd>tab</kbd></b> keyboard shortcut for the <em>Open alt-tab-style popup</em> command.  The <code>"ldlgh..."</code> string is <em>QuicKey</em>'s extension ID, which you can see in its <a href="https://chrome.google.com/webstore/detail/quickey-%E2%80%93-the-quick-tab-s/ldlghkoiihaelfnggonhjnfiabmaficg">Chrome Web Store link</a>, so this code won't affect any other extensions you may have installed.)</p>

<p class="edge">(You should always be cautious about copying code from a website and running it in DevTools, but even if you don't know JavaScript, it's hopefully relatively clear what the snippet above is doing.  It's calling a private <code>updateExtensionCommand()</code> function to set a <b><kbd>ctrl</kbd><kbd>tab</kbd></b> keyboard shortcut for the <em>Open alt-tab-style popup</em> command.  The <code>"mcjc..."</code> string is <em>QuicKey</em>'s extension ID, which you can see in its <a href="https://microsoftedge.microsoft.com/addons/detail/quickey-%E2%80%93-the-quick-tab-s/mcjciddpjefdpndgllejgcekmajmehnd">Edge Add-ons store link</a>, so this code won't affect any other extensions you may have installed.)</p>


<script>
    if (navigator.userAgent.includes("Edg/")) {
    	for (const el of document.querySelectorAll("pre > code")) {
    		el.textContent = el.textContent.replace(/ldlghkoiihaelfnggonhjnfiabmaficg/g, 
    		    "mcjciddpjefdpndgllejgcekmajmehnd");
    	}

    	for (const el of document.querySelectorAll("p > a")) {
            if (el.textContent == "Install QuicKey") {
            	el.href = "https://microsoftedge.microsoft.com/addons/detail/quickey-%E2%80%93-the-quick-tab-s/mcjciddpjefdpndgllejgcekmajmehnd";
            }
    	}

        document.body.classList.add("edge");
    }
    
    
    function copyCode(
        index)
    {
        var copyFrom = document.createElement("textarea"),
            body = document.body,
            source = document.getElementsByTagName("pre")[index],
            result;

		if (source) {
			copyFrom.textContent = source.textContent;
			body.appendChild(copyFrom);
			copyFrom.select();
			result = document.execCommand("copy");
			body.removeChild(copyFrom);
	
			if (!result) {
				alert("The browser blocked the copy action for some reason.");
			}
		} else {
			alert("The code couldn't be found. Please copy it manually.");
		}
    }
</script>
