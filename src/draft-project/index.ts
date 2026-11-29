/**
 * Keeps the "New thread" draft in the project the sidebar is filtered to:
 * - on start, the app opens a draft in the most recently used project
 *   (`IndexDraftLanding` in `_chat.index.tsx`), whatever the sidebar shows;
 * - switching the sidebar's project leaves an open draft in its old project.
 * Either way an empty draft is swapped for the sidebar project's own draft, through
 * the sidebar's New thread button. A draft with any input is left alone.
 */

import { FolderSync } from "lucide";

import { activeRoute, readScopeLabel, scopeTrigger, startScopedNewThread, watchScope } from "../app.ts";
import { getDrafts } from "../drafts.ts";
import type { Extension } from "../extension.ts";
import styles from "./draft-project.css";
import { DraftProjectSettings } from "./DraftProjectSettings.tsx";
import { getState, subscribe } from "../store.ts";
import { draftProjectSettings } from "./settings.ts";

const DRAFT_ROUTE = /^\/draft\/[^/]+$/;
/** The header's project crumb (`ChatHeader.tsx`), labelled "New thread in <project>". */
const PROJECT_CRUMB = 'nav[aria-label="Thread breadcrumb"] button[aria-label^="New thread in "]';
const PROJECT_CRUMB_PREFIX = "New thread in ";
/** A draft already open when the bundle mounts this soon after load is the app's start draft. */
const STARTUP_MS = 10_000;

const draftProjectLabel = (): string | null =>
  document.querySelector(PROJECT_CRUMB)?.getAttribute("aria-label")?.slice(PROJECT_CRUMB_PREFIX.length) ?? null;

/** The scope names one known project, not several ("Projects: A, B" after Shift+pick). */
const isProject = (label: string): boolean =>
  Array.from(getState().projects.values()).some((project) => project.title === label);

/** Same test as the rail's pen: the draft's persisted composer has user content. */
const hasInput = (route: string): boolean => getDrafts().some((draft) => draft.path === route);

function mount(): () => void {
  const route = activeRoute();
  /** On the home route, or on the draft the app opened from it, not yet checked. */
  let landing = route === "/" || (DRAFT_ROUTE.test(route) && performance.now() < STARTUP_MS);
  /** Last known sidebar scope; undefined until the sidebar has rendered. */
  let lastScope: string | null | undefined;
  let busy = false;

  const check = () => {
    if (busy) return;
    const route = activeRoute();
    if (route === "/") landing = true;
    else if (!DRAFT_ROUTE.test(route)) landing = false;
    // Waits for the sidebar, and for the shell projects `isProject` reads.
    if (scopeTrigger() === null || getState().projects.size === 0) return;
    const scope = readScopeLabel();
    const scopeChanged = lastScope !== undefined && scope !== lastScope;
    lastScope = scope;

    if (!DRAFT_ROUTE.test(route)) return;
    const project = draftProjectLabel();
    if (project === null) return;
    const { onStart, followScope } = draftProjectSettings.get();
    const wanted = (landing && onStart) || (scopeChanged && followScope);
    landing = false;
    if (!wanted || scope === null || scope === project || !isProject(scope) || hasInput(route)) return;

    busy = true;
    void startScopedNewThread(scope).finally(() => {
      busy = false;
    });
  };

  check();
  const stopScope = watchScope(check);
  const stopStore = subscribe(check);
  return () => {
    stopScope();
    stopStore();
  };
}

export const draftProject: Extension = {
  name: "draftProject",
  title: "New thread project",
  description: "Keeps the New thread draft in the sidebar's project",
  icon: FolderSync,
  styles,
  mount,
  Settings: DraftProjectSettings,
};
