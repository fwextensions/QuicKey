# Controller refactor plan

This plan covers the code that runs in whichever context holds control: the
command and tab handlers in `src/js/shared/`, the settings they depend on, and
the calls between the worker, the popup and the options page. It was first
written against `dev` at c099c0a in October 2026. It was rewritten for
`dev` at 330ab80 (v2.5.2), then reviewed again on 2026-12-26 with `dev` at
a3b76a5 (v2.5.5). It's on the `v3` branch, which is kept rebased on `dev`.

Steps 1 to 7 are refactors. Behavior shouldn't change, and each step leaves
`npm run test:all` green and can ship on its own. The exceptions are steps 4a, 4b
and 6e, which are bug fixes, and 5, 6b and 6c, which say what they change.

Step 8 was added on 2026-12-30, after an architecture review of the finished
steps 1 to 7. Its pieces 8a, 8c and 8d are refactors too, and 8b says what it
changes.


## Status

| Step | What | State |
|---|---|---|
| 1 | Settings through `storage.onChanged` | done, checked in Chrome |
| 2 | One controller object and `popupLink` | done, checked in Chrome |
| 3 | Controller calls the popup through `popupApi` | done, checked in Chrome |
| 4 | Popup calls the controller over `ipc` | done, checked in Chrome |
| 4a | Stop the menu cutting off the popup's `ipc` channels | done, checked in Chrome |
| 4b | Take the `fix/menu-double-press` fix | done, now on `dev` too. The fix was checked on a Mac |
| 5 | The popup fills in its own state when it takes control | done, checked in Chrome |
| 6a | Command queue module | done, checked in Chrome |
| 6b | Menu-state module | done, checked in Chrome |
| 6c | One age policy for events | done, checked in Chrome, except for shortcuts pressed while Chrome is starting |
| 6d | One function that decides what each shortcut does | done, checked in Chrome |
| 6e | Hold presses until the popup page is ready | done, checked in Chrome |
| 7 | Cleanup | done, checked in Chrome |
| 8a | Rename `background.js` to `worker.js` | not started |
| 8b | The controller chooses between the menu and the popup | not started |
| 8c | A module for the worker's end of the popup's port | not started |
| 8d | A module for the page's end, and one list of the port's messages | not started |

Steps 1 to 7 are done. Step 8 waits for the next fix on `dev` and a rebase of
`v3` onto it. Repeat "Checks in Chrome" below after each step.

An earlier attempt at steps 1 to 4 is on `claude/optimistic-davinci-yit9ru`,
based on c099c0a. `dev` never took it, and has since moved 58 commits. Merging
that branch now conflicts in seven files. `commandHandlers.js` is the worst,
because `dev` rewrote much of it while that branch re-indented all of it. So
this plan redoes the work on current `dev`, in a different order, and uses the
old branch as a reference:

| Old commit | What it did | Reuse |
|---|---|---|
| 38e530d | tests that pin down the messaging behavior | port the tests |
| 5de980b | `createController()` and `popupLink` | `popupLink` ported; the factory wasn't, see the controller section |
| 82b325e | `popupApi` object in the popup | ported |
| eba5b67 | `bindApi()`, `createControllerClient()` | ported |
| 6227adb | settings from `storage.onChanged` | redone here as step 1 |
| f1bfba1 | controller interface over `ipc` | ported, without `reopenPopup` |

Three things from that branch no longer apply. `dev` removed `reopenPopup`
(317b80f), fixed the undefined `warn()` in `app.jsx`, and added its own
`menu-double-press.test.js`.


## What 2.5.x showed

Two bugs fixed in 2.5.0 and 2.5.1 came from each context keeping its own copy
of the controller's state. The first plan listed that as a risk. It's now the
main reason to do this work.

- **d5de1ae.** A worker that started while the popup held control read the
  settings at init, then missed a `settingChanged` message because it only
  listens once it has control. The popup handled the message and closed
  itself, and the worker took over with the old value. The fix added a
  `missedSettingChange` flag and a second `runtime.onMessage` listener.
- **ea74552.** The popup's copy of `popup-window.js` starts with
  `hideBehavior` at "behind". When the popup took control and loaded a stored
  "minimize", the setter saw a change and closed the popup. The same commit
  fixed a null `activeTab` in `hide()`, because a popup that takes control
  doesn't know the tab the worker recorded. The fix added
  `loadHideBehavior()` next to the setter.
- `popup-window.js` also has `refreshPopupID()` and `retryAfterResync()`,
  which recover when a context's copy of the popup's window and tab IDs is
  out of date.

Each fix patched one field. The cause is the same in all three: when control
passes from one context to the other, the new holder starts from its own
module-level defaults.


## Where things stand on `dev`

### State

