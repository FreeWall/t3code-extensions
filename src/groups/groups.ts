/** Thread groups (`thread.group.set`): ids, names, moves and the app's Labs switch. */

import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { dispatchCommand, onSession } from "../connection.ts";
import { record } from "../json.ts";
import type { ThreadGroup } from "../protocol.ts";
import { getState, type Thread } from "../store.ts";

/** Same limit as `ThreadGroup` in the contracts. */
const MAX_NAME = 80;

/** One line within the length limit, never empty (`groupName` in the server's `threadGroups.ts`). */
export function groupName(text: string): string {
  const name = [...text.replace(/[\p{Cc}\s]+/gu, " ").trim()].slice(0, MAX_NAME).join("").trim();
  return name || "Thread group";
}

export const newAgentGroup = (name: string): ThreadGroup => ({
  id: `t3ext-ai-${crypto.randomUUID()}`,
  name: groupName(name),
});

/** Moves `thread` into `group`; the server refuses it if the thread moved meanwhile. */
export const setGroup = (thread: Thread, group: ThreadGroup): Promise<void> =>
  dispatchCommand({
    type: "thread.group.set",
    commandId: crypto.randomUUID(),
    threadId: thread.id,
    group,
    expectedGroup: thread.group,
  });

/**
 * `activeOrderKeyAt` in the client runtime's `threadSort.ts`: the implied Active-section key
 * of a thread that returned at `timestamp`, newest first. Now's key sorts above every thread.
 */
function activeOrderKeyAt(timestamp: number): string {
  const width = 10;
  let value = 26 ** width - 1 - Math.min(Math.max(timestamp, 0), 26 ** width - 1);
  let digits = "";
  for (let index = 0; index < width; index += 1) {
    digits = String.fromCharCode(97 + (value % 26)) + digits;
    value = Math.floor(value / 26);
  }
  return `0${digits}n`;
}

/** Members in their listed order: by key, and keyless ones (listed below the keyed) oldest first. */
const byListedOrder = (a: Thread, b: Thread): number =>
  (a.activeOrderKey === null ? 1 : 0) - (b.activeOrderKey === null ? 1 : 0) ||
  (a.activeOrderKey ?? "").localeCompare(b.activeOrderKey ?? "") ||
  a.createdAt.localeCompare(b.createdAt) ||
  a.id.localeCompare(b.id);

/**
 * Moves `group` to the top of the Active section, as dragging its heading there does, with
 * `joined` (which the store may not show in it yet) at the top of the group, in the given
 * order, above the other members in their current order. They take keys in a row from now's
 * key. A group sits at its first member's place, so a member that is pinned or settled, and
 * can't be moved, may still hold it lower.
 */
export async function moveGroupToTop(group: ThreadGroup, joined: ReadonlyArray<Thread>): Promise<void> {
  const joinedIds = new Set(joined.map((thread) => thread.id));
  const others = [...getState().threads.values()]
    .filter((thread) => thread.group?.id === group.id && !joinedIds.has(thread.id))
    .sort(byListedOrder);
  const top = activeOrderKeyAt(Date.now());
  const active = [...joined, ...others].filter((thread) => !thread.pinned && !thread.settled);
  await Promise.all(
    active.map((thread, index) =>
      dispatchCommand({
        type: "thread.active.reorder",
        commandId: crypto.randomUUID(),
        threadId: thread.id,
        // Each sorts just after the one before, and above the next newest thread.
        orderKey: `${top}${"n".repeat(index)}`,
      }),
    ),
  );
}

/** Each group of `threads` by id, with the name its members carry. */
export function groupsOf(threads: Iterable<Thread>): Map<string, ThreadGroup> {
  const groups = new Map<string, ThreadGroup>();
  for (const { group } of threads) if (group && !groups.has(group.id)) groups.set(group.id, group);
  return groups;
}

/* The app's Labs switch: the server refuses every group change while it is off. */

let enabled = false;

/** The `threadGroupsEnabled` server setting from one `subscribeServerConfig` item, if it carries it. */
function readEnabled(item: unknown): boolean | undefined {
  const raw = record(item);
  const payload = record(raw?.payload);
  switch (raw?.type) {
    case "snapshot":
      return record(record(raw.config)?.settings)?.threadGroupsEnabled === true;
    case "compactSnapshot": {
      const config = record(raw.config);
      return record(config?.settings ?? config?.sparseSettings)?.threadGroupsEnabled === true;
    }
    case "settingsUpdated":
      return record(payload?.settings)?.threadGroupsEnabled === true;
    case "settingsPatched": {
      const set = record(payload?.set);
      if (set !== undefined && "threadGroupsEnabled" in set) return set.threadGroupsEnabled === true;
      const reset = payload?.reset;
      return Array.isArray(reset) && reset.includes("threadGroupsEnabled") ? false : undefined;
    }
  }
  return undefined;
}

export const groupsEnabled = (): boolean => enabled;

/** Follows the setting; `onChange` runs whenever the server reports it. */
export const watchGroupsEnabled = (onChange: () => void): (() => void) =>
  onSession((client) =>
    client["subscribeServerConfig"]({}).pipe(
      Stream.runForEach((item) =>
        Effect.sync(() => {
          const next = readEnabled(item);
          if (next === undefined) return;
          enabled = next;
          onChange();
        }),
      ),
      Effect.catchCause(() => Effect.void),
    ),
  );

/* Shared by every window through localStorage; the Web Lock in `index.tsx` serializes them. */

export function storage<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

/** A string map in localStorage, oldest entries dropped past `max`. */
export function storedMap(key: string, max: number) {
  /** Parsed once per stored value; scans read it for every thread. */
  let cache: { readonly text: string | null; readonly map: Record<string, string> } | undefined;
  const parse = (text: string | null): Record<string, string> =>
    storage(() => {
      const parsed = record(JSON.parse(text ?? "{}")) ?? {};
      return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    }, {});
  const read = (): Record<string, string> => {
    const text = storage(() => localStorage.getItem(key), null);
    if (cache?.text !== text) cache = { text, map: parse(text) };
    return cache.map;
  };
  return {
    get: (id: string): string | undefined => read()[id],
    set: (id: string, value: string): void => {
      const { [id]: _, ...rest } = read();
      const entries = [...Object.entries(rest), [id, value]].slice(-max);
      storage(() => localStorage.setItem(key, JSON.stringify(Object.fromEntries(entries))), undefined);
    },
    delete: (id: string): void => {
      const { [id]: _, ...rest } = read();
      storage(() => localStorage.setItem(key, JSON.stringify(rest)), undefined);
    },
  };
}
