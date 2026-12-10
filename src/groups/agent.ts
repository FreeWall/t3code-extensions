/**
 * Groups a new thread by asking a cheap model, through T3 Code itself: in a side chat of
 * that thread, with a fresh context holding its first message and the project's other
 * threads. It reads the JSON reply, applies the group and deletes the side chat.
 */

import { dispatchCommand, getThreadProjection } from "../connection.ts";
import { record, string } from "../json.ts";
import type { ThreadGroup } from "../protocol.ts";
import { getState, subscribe, type Thread } from "../store.ts";
import { groupsOf, moveGroupToTop, newAgentGroup, setGroup, storedMap } from "./groups.ts";
import { fillPrompt } from "./prompt.ts";
import { activePrompt, groupsSettings } from "./settings.ts";

/** Title of the side chat the model is asked in. */
const SIDE_CHAT_TITLE = "Auto-group";

/** Most recently updated threads shown to the model as candidates. */
const MAX_OTHERS = 60;
const MAX_MESSAGE_CHARS = 2000;
const REPLY_TIMEOUT_MS = 3 * 60_000;
/** An ask side chat older than this was left by a window that closed mid-ask. */
const STALE_MS = 5 * 60_000;

/** When grouping was switched on, by project: older threads are left alone. */
export const agentSince = storedMap("t3ext:autogroup:since", 500);
/** Threads already handed to the model, by any window. */
const asked = storedMap("t3ext:autogroup:asked", 1000);

/** A new thread whose first run finished, ungrouped and not asked about yet. */
export const isAgentCandidate = (thread: Thread, since: string): boolean =>
  thread.createdAt > since &&
  thread.group === null &&
  thread.latestRunCompletedAt !== null &&
  !thread.working &&
  !thread.needsInput &&
  asked.get(thread.id) === undefined;

/* Reply reading */

interface Message {
  readonly role: string;
  readonly text: string;
  readonly createdAt: string;
}