| State | Where it lives |
|---|---|
| `startingUp`, `activeTab`, `navigatingRecents`, `navigateRecentsWithPopup` | `shared/state.js`, a mutable singleton that four modules read and write |
| `currentWindowLimitRecents`, `settingsLoaded`, `missedSettingChange` | module variables in `commandHandlers.js` |
| `lastOpenPromise`, `lastTogglePromise`, `lastRecentsCommandEnd`, `commandCount` | module variables in `commandHandlers.js`, until step 6a |
| `menuOpen`, `commandsEnabled`, `watchingMenuClose` | module variables in `commandHandlers.js`, until step 6b moved all but `commandsEnabled` |
| `ports`, `sendPopupMessage` | passed to `initEventController()`, then copied into module variables in both handler modules |
| `windowID`, `tabID`, `isVisible`, `isHiddenInTab`, `hideBehavior`, `lastActiveTab`, the popup's size | module variables in `popup-window.js`, one copy per context |
| `lastWindowID` | module variable in `tabEventHandlers.js` |

The popup still passes `ports: { popup: {} }` to `initEventController()`, a
dummy object that only exists to make `if (ports.popup)` true.

### Calls between contexts

| Direction | Messages | How |
|---|---|---|
| controller → popup or menu | `modifySelected`, `showWindow`, `tabActivated`, `stopNavigatingRecents` | port `postMessage` in the worker, or a direct `this.onMessage()` call when the popup holds control. A truthy return from `sendPopupMessage()` means it failed. |
| popup → controller | `getActiveTab`, `stopNavigatingRecents`, `executeAddTab` | `MessageTarget.sendMessage()`. A local `CustomEvent` when the popup holds control, otherwise `chrome.runtime.sendMessage()`. |
| options → controller | `settingChanged`, for four keys listed by hand | `chrome.runtime.sendMessage()` |
| popup or menu → worker | `closedByEsc`, `pickedItem` (a string, or an object with a `tabID`) | port `postMessage` |
| popup → popup-window | `show`, `hide`, `blur`, `resize` | `ipc` channel `popup-window`, or a direct call when the popup holds control |
| popup or menu → toolbar icon | `setColorScheme`, `setTabCount` | `ipc` channels `colorScheme` and `tabCount` |

### Ranked findings

1. **Each context keeps its own copy of controller state.** See the section
   above. Steps 1, 2 and 5.
2. **Five calling conventions between contexts.** Each has its own helper,
   message shape and return value. Two receivers pick an action with an
   `if` or `switch` on the message name. Steps 3 and 4.
3. **`commandHandlers.js` does four jobs in 754 lines.** It tracks whether
   the menu is open, queues and times commands, implements the commands, and
   mirrors settings. Whether the menu is open has three sources: `ports.menu`
   in `background.js`, `menuOpen` here, and the `__menu-open__` lock. The
   queue's `isStale`, `endPhase` and `commandTab` are passed as parameters
   through `openPopupWindow()` and `navigateRecents()`. `toggleRecentTabs()`
   is a 100-line promise chain that five commits since October have fixed.
   Step 6.
4. **Three clocks decide when an event is too old.** `sw.js` drops cached
   user events 2 s after they arrived. `controlledEvent.js` drops queued
   events 1 s after it queued them. `trackCommand()` drops commands 5 s after
   `handleCommand()` ran. For a replayed command that 5 s starts at the
   replay, not the key press. `background.js` reads
   `globalThis.replayedEventTime` for port connects, but `handleCommand()`
   doesn't. No bug is known to come from this. Step 6.
5. **Popup sizing is spread over three files.** `app.jsx`,
   `window-padding.js` and `popup-window.js` each hold part of it, and nine
   commits since October dealt with size, fit or placement. Not in this plan.
6. **`popup/app.jsx` is 1,749 lines with no tests of `App`.** Not in this
   plan. The small tested modules `dev` has pulled out of it
   (`is-row-visible.js`, `pointer-tracker.js`, `switch-to-tab.js`) are the
   pattern to continue.
7. **`recent-tabs.js` is 1,005 lines.** `navigate()` alone is about 240. It
   has tests, so it's lower priority. Not in this plan.
8. **`background/recent-tabs.js` imports from `popup/`,** and the popup
   imports eight modules from `background/`. Not in this plan.


## Target design

### The controller

`startController({ popupLink })` in `src/js/shared/controller.js`. The worker
and the popup page each call it once. It sets up the two handler modules,
claims control, and returns the controller: its `state`, the `api` the popup
calls, and `toggleRecentTabs()`. Only the context that holds the control lock
acts on events.

```js
const controller = startController({ popupLink });

controller.state		// startingUp, activeTab, navigatingRecents, and
				// copies of the two settings commands depend on
controller.api			// getActiveTab(), flushAddTab(), stopNavigatingRecents()
controller.toggleRecentTabs()
```

