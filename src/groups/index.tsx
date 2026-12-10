import { Group } from "lucide";

import type { Extension } from "../extension.ts";
import { getState, subscribe } from "../store.ts";
import { agentSince, cleanUpSideChats, groupByAgent, isAgentCandidate } from "./agent.ts";
import { groupsEnabled, watchGroupsEnabled } from "./groups.ts";
import { GroupsSettings } from "./GroupsSettings.tsx";
import { groupsSettings } from "./settings.ts";
import styles from "./groups.css";

/** Only threads made after grouping was switched on in their project count. */
function syncAgentSince(): void {
  const projects = new Set(groupsSettings.get().projects);
  for (const id of getState().projects.keys()) {
    const on = projects.has(id);
    if (on && agentSince.get(id) === undefined) agentSince.set(id, new Date().toISOString());
    else if (!on && agentSince.get(id) !== undefined) agentSince.delete(id);
  }
}

/**
 * Hands each new thread of an enabled project to the agent once its first run ends. Every
 * window runs this; a Web Lock shared by the app's windows keeps them from doing it twice.
 */
/** Shared by the app's windows: one asks at a time, and none deletes a side chat another is using. */
const LOCK = "t3ext:autogroup:agent";

function watchThreads(): () => void {
  let stopped = false;

  /** Threads this window has handed to the agent, so a store update doesn't queue one twice. */
  const queued = new Set<string>();
  const scan = () => {
    if (stopped || getState().status !== "live" || !groupsEnabled()) return;
    syncAgentSince();
    for (const thread of getState().threads.values()) {
      const since = agentSince.get(thread.projectId);
      if (since === undefined || queued.has(thread.id) || !isAgentCandidate(thread, since)) continue;
      queued.add(thread.id);
      void navigator.locks.request(LOCK, async () => {
        if (!stopped) await groupByAgent(thread.id);
      });
    }
  };

  const stopStore = subscribe(scan);
  const stopSettings = groupsSettings.subscribe(scan);
  const stopEnabled = watchGroupsEnabled(scan);
  scan();
  // Once the shell has loaded, so the store lists the leftovers.
  const cleanup = setTimeout(() => void navigator.locks.request(LOCK, cleanUpSideChats), 30_000);
  return () => {
    clearTimeout(cleanup);
    stopped = true;
    stopStore();
    stopSettings();
    stopEnabled();
  };
}

export const groups: Extension = {
  name: "groups",
  title: "Auto-groups",
  description: "Puts new threads in the app's thread groups by asking a model which threads they relate to",
  icon: Group,
  styles,
  Settings: GroupsSettings,
  mount: watchThreads,
};
