/**
 * Shell state: the projects and active threads from
 * `orchestration.subscribeShell`, reduced to the few fields extensions read.
 */

import { record, string, strings } from "./json.ts";

export type ProjectIcon =
  | { readonly kind: "lucide"; readonly name: string; readonly color: string | undefined }
  | { readonly kind: "emoji"; readonly emoji: string }
  | { readonly kind: "monogram"; readonly text: string; readonly color: string | undefined };

export interface Project {
  readonly id: string;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly faviconPath: string | null;
  readonly projectIcon: ProjectIcon | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface Thread {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly working: boolean;
  readonly needsInput: boolean;
  /** Run settled, but subagents or other background work still hold it open. */
  readonly waiting: boolean;
  /** Latest run finished after the thread was last opened. */
  readonly unread: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly latestUserMessageAt: string | null;
  /** When the latest run finished; null before the first one does. */
  readonly latestRunCompletedAt: string | null;
  /** Free-form labels (`thread.tag.set`); absent on threads from before tags. */
  readonly tags: ReadonlyArray<string>;
}

/** A side chat: hidden from the sidebar, but its run still counts as work. */
export interface SideChat {
  readonly id: string;
  readonly projectId: string;
  /** The thread whose view holds it; null if the lineage doesn't name one. */
  readonly parentThreadId: string | null;
  readonly working: boolean;
  /** Latest run finished after the side chat was last open. */
  readonly unread: boolean;
}

export type ConnectionStatus = "connecting" | "live" | "offline";

export interface ShellState {
  readonly status: ConnectionStatus;
  readonly environmentId: string | null;
  readonly projects: ReadonlyMap<string, Project>;
  readonly threads: ReadonlyMap<string, Thread>;
  readonly sideChats: ReadonlyMap<string, SideChat>;
}

/**
 * Decodes the wire icon like `ProjectIconOverride` in the contracts: a monogram
 * travels as a lucide icon carrying `monogramText` (older peers: `monogram`).
 */
function toProjectIcon(value: unknown): ProjectIcon | null {
  const raw = record(value);
  const color = string(raw?.color);
  switch (string(raw?.kind)) {
    case "lucide": {
      const text = string(raw?.monogramText) ?? string(raw?.monogram);
      if (text) return { kind: "monogram", text, color };
      const name = string(raw?.name);
      return name ? { kind: "lucide", name, color } : null;
    }
    case "monogram": {
      const text = string(raw?.text);
      return text ? { kind: "monogram", text, color } : null;
    }
    case "emoji": {
      const emoji = string(raw?.emoji);
      return emoji ? { kind: "emoji", emoji } : null;
    }
  }
  return null;
}

function toProject(value: unknown): Project | undefined {
  const raw = record(value);
  const id = string(raw?.id);
  if (raw === undefined || id === undefined) return undefined;
  return {
    id,
    title: string(raw.title) ?? id,
    workspaceRoot: string(raw.workspaceRoot) ?? "",
    faviconPath: string(raw.faviconPath) ?? null,
    projectIcon: toProjectIcon(raw.projectIcon),
    createdAt: string(raw.createdAt) ?? "",
    updatedAt: string(raw.updatedAt) ?? "",
  };
}

/** Background work kinds that keep a settled thread "Waiting", as in the app sidebar. */
const HOLDING_TASK_KINDS = new Set(["subagent", "monitor", "background_task"]);

/**
 * Latest run finished after the thread was last opened. A never-visited thread counts
 * as read, as in the sidebar; otherwise every historical thread would light up.
 */
function isUnread(raw: Record<string, unknown>): boolean {
  const completedAt = string(raw.latestRunCompletedAt);
  const visitedAt = string(raw.lastVisitedAt);
  return (
    raw.settledAt == null &&
    completedAt !== undefined &&
    visitedAt !== undefined &&
    Date.parse(completedAt) > Date.parse(visitedAt)
  );
}

type ShellThread =
  | { readonly kind: "thread"; readonly thread: Thread }
  | { readonly kind: "sideChat"; readonly sideChat: SideChat };

function toShellThread(value: unknown): ShellThread | undefined {
  const raw = record(value);
  const id = string(raw?.id);
  const projectId = string(raw?.projectId);
  if (raw === undefined || id === undefined || projectId === undefined) return undefined;
  if (raw.deletedAt != null || raw.archivedAt != null) return undefined;
  // Subagents and side chats live inside their parent's view; the sidebar lists neither
  // (`isListedThreadLineage` in the contracts). Subagents already show as the parent's
  // "waiting"; a side chat runs on its own, so keep whether it is working or unread.
  const lineage = record(raw.lineage);
  if (lineage?.relationshipToParent === "subagent") return undefined;
  if (lineage?.sideChat === true) {
    const working = raw.activeRunId != null && raw.pendingRuntimeRequest == null;
    const sideChat: SideChat = {
      id,
      projectId,
      parentThreadId: string(lineage.parentThreadId) ?? null,
      working,
      unread: isUnread(raw),
    };
    return { kind: "sideChat", sideChat };
  }
  const completedAt = string(raw.latestRunCompletedAt);
  // Same rules as the app sidebar's status pills: an auth refresh isn't the user's
  // turn, and a proposed plan only waits on the user in plan mode once the run ends.
  const request = record(raw.pendingRuntimeRequest);
  const needsInput =
    (request !== undefined && request.kind !== "auth_refresh") ||
    (raw.interactionMode === "plan" &&
      raw.hasActionableProposedPlan === true &&
      raw.activeRunId == null);
  const working = raw.activeRunId != null && !needsInput;
  const tasks = Array.isArray(raw.pendingBackgroundTasks) ? raw.pendingBackgroundTasks : [];
  const thread: Thread = {
    id,
    projectId,
    title: string(raw.title) ?? "",
    working,
    needsInput,
    waiting:
      !working &&
      !needsInput &&
      tasks.some((task) => HOLDING_TASK_KINDS.has(string(record(task)?.kind) ?? "")),
    unread: isUnread(raw),
    createdAt: string(raw.createdAt) ?? "",
    updatedAt: string(raw.updatedAt) ?? "",
    latestUserMessageAt: string(raw.latestUserMessageAt) ?? null,
    latestRunCompletedAt: completedAt ?? null,
    tags: strings(raw.tags),
  };
  return { kind: "thread", thread };
}

let state: ShellState = {
  status: "connecting",
  environmentId: null,
  projects: new Map(),
  threads: new Map(),
  sideChats: new Map(),
};
const listeners = new Set<() => void>();

function set(next: Partial<ShellState>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export const getState = (): ShellState => state;

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const setStatus = (status: ConnectionStatus): void => {
  if (state.status !== status) set({ status });
};

export const setEnvironmentId = (environmentId: string): void => set({ environmentId });

/** Applies one `orchestration.subscribeShell` stream item. */
export function applyShellItem(item: unknown): void {
  const raw = record(item);
  switch (string(raw?.kind)) {
    case "snapshot": {
      // Enrichment refreshes carry only the projects whose repository identity just
      // resolved and no threads; they patch identity, which no extension reads.
      if (raw?.resolvedRepositoryIdentityRoots !== undefined) return;
      const snapshot = record(raw?.snapshot);
      const projects = new Map<string, Project>();
      for (const value of (snapshot?.projects as unknown[]) ?? []) {
        const project = toProject(value);
        if (project) projects.set(project.id, project);
      }
      const threads = new Map<string, Thread>();
      const sideChats = new Map<string, SideChat>();
      for (const value of (snapshot?.threads as unknown[]) ?? []) {
        const entry = toShellThread(value);
        if (entry?.kind === "thread") threads.set(entry.thread.id, entry.thread);
        else if (entry?.kind === "sideChat") sideChats.set(entry.sideChat.id, entry.sideChat);
      }
      set({ projects, threads, sideChats });
      return;
    }
    case "project.updated": {
      const project = toProject(raw?.project);
      if (!project) return;
      set({ projects: new Map(state.projects).set(project.id, project) });
      return;
    }
    case "project.removed": {
      const id = string(raw?.projectId);
      if (id === undefined || !state.projects.has(id)) return;
      const projects = new Map(state.projects);
      projects.delete(id);
      set({ projects });
      return;
    }
    case "thread.updated": {
      const id = string(record(raw?.thread)?.id);
      if (id === undefined) return;
      const entry = raw?.location === "active" ? toShellThread(raw?.thread) : undefined;
      const threads = new Map(state.threads);
      const sideChats = new Map(state.sideChats);
      threads.delete(id);
      sideChats.delete(id);
      if (entry?.kind === "thread") threads.set(id, entry.thread);
      else if (entry?.kind === "sideChat") sideChats.set(id, entry.sideChat);
      set({ threads, sideChats });
      return;
    }
    case "thread.removed": {
      const id = string(raw?.threadId);
      if (id === undefined || !(state.threads.has(id) || state.sideChats.has(id))) return;
      const threads = new Map(state.threads);
      const sideChats = new Map(state.sideChats);
      threads.delete(id);
      sideChats.delete(id);
      set({ threads, sideChats });
      return;
    }
  }
}