The first plan made this a `createController()` factory that closed over all
of the handlers' state. This version doesn't. The handler functions stay at
module level in `commandHandlers.js` and `tabEventHandlers.js`, and the state
that more than one module needs stays in `state.js`. There are three reasons.

- Wrapping the handlers in a factory re-indents all of `commandHandlers.js`.
  That's what made the October branch unmergeable, and `dev` changes that
  file most weeks.
- Each context already gets its own module graph, so module-level state is
  already one copy per controller.
- Four test files import `toggleRecentTabs` or mock `addTab` at module
  level, and keep working.

Variables that only one module uses, like the command queues and `menuOpen`,
stay private to that module. Step 6 is the time to revisit this, since it
splits `commandHandlers.js` anyway.

`popupLink` is how the controller reaches the popup or the menu. It replaces
`ports` and `sendPopupMessage`:

```js
const popupLink = {
	isPopupConnected() {},		// replaces `ports.popup`
	isMenuConnected() {},		// replaces `ports.menu`
		// resolves to whether the message was delivered
	notify(name, payload) {},
};
```

The worker builds it from the ports that `background.js` tracks. The popup
builds it around its own `App`, which removes the `ports: { popup: {} }`
dummy. `openPopupWindow()` checks the boolean from `notify()` instead of
treating any return value as an error.

The controller keeps `dev`'s `settingsLoaded` gate. On a cold start the
command that woke the worker runs before a settings read can finish, so
recents commands wait on that promise.

### Settings

The controller mirrors four settings so that it doesn't read storage on every
command: `showTabCount`, `hidePopupBehavior`, `currentWindowLimitRecents` and
`navigateRecentsWithPopup`. After step 1 it gets changes from
`chrome.storage.onChanged`:

- The holder applies each of those settings that changed. A changed
  `hidePopupBehavior` goes through the setter, which closes the popup so that
  it's recreated with the new behavior.
- A context that doesn't hold control notes that it missed a change, and reads
  the settings again when it takes control.
- The options page only saves. The four-key list in `app-container.jsx` goes
  away, and so do the `settingChanged` message, `noteMissedSettingChange()`
  and the extra `runtime.onMessage` listener.

The `settingChanged` message also woke a sleeping worker, which is how a
change made in the options page reached the toolbar badge when nothing else
was running. `sw.js` therefore registers an empty `storage.onChanged` listener
at the top level, so that a storage write still wakes the worker. The worker
reads the settings fresh at init, so the change that woke it doesn't need
replaying.

### Calls between contexts

Two interfaces, each a plain object of methods.

- **`popupApi`**, in the popup and the menu: `modifySelected`, `showWindow`,
  `tabActivated`, `stopNavigatingRecents`. The controller calls it through
  `popupLink.notify()`. In the worker that goes over the port that `init.js`
  connects. In a popup that holds control it's a direct call. The `switch` in
  `App.onMessage` goes away.
- **The controller's `api`**: `getActiveTab`, `flushAddTab`,
  `stopNavigatingRecents`. The popup calls it through a client built by
  `bindApi()`, which calls the popup's own controller when the popup holds
  control, and otherwise makes an `ipc` call to the worker. `MessageTarget`,
  the `local` flag and `handlePopupMessage()` go away.

```js
	// src/js/shared/api.js
export function bindApi(names, getLocal, callRemote)
{
	return Object.fromEntries(names.map((name) => [
		name,
		(...args) => (getLocal && control.isHeld())
			? Promise.resolve(getLocal()[name](...args))
			: callRemote(name, ...args)
	]));
}
```

`popup/popup-window.js` becomes a `bindApi()` call too.

The worker connects the `controller` channel and registers the `api` as its
receiver when `background.js` loads. Every remote call comes from the popup
and goes to the worker, because if the popup doesn't hold control, the worker
does. Two rules follow from how `ipc` works.

- **Only the popup window's page creates a client.** The menu runs the same
  `App`, but it must not connect the `controller` channel. A connect reaches
  every other page that has a channel of that name, and each of those drops
  its existing channel for the new port. The menu opening would leave the
  hidden popup page's calls going to the menu, which never answers.
- **The worker answers from load, not from when it takes control.** The
  October design held the answer until the worker had control. But a call
  only reaches a worker that isn't the holder when the popup made it in the
  moment after a worker died and before the popup took over. That call wakes
  a new worker, which then waits for control behind the popup. Holding the
  answer would leave the popup waiting until it closed. A fresh controller's
  answer, a null `activeTab`, is what the old runtime message gave.

When a channel drops during a call, `ipc` resolves the call with an `Error`
object. The client turns that into no answer.

### Transports after step 4