function messages(projection: unknown): Message[] {
  const list = record(projection)?.messages;
  if (!Array.isArray(list)) return [];
  return list
    .flatMap((value) => {
      const raw = record(value);
      const role = string(raw?.role);
      const text = string(raw?.text);
      if (role === undefined || text === undefined || raw?.streaming === true) return [];
      return [{ role, text, createdAt: string(raw?.createdAt) ?? "" }];
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** The model's answer: a group name (existing or new) and the listed threads that join it. */
interface Suggestion {
  readonly name: string;
  readonly threads: ReadonlyArray<number>;
}

function parseReply(text: string): Suggestion | undefined {
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (json === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return undefined;
  }
  const raw = record(parsed);
  const name = string(raw?.group)?.trim();
  if (!name) return undefined;
  const threads = Array.isArray(raw?.threads) ? raw.threads.filter((n): n is number => Number.isInteger(n)) : [];
  return { name, threads };
}

/* The run */

/** Resolves when the side chat's run ends; rejects if it asks for input or times out. */
function runFinished(sideChatId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const check = () => {
      const sideChat = getState().sideChats.get(sideChatId);
      if (sideChat?.asks) done(new Error("the model asked for input"));
      else if (sideChat && sideChat.latestRunCompletedAt !== null && !sideChat.working) done();
    };
    const timer = setTimeout(() => done(new Error("no reply in time")), REPLY_TIMEOUT_MS);
    const stop = subscribe(check);
    function done(error?: Error) {
      clearTimeout(timer);
      stop();
      if (error) reject(error);
      else resolve();
    }
    check();
  });
}

const deleteSideChat = (threadId: string) =>
  dispatchCommand({ type: "thread.delete", commandId: crypto.randomUUID(), threadId });

/** Deletes ask side chats a window left behind when it closed mid-ask. Runs under the shared lock. */
export async function cleanUpSideChats(): Promise<void> {
  const cutoff = new Date(Date.now() - STALE_MS).toISOString();
  const stale = [...getState().sideChats.values()].filter((c) => c.title === SIDE_CHAT_TITLE && c.createdAt < cutoff);
  await Promise.all(stale.map((c) => deleteSideChat(c.id).catch(() => undefined)));
}

/** Asks the model in a new side chat of `threadId` and returns its reply text. */
async function ask(threadId: string, text: string): Promise<string> {
  const sideChatId = crypto.randomUUID();
  try {
    return await askIn(threadId, sideChatId, text);
  } finally {
    await deleteSideChat(sideChatId).catch((error: unknown) => console.warn("[t3ext] could not delete the side chat", error));
  }
}

async function askIn(threadId: string, sideChatId: string, text: string): Promise<string> {
  await dispatchCommand({
    type: "thread.fork",
    commandId: crypto.randomUUID(),
    createdBy: "user",
    creationSource: "web",
    sourceThreadId: threadId,
    targetThreadId: sideChatId,
    sourcePoint: { type: "latest_stable" },
    title: SIDE_CHAT_TITLE,
    sideChat: true,
  });
  // The fork copies the thread's modes. Nothing runs without approval, and no approval ever comes.
  const commandId = () => crypto.randomUUID();
  await dispatchCommand({ type: "thread.runtime-mode.set", commandId: commandId(), threadId: sideChatId, runtimeMode: "approval-required" });
  await dispatchCommand({ type: "thread.interaction-mode.set", commandId: commandId(), threadId: sideChatId, interactionMode: "default" });
  const messageId = crypto.randomUUID();
  await dispatchCommand({
    type: "message.dispatch",
    commandId: messageId,
    createdBy: "user",
    creationSource: "web",
    threadId: sideChatId,
    messageId,
    text,
    attachments: [],
    modelSelection: groupsSettings.get().model,
    // The prompt carries what the model needs; the thread's whole history would only cost.
    freshContext: true,
    dispatchMode: { type: "start_immediately" },
  });
  await runFinished(sideChatId);
  return messages(await getThreadProjection(sideChatId)).findLast((m) => m.role === "assistant")?.text ?? "";
}

const projectThreads = (projectId: string): Thread[] =>
  [...getState().threads.values()].filter((t) => t.projectId === projectId);

async function groupThread(thread: Thread): Promise<void> {
  const history = messages(await getThreadProjection(thread.id));
  const others = projectThreads(thread.projectId)
    .filter((other) => other.id !== thread.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_OTHERS);
  const groups = [...groupsOf(others).values()];

  const reply = await ask(
    thread.id,
    fillPrompt(activePrompt(groupsSettings.get()), {
      title: thread.title,
      firstMessage: (history.find((m) => m.role === "user")?.text ?? "").slice(0, MAX_MESSAGE_CHARS),
      project: getState().projects.get(thread.projectId)?.title ?? "",
      groups: groups.length ? groups.map((g) => g.name).join("\n") : "(none)",
      threads: others.length
        ? others.map((o, i) => `${i + 1}. ${o.title}${o.group ? ` [${o.group.name}]` : ""}`).join("\n")
        : "(none)",
    }),
  );
  const suggestion = parseReply(reply);
  if (suggestion === undefined) return;

  const existing = groups.find((g) => g.name.toLowerCase() === suggestion.name.toLowerCase());
  // Fresh state: the run took a while, and the server refuses a move from a stale group.
  const related = suggestion.threads
    .flatMap((n) => getState().threads.get(others[n - 1]?.id ?? "") ?? [])
    .filter((other) => other.group === null);
  // A new group of one thread groups nothing.
  if (existing === undefined && related.length === 0) return;
  const group: ThreadGroup = existing ?? newAgentGroup(suggestion.name);
  const members = [getState().threads.get(thread.id) ?? thread, ...related].filter((t) => t.group === null);
  await Promise.all(members.map((member) => setGroup(member, group)));
  // A group sits at its oldest member's place; show it where the new thread would be, the new thread first.
  await moveGroupToTop(group, members);
  console.info(`[t3ext] agent group “${group.name}”:`, members.map((m) => m.title));
}

/** Asks about one thread unless some window already has. Runs under the shared lock. */
export async function groupByAgent(threadId: string): Promise<void> {
  const thread = getState().threads.get(threadId);
  if (thread === undefined || asked.get(threadId) !== undefined || thread.group !== null) return;
  asked.set(threadId, new Date().toISOString());
  await groupThread(thread).catch((error: unknown) => console.warn("[t3ext] agent group failed", thread.title, error));
}
