# t3code-extensions

Custom extensions for the [T3 Code](https://github.com/pingdotgg/t3code) desktop nightly, bundled
into one script injected into the app as `/custom.js`.

| Extension | Folder | What it does |
| --- | --- | --- |
| Project rail | `src/rail/` | Discord-style project rail on the left edge |
| Usage bar | `src/usage/` | Provider usage limits in the thread header |
| New thread project | `src/draft-project/` | The New thread draft follows the sidebar's project, on start and when it changes |
| Auto-groups | `src/groups/` | Puts new threads in the app's thread groups by asking a model |

Shared code lives in `src/`: the backend connection (`connection.ts`, `protocol.ts`), the shell
projection of projects and threads (`store.ts`), app DOM helpers (`app.ts`), and settings
(`settings.ts`). Each extension exports an `Extension` (`{ name, title, description, icon,
styles, mount, Settings? }`) from its `index.ts` and is listed in `src/host.ts`, which mounts the ones
switched on. `mount` returns its cleanup, so an extension can be switched off without a reload.
An extension that needs the socket registers with `onSession`, which also returns a stop.

## Project rail

One icon per project:

- Clicking a project filters the app's sidebar to it (it drives the sidebar's own project picker).
- A red badge counts threads waiting for you (approval, input, a plan ready in plan mode) plus finished
  runs you haven't opened (a finished side chat flags its parent thread); clicking it opens the first one.
- An amber pen marks a project with an unsent composer draft; clicking it opens the draft.
- A spinning ring shows a project with a running agent, side chats included.
- Projects can be reordered by drag and drop, or follow the app sidebar's own sort.
- The button at the bottom switches between a narrow rail (icons) and a wide one (icons with project
  names); also under Appearance in its settings (`width`: `narrow` | `wide`).
- In the narrow rail, hovering a project shows its name and activity in a tooltip; switch it off
  under Appearance (`tooltips`) to get the plain native title instead.
- The gear at the bottom opens the rail's section of the Extensions settings: pick the order, move
  projects up and down, and switch a project off to hide it from the rail. It stays in the app's
  own project picker. The divider buttons on a project put a separator above
  (`dividersAbove`) or below (`dividersBelow`) it on the rail; it moves with the project.

## Usage bar

A chip per provider instance that reports subscription limits, showing what's left of each window.
Clicking a chip refreshes it; chips can be reordered by drag and drop. Limits are re-probed every few minutes while the window is
visible. Its settings section picks the chip style (compact %, bars, or both), whether the reset time
shows, the refresh interval, which providers appear, and which of each provider's windows appear
(`hiddenWindows`; a provider with every window off drops off the bar).

## New thread project

Keeps the "New thread" draft in the project the sidebar is filtered to. Two switches in its settings
(`draftProject` in the settings file), both on by default:

- **On start** (`onStart`): at start (or whenever the home route opens), the app opens a draft in the
  most recently used project, whatever the sidebar shows. The draft moves to the sidebar's project.
- **Follow the sidebar** (`followScope`): picking another project in the sidebar (or the rail) while a
  new-thread draft is open moves the draft to that project.

Only an empty draft moves; one with text or attachments stays where it is. Nothing moves with
"All projects" or several projects picked. It moves by clicking the sidebar's New thread button,
which opens (or reopens) the scoped project's own draft; the project is read from the draft header's
"New thread in <project>" crumb.

## Auto-groups

Fills the app's thread groups (Labs → Thread groups, which must be on: the server refuses every group
change while it is off). It is switched on per project in its settings (Extensions → Auto-groups, or
`groups.projects`, a list of project ids, in the settings file); every project is off by default.

When a new thread's first run finishes and it has no group, a model is asked whether it belongs with
other threads of the project. It gets the title, first message, the project's
groups and its other threads with their groups. The thread joins an existing group, or a new one
(`t3ext-ai-<uuid>`) only when at least one ungrouped thread joins too. Only threads made after the
project was switched on count, and each thread is asked about once, so one you move yourself stays
where you put it. Groups are only ever joined, never changed.

The sidebar lists a group at its oldest member's place, so a new thread joining an old group would
sink with it. After grouping, the group moves to the top of Active, as dragging its heading there
would (`thread.active.reorder` on its Active members), with the new thread first inside it and the
other members keeping their order. A pinned or settled member can't be reordered; if it is the
group's oldest, it may keep the group lower.