| Transport | Calls it carries | Between |
|---|---|---|
| Port from `init.js` | lifecycle: connect, disconnect, `closedByEsc`, `pickedItem` and `menuKey`, used to detect the menu's double-press, check a menu pick, and notice the popup page closing | popup or menu → worker |
| | `popupApi`, sent by `popupLink.notify()` | worker → popup or menu |
| `ipc` channels | `controller`: `getActiveTab`, `flushAddTab`, `stopNavigatingRecents` | popup → worker |
| | `popup-window`: `show`, `hide`, `blur`, `resize` | popup → worker |
| | `colorScheme`, `tabCount` | popup or menu → worker |
| Direct calls | the `controller` and `popup-window` calls, and `popupApi`, when the popup page holds control | within the popup page |

Runtime messages go away. Web locks also cross contexts, but they carry state,
not calls. `__control__` decides who holds control, `__menu-open__` says
whether the menu is open, and the storage locks serialize writes.

**Why the port stays.** `init.js` connects it before React loads, so the
worker sees the toolbar menu close even if the menu never finished loading.
That's how a double-press of the menu's shortcut (alt-E by default) toggles
tabs. The port already tells the menu and the popup apart, so the
controller's messages use it too.

**Why `ipc` and not runtime messages.** Waking the worker is the same either
way. The difference is what happens to the request while the worker starts.

- An `ipc` call made with no open channel stays queued in the caller's page.
  The connect that wakes the worker carries no data. Once `background.js`
  loads, its own `connect()` opens a port back, the queued calls go over it,
  and the reply returns on the same port.
- A runtime message is itself the event that wakes the worker. `sw.js` cached
  and replayed it, but its reply channel had closed by then, because the
  placeholder listener didn't return `true`. The caller got no result. Step 7
  removed that placeholder, since nothing sends runtime messages now.

`ipc` calls go from a page to the worker. A connect still reaches every other
context, so since step 4a the port's name says which side opened it. A page
turns away ports from other pages, and the worker keeps a channel for each page
that connects. A worker that starts while several pages are open reaches them
all with one port, and its answers go to every page on it. Calls are numbered
per page, so one page could take another's answer. That's harmless for
`tabCount` and `colorScheme`, whose results nothing reads, but only one page at a
time can have a `controller` or `popup-window` channel.

The reply gap could be fixed in `sw.js` instead, by having a
`runtime.onMessage` placeholder return `true` and keep the original
`sendResponse` for the replay. Runtime messages could then replace `ipc`. The
decision in October was to stay with `ipc` for now.

### Handing state over (step 5)

When a context takes control, it should start from what's true now, not from
module defaults. Settings already come from storage. The rest is short-lived:
`activeTab`, `navigatingRecents`, and the popup's window ID, tab ID, visibility
and size.

This doesn't need shared storage, because of who takes over in each case:

- **The popup takes over from a worker that died.** The popup page already
  knows most of that state. `popup-window.js` finds its window and tab IDs when
  the page loads, and `App` tracks `visible`, `navigatingRecents` and the
  window's size. It's also told the active tab when it's opened or shown. So
  `App` passes a snapshot of itself when its controller starts, with no async
  step.
- **The worker takes over from the popup.** That only happens when the popup's
  page is gone, so "no popup" is right, and those are the defaults.
- **A new worker replaces one that died with no popup open.** Again, the
  defaults are right.

The IDs found at load go stale if the popup is later moved between windows, as
happens when it's hidden in a tab, so `takeOver()` in `popup-window.js` looks them
up again. The visibility and size are set right away, and the functions that use
the window ID wait for the lookup.

A hidden popup doesn't know the active tab, so the controller queries for it.
Nothing waits on that.

Three things stay. `refreshPopupID()` and `retryAfterResync()` still recover when
the window changes without either context knowing, like when the user drags the
popup's tab. `loadHideBehavior()` separates reading the setting from changing it,
which the snapshot doesn't affect.

The earlier proposal was to keep this state in `chrome.storage.session`. It
would work, but adds a read to taking control that early commands would have to
wait on.

### Should the popup take control at all?

Having only the worker handle events would remove the control lock,
`controlledEvent.js`, `bindApi()` and all of step 5, and most of the bugs that
come from two copies of the state. It was considered in the 2026-12-26 review
and rejected because of the worker's start time. On a profile with about 2,200
tabs, opening the popup from a cold start took 1 to 3 s in the October logs.
Creating it with a warm worker took 200 to 240 ms.

### PR 168

`feature/controller-handoff` had the worker hand control to the popup page as
soon as it was ready. That isn't in this plan. It makes the popup the usual
holder, and a frozen page would keep the lock without running anything, which
that branch handled with a check that needs Chrome 132. The manifest allows
119. Step 6d uses the idea behind its `popupSession.js`, but not its tracked state.


