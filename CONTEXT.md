# QuicKey

QuicKey is a browser extension for switching tabs, by searching them or by stepping
through them in order of most recent use. This glossary fixes the words used for its
running parts and for what the user does with shortcuts.

## Language

### Contexts and control

**Context**:
One running copy of the extension's code: the worker, the popup page, the menu page or
the options page. Each context has its own copy of all state.
_Avoid_: process, view

**Worker**:
The extension's service worker context, which the browser starts for an event and stops
when it's idle.
_Avoid_: background, background page

**Control**:
The right to act on tab events and commands. Exactly one context has it at a time.

**Holder**:
The context that has control now. It's the worker, or the popup page when the worker
has stopped.

**Controller**:
The part of the extension that handles tab events and commands. Every context that can
be the holder has one, and only the holder's acts.

**Takeover**:
The moment a context that was waiting for control gets it.

**Handoff**:
What a popup page knows about itself and supplies at its takeover, so that its
controller doesn't start from defaults.
_Avoid_: snapshot

**Cold start**:
A worker start caused by the event that the worker then has to handle.

### Popup and menu

**Popup**:
QuicKey's own window, opened by a shortcut. It's hidden and reused, not closed.
_Avoid_: window on its own, popup for the menu

**Popup page**:
The page inside the popup. It stays loaded while the popup is hidden, which is why it
can become the holder.

**Menu**:
The list that drops down from the toolbar icon. Its page exists only while it's open,
and never holds control.
_Avoid_: popup, action popup, browser action

**Popup link**:
The controller's connection to the popup page, through which it tells the page what to
do and learns whether it's there and ready. The menu isn't reached through it.

**Worker link**:
A page's connection to the worker, through which the popup page or the menu's page
says what happened in it: that it's ready, that the user picked a tab, or that the
user dismissed it.

**Ready**:
A popup page is ready once it has loaded its first list of tabs, so a press has
something to act on.

**Hide behavior**:
What the popup does when it's dismissed: go behind other windows, move into a tab, or
minimize.

### Shortcuts

**Command**:
What the user asks for by pressing a shortcut, like opening the popup.

**Press**:
One press of a shortcut, with the time it happened.

**Action**:
How a command is carried out, given what's open when its press is handled. The user
never chooses between actions.

**Stale**:
A press is stale when it's too old to act on, because the user has stopped waiting
for it.

**Double-press**:
A second press of the menu's shortcut soon after the first. It closes the menu and
toggles.

### Recents

**Recents**:
The tabs in order of most recent use.
_Avoid_: MRU list, history

**Toggle**:
Switching to the previous tab in the recents.

**Navigating recents**:
Stepping back and forth through the recents one press at a time, until the user settles
on a tab.

**Dwell time**:
How long a tab has to stay active before it counts as used and moves to the top of the
recents.