The agent asks through T3 Code itself, in a side chat of the new thread titled `Auto-group`: it forks
one (`thread.fork` with `sideChat`), switches it to approval-required (so it can't act) and default
mode, and sends the prompt on the chosen model with a fresh context (`freshContext`), so the thread's
history isn't resent. It reads the JSON reply and deletes the side chat; one left behind by a window
that closed mid-ask is deleted later. It is a real run, so anything hooked to finished runs
sees it, e.g. a t3code-listener hook can skip it with `"match": { "titlePattern": "^(?!Auto-group$)" }`.
It only runs while an app window is open; a Web Lock keeps windows from doing the same thread twice.
Applied groups are logged to the console as `[t3ext] agent group`.

Agent settings:

- **Model**: any model of an enabled provider; defaults to `claudeAgent` / `claude-haiku-5-5`.
- **Custom prompt**: off uses the built-in prompt, shown read-only. On, the prompt is editable, with
  `${title}`, `${firstMessage}`, `${project}`, `${groups}` and `${threads}` filled per
  thread; switching it off keeps your text for later.

## Settings

The app's Settings gets an **Extensions** item in its nav (`src/settings-page/`). It switches
extensions on and off, live, in a list beside the picked extension's own `Settings`, laid out
like the app's Providers page. The app's settings
routes are fixed, so the page is drawn over the current section rather than being a route of
its own.

All extensions share `~/.config/t3code-extensions/settings.json`, one object per extension:

```json
{
  "extensions": {
    "disabled": ["<extension name>"]
  },
  "rail": {
    "projectSort": "manual",
    "projectOrder": ["<project id>", "..."],
    "hiddenProjects": ["<project id>"],
    "dividersAbove": ["<project id>"],
    "dividersBelow": ["<project id>"]
  },
  "usage": {
    "order": ["<provider instance id>", "..."],
    "hiddenProviders": ["<provider instance id>"],
    "refreshMinutes": 6,
    "chipStyle": "barsAndPercent",
    "showReset": true
  }
}
```

The file is read through the backend (`projects.readFile` / `projects.writeFile`), since the page
itself can't touch the disk. The server only writes inside registered projects, so
`~/.config/t3code-extensions` has to be added as a project once; the rail leaves it out. It is read once when the app starts, so hand edits need a window reload;
unknown keys are kept. A copy in `localStorage` covers the moment before the socket is up, and
changes made while offline are written once it reconnects. Each extension reads its own section
through `settingsSection(key, decode)`.

`usage.order` is the drag order of the provider chips in the header usage bar. `usage.refreshMinutes`
is one of 6, 15, 30, or 0 (off: refresh only on click); the default 6 is just over the server's
5 minute Claude probe cache. `usage.chipStyle` is `"percent"`, `"bars"`, or `"barsAndPercent"`.

`rail.projectSort` is `"manual"` (the rail's own `projectOrder`) or `"app"`, which mirrors the sidebar's
"Sort projects" choice: last user message, created at, or the sidebar's manual drag order. The rail
reads that from the app's client settings and UI state, rechecking after clicks and key presses.

## How it works

- **Data**: the bundle opens its own WebSocket to the app's backend and subscribes to
  `orchestration.subscribeShell`, the same projects/threads projection the app's sidebar uses. It
  authenticates with the bearer token the desktop preload bridge hands the page
  (`desktopBridge.getLocalEnvironmentBearerToken`), exchanged for a `/ws` ticket, so no pairing is
  needed. In a plain browser tab it uses the session cookie instead.
- **Drafts** never reach the server; the rail reads them from the app's `localStorage`
  (`t3code:composer-drafts:v1`) and re-reads whenever the app writes that key.
- **Layout**: `rail/rail.css` shifts the app's `#root` right by the rail's width.

It reads app internals (wire format, sidebar selectors, storage keys), so a nightly that reshapes those
can break them; the relevant spots are commented in `src/`.

## Build

```bash
npm ci
npm run build       # dist/custom.js
npm run watch       # rebuild on change
npm run typecheck
```

## Install

`scripts/t3code-nightly.sh` in [nixos-share](https://github.com/FreeWall/nixos-share) builds this project
and symlinks `dist/custom.js` into the installed nightly (`--update` or `--inject`). It looks for the
project at `~/projects/FreeWall/t3code-extensions`, or `$T3CODE_EXTENSIONS`.