## Before and after

These diagrams show only how one context calls another. Callers are on the
left, receivers on the right. Each hexagon is a separate way of making a
cross-context call, with its own conventions. The port's lifecycle messages
aren't shown, since they don't change.

| | Now | After step 4 |
|---|---:|---:|
| Calling conventions (helper, message shape, return value, who answers) | 5 | 2 |
| Receivers that dispatch on a message name with `if` or `switch` | 2 | 0 |
| `control.isHeld()` checks that choose a message path | 3 | 2 |
| Return conventions | 3 (response, none, truthy = failed) | 1 (a promise) |
| Transports (port, runtime messages, `ipc`) | 3 | 2 |

### Now

```mermaid
flowchart LR
    APP["Popup page"]
    OPT["Options page"]
    CW["Worker's handlers"]
    CP["Popup's handlers,<br/>when it holds control"]

    M1{{"sendMessage(name, payload, local)<br/>held: local CustomEvent<br/>else: runtime.sendMessage"}}
    M2{{"raw runtime.sendMessage<br/>settingChanged"}}
    M4{{"sendPopupMessage() to port<br/>truthy return = failed"}}
    M5{{"sendPopupMessage() calls<br/>App.onMessage() directly"}}
    M6{{"popup-window bridge<br/>held: direct, else: ipc"}}

    R1["handlePopupMessage<br/>if/else on the name"]
    R3["App.onMessage<br/>switch on the name"]
    R4["popupWindow"]

    APP --> M1 --> R1
    OPT --> M2 --> R1
    CW --> M4 --> R3
    CP --> M5 --> R3
    APP --> M6 --> R4

    classDef mechanism fill:#fde2e2,stroke:#c0392b,color:#000
    class M1,M2,M4,M5,M6 mechanism
```

### After step 4

```mermaid
flowchart LR
    APP["Popup page"]
    CTRL["Controller, in whichever<br/>context holds control"]

    B{{"bindApi()<br/>held: direct call<br/>else: ipc call"}}
    N{{"popupLink.notify(name)<br/>resolves to delivered"}}

    R1["controller.api"]
    R3["popupApi"]
    R4["popupWindow"]

    APP --> B
    B -- "controller channel" --> R1
    B -- "popup-window channel" --> R4
    CTRL --> N --> R3

    classDef mechanism fill:#dff3e4,stroke:#1e8449,color:#000
    class B,N mechanism
```

The options page drops out of the second diagram. It saves settings, and the
controller picks them up from `storage.onChanged`.


## Steps

### Step 1: settings through `storage.onChanged`

First because it's the smallest, and because it removes the d5de1ae
workaround. It changes `commandHandlers.js` in place and doesn't need the
controller object.

1. Fire `storage.onChanged` from the chrome fake's `storage.local`, the way
   Chrome does.
2. In `commandHandlers.js`, listen to `storage.onChanged`. Apply the changed
   settings when this context holds control. Otherwise set
   `missedSettingChange`.
3. Remove the `settingChanged` branch of `handlePopupMessage()`,
   `noteMissedSettingChange()` and its `runtime.onMessage` listener.
4. Remove the message and the key list from `options/app-container.jsx`.
5. Register an empty `storage.onChanged` listener in `sw.js`.

Tests: a change is applied once, by the holder. A storage write that doesn't
touch those settings does nothing. A waiting worker rereads the settings when
it takes control after a change, and doesn't when nothing changed.

### Step 2: one controller object

Add `startController()` and `popupLink`, as described above. Replace
`handlePopupMessage()` with the controller's `api` object. Move
`currentWindowLimitRecents` into `state.js` next to the other mirrored
setting. Transport stays as it is, with `eventController.js` reduced to
`MessageTarget`.

Tests: `background-popup-link.test.js` loads the real `background.js` and
checks that the controller's messages go over the popup's port, go to the
menu when it's open, and close the popup when they can't be delivered.

### Step 3: `popupApi`

Port 82b325e. Replace the `switch` in `App.onMessage` with a `popupApi`
object that both the port listener and the popup's own `popupLink` call. Drop
the `focusSearch` case, which nothing has sent since it was added in 2020.

### Step 4: controller interface over `ipc`

Port eba5b67 and f1bfba1, without `reopenPopup`. Add `bindApi()` and
`createControllerClient()`. Delete `MessageTarget`, `eventController.js`,
`handlePopupMessage()` and the `local` flag. Rewrite `popup/popup-window.js`
with `bindApi()`.

Tests: a popup that holds control calls its own controller. One that doesn't
makes an `ipc` call. The worker answers from its controller's state, and
answers even before it holds control. A call dropped with its channel gives
no answer.

### Step 4a: the popup's `ipc` channels

`app.jsx` connects `tabCount` and `monitor-color-scheme.js` connects
`colorScheme`, in the menu as well as the popup window. Opening the menu while
the hidden popup page existed cut the popup page off in two ways. The popup page
swapped its channel to the worker for one to the menu, and the worker, which kept
one channel per name, dropped the popup's. The popup's calls were then lost until
the worker restarted. The badge count or icon color could go stale.

Tests: `ipc-pages.test.js` runs the real `ipc.js` in several contexts, and covers
the menu opening and closing, and the worker restarting with both pages open.

### Step 4b: the menu's double-press

The fix from `fix/menu-double-press` (df21ac1) was held out of 2.5.2 to wait for
a Mac test. It's now on `dev` (44fe04d, 0a6d34b), so that a 2.x release gets it, and
reaches `v3` from there. Before it, a double-press toggle ran in the worker even
when the popup had control, and waited a full second for an activation it never
saw. The worker still does the toggle, but now adds the active tab itself and
doesn't wait.

The menu's page also reports the keys it sees, as `menuKey` messages on its port,
so a double-press is timed from the key press. `double-press.js` decides, and calls
`controller.toggleRecentTabs()`.

### Step 5: the popup fills in its own state

See the design section. `App` passes `getHandoff()` to `startController()`, which
calls it when the page gets control, before any waiting events are handled.

Unlike the other steps, this changes behavior. Before it, a popup page that took
control while it was showing thought it was hidden. The previous tab shortcut
switched tabs behind it instead of moving the selection, and if the user was
navigating recents, the tabs they passed through were recorded as visits.

### Step 6: split `commandHandlers.js`

In five pieces, each committed separately.

#### 6a: command queue module

`shared/commandQueue.js` owns `trackCommand()` and staleness.
`createCommandQueue()` makes each of the two queues. Every command gets one
context object, `{ receivedTime, tab, isStale(), endPhase() }`, instead of
`isStale`, `endPhase` and `commandTab` as separate parameters.

Opening the popup to navigate recents still ignores staleness, as it did before.
`navigatingRecents` is already set by then, so giving up would leave it stuck on.

#### 6b: menu-state module

`shared/menuState.js` owns whether the menu is open. It replaces `ports.menu` and
`menuOpen`, and holds the code that checks the `__menu-open__` lock, which it asks
when it hasn't seen a menu's port close. `background.js` gets the menu's port from
it, and `commandHandlers.js` passes it functions to call when the menu opens and
closes.

Behavior change: a late disconnect from an old menu's port no longer marks a
newly opened menu as closed. The tab picked in the old menu is still added to the
recents right away.

#### 6c: one age policy for events

A command's age is measured from when the event arrived. That time was lost twice on
a cold start, once in the `sw.js` replay and again in the queue in
`controlledEvent.js`. Both now pass it on through `shared/eventTime.js`, and
`handleCommand()` and `double-press.js` read it with `getEventTime()`. The 1 s limit
in `controlledEvent.js` still counts from when it queued the event, or a slow start
would drop shortcuts that are still wanted.

Behavior change: the 5 s limit on a command includes the worker's start, so very
slow starts may drop more presses.

#### 6d: one function that decides what each shortcut does

A pure function takes the popup's state and the shortcut, and returns what to do.
The idea is from `popupSession.js` on `feature/controller-handoff`, but that isn't
ported as it is. It remembers whether the popup is visible or hidden, which can go
stale like the other copies of state that this plan removes. It would also move the
selection where the shortcut now shows the popup again, when the popup is open but
another window has the focus. And it predates the devtools and multi-monitor
handling. So the function gets the state read when the press is handled, as before.

It's `getShortcutAction()` in `shared/shortcutActions.js`. `openPopupWindow()` and
`navigateRecents()` in `commandHandlers.js` read the state, call it, and carry out
the action it returns. Three things stay out of it:

- The toggle, which always does the same thing.
- Ignoring shortcuts while the menu is open, which `handleCommand()` does before
  queuing any of them.
- Whether the popup has connected when navigating in it. That's checked after the
  pending tab has been added to the recents, since a popup that was still opening
  can connect in the meantime.

The old and new code did the same thing for each shortcut in every combination of
state, 30,720 cases in all.

#### 6e: hold presses until the popup page is ready

A press that arrived before the popup's page had added its message listener was
lost, and one that arrived before the page's port connected closed the popup. Both
are from reading the code, and haven't been reproduced in Chrome. 2e4cbe2 only
covered presses that arrive after the listener is added. A press that arrived after
that but before the tabs had loaded was lost too, since loading them resets the
selection.

The page now posts `popupReady` on its port once its first list of tabs has loaded.
Until then, `popupLink` in `background.js` holds `modifySelected` and
`showWindow`, which are the messages that shortcuts send, and says they were
delivered.

- Held messages are dropped after 5 s, or when the popup is hidden or closed.
- A popup whose page hasn't connected 10 s after its window was created is still
  closed by the next press.
- `getShortcutAction()` treats a popup that's still opening as focused. Its tab may
  not have a URL yet, which made it look like some other tab had the focus.
- A page says it's ready again when a restarted worker connects a new port to it.

### Step 7: cleanup

Nothing sends runtime messages after step 4, so `sw.js` no longer caches
`runtime.onMessage`. It's also gone from the event lists in
`sw-event-cache.test.js` and `sw-load-failure.test.js`. `sw-closed-port.test.js`
didn't need a change, since it only uses the ports' own `onMessage`.

### Step 8: a module for each end of the popup's port

This is candidate 1 of the review in `.plans/architecture-review-2026-12-30.html`.
`popupLink` has two adapters, and neither is a module. The worker's is about 110
lines of state and listeners spread through `background.js`. The page's is
written inline in `App.componentDidMount()`, which no test runs. Step 6b gave the
menu's port a module, `menuState.js`. This does the same for the popup's port, at
both ends.

Every piece edits `background.js`, `app.jsx` or `commandHandlers.js`, the three
files `dev` changes most. So don't start until the next fix is on `dev` and `v3`
has been rebased onto it.

There are four pieces, each committed separately, in this order.

#### 8a: rename `background.js` to `worker.js`

The name is from before the service worker. `sw.js` keeps its name, since the
manifest points at it, and it only holds events until the rest has loaded.

Renamed with the file:

- its entry and output name in `build/scripts/build.mjs`
- the `importScripts()` call in `sw.js`
- `globalThis.backgroundLoaded`, which becomes `workerLoaded`
- the imports and mentions in about 20 test files, and the two test files named
  after it

Two names stay as they are:

- The `background/` folder. The popup and options pages import nine of its
  modules, so it's the shared folder in all but name. That's finding 8 above.
- `trackers.background`. Its name is sent to analytics as `/background.html`, and
  changing it would split the history.

#### 8b: the controller chooses between the menu and the popup

`popupLink` only reaches the popup. `isMenuConnected()` goes, and `notify()` no
longer sends to the menu first. `menuState` gets a `notify()` that posts to the
menu's port, which it already owns in every context. The controller reads
whether the menu is connected from `menuState`, and sends each message to the
page it's for:

| Message | Goes to |
|---|---|
| `modifySelected` | the menu if it's open, or else the popup, as now |
| `showWindow` | the popup, as now |
| `stopNavigatingRecents` | the popup, always |
| `tabActivated` | the menu if it's open, or else the popup, and only when a popup page exists, as now |

The rule that the menu comes first was in the worker's adapter only. The page's
adapter said there was never a menu, though `menuState` in that page does track
the menu's port.

Behavior changes:

- When the popup page holds control and the menu is open, a message for the menu
  reaches the menu. It went to the popup page before.
- `stopNavigatingRecents` always reaches the popup. The worker sent it to the menu
  when the menu was open, so the popup's `navigatingRecents` flag stayed set, and
  the popup doesn't hide on blur while it is. That took a toggle queued while
  navigating recents, with the menu opened before it ran. It's from reading the
  code, and hasn't been reproduced in Chrome.

The popup doesn't depend on the messages the menu takes. It ignores
`tabActivated` while it's hidden, and `showWindow()` reloads the tabs each time
it's shown. `modifySelected` carries no state.

Tests: the two menu cases in `background-popup-link.test.js` move to tests of the
controller, which connect a `menu` port to the real `menuState`. New cases cover
the popup page holding control with the menu open, and `stopNavigatingRecents`
reaching the popup while the menu is open. The fake in `test/support/popup-link.js`
loses `menuConnected`.

#### 8c: the worker's end

`createPopupLink({ popupWindow })` in `src/js/background/popup-link.js` returns the
`popupLink` that `worker.js` passes to `startController()`. It's a function that
takes the popup window, not a module of top-level state like `menuState.js`, so a
test can give it a small fake and get fresh state each time. The reason this plan
gave for avoiding a factory was re-indenting `commandHandlers.js`, and this is a
new file.

It owns everything the worker knows about the popup's page:

- the page's port, through its own `runtime.onConnect` listener for ports named
  `popup`
- whether the page is ready, and how long a new window's page has to connect
- the held messages, their age limit, and dropping them when the popup is hidden
  or closed
- closing the popup's window when its page's port disconnects
- connecting to a popup page that was already open when the worker started

`worker.js` keeps a listener for what concerns both ports, which is clearing
`startingUp` and `state.activeTab`, and for the menu's pick check and
double-press.

The connect to an open popup page dispatches a fake `runtime.onConnect` now, which
every listener in the worker gets. The new module can call its own handler
instead. Check that `worker.js` still clears `startingUp` and `state.activeTab`
for that port, as it does through the dispatch.

Tests: a new test at the module's interface, with a handmade port and a fake
popup window. The held-message cases move there from
`background-popup-link.test.js`. That file keeps one or two cases that load
`worker.js` to check the wiring, and loses the rest.

#### 8d: the page's end, and the port's messages

`src/js/popup/worker-link.js` is the page's connection to the worker. The popup
page and the menu's page both use it. It owns:

- the port that `init.js` connected
- swapping to the port a new worker connects, in the popup page
- telling the worker the page is ready, and again after a swap
- reporting a pick or an esc
- handing the controller's messages to `popupApi`
- the `popupLink` that makes direct calls, for the page's own controller

`App` keeps `popupApi`, `getHandoff()` and the call to `startController()`, since
those read its own fields.

`src/js/shared/port-messages.js` names the port's messages and the two port
names. Both ends import it, and so do `double-press.js` and `main.js`. A message
is always an object with a `message` key. Now some are bare strings, and two
parsers accept either. `MaxPopupLifetime` in `double-press.js` becomes
`MaxMenuLifetime`, since it times the menu.

`init.js` is a static script and can't import, so it keeps its literals. A test
reads its source and checks the port names, the lock name and the shape of
`menuKey` against the modules that depend on them.

Tests: `worker-link.js` on its own, with a handmade port. Then both real ends
joined by a connected pair of ports, from a new helper in `test/support/`. That
covers a press held until the page says it's ready, and the port swap and second
`popupReady` after a worker restart. Neither has a test now. The chrome fake's
`connect()` stays as it is.


## Risks and open questions

- **`storage.onChanged` and the worker.** With a listener registered, Chrome
  wakes the worker for every storage write, including the popup's writes
  while it holds control. Tab events already wake it at those moments, so
  this shouldn't add wake-ups in practice. It hasn't been measured in Chrome.
- **The size of each change event.** The settings are stored under the same
  `data` key as the recents, so every recents update sends the old and new copies
  of all of it to each context that listens. If that shows up on a profile with
  many tabs, give the settings a key of their own.
- **A call in the gap between holders.** A popup call made just as the worker
  dies can still be lost if the port's disconnect hasn't been delivered yet.
  The same has always been true of the `popup-window` calls.
- **Receivers registered at import time.** `toolbar-icon.js` registers its
  `colorScheme` and `tabCount` receivers when the module loads, in every
  context that imports it, the popup included. Moving them into `start()`
  would make them follow control.
- **`startingUp` in the popup.** `onStartup` runs in the worker and sets the
  worker's copy. A popup that holds control never sees it. That's fine, since
  the page connecting its port clears the flag in the worker too.
- **Updates while the popup has control.** `background.js` waits to reload for an
  update until `popupWindow.isVisible` is false. A worker that started after the
  popup took control always sees false, so it can reload while the popup is
  showing. Step 5 doesn't change this.
- **Timing.** The open and toggle queues depend on what is awaited. The
  regression suite has to stay green after every step, along with manual
  checks of repeated alt-Q, held alt-S, double-press alt-E, navigating with
  the popup, and a slow worker start with `VITE_WORKER_START_DELAY`.


## Checks in Chrome

Do these with the worker in control, then again after hiding the popup and
leaving the worker idle for about a minute, so the popup page has control.

- Change the hide behavior, tab count and both recents settings in Options. Each
  should apply right away.
- Open the popup, press its shortcut again to move the selection, and press it
  quickly several times.
- Navigate recents with and without the popup showing.
- Press a shortcut while the popup is still opening.
- With the popup hidden, open and close the menu, then open some tabs and show
  the popup. The badge count should be right.
- Switch the system between light and dark after opening the menu. The icon
  should follow.
- With the popup showing and the worker stopped (from `chrome://serviceworker-internals`),
  press the previous tab shortcut. It should move the selection. Then press Esc, and
  open the popup again. It should be the same size, and the active tab shouldn't be
  in the list. Try this with each hide behavior.
- Double-press the menu's shortcut a few times in a row. Each one should switch to
  the previous tab right away.

For step 8b, with the popup page in control:

- Open the menu and use the shortcuts that move its selection. The selection
  should move in the menu, and the popup shouldn't appear.
- Start navigating recents in the popup, open the menu and close it, then press
  the toggle shortcut. The popup should hide when the tab switches.

For steps 8c and 8d, with the popup showing, stop the worker and press the
popup's shortcut. The selection should move down once, which shows that the new
worker connected to the page and the page said it was ready again.
