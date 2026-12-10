import * as Schema from "effect/Schema";
import { Rpc, RpcGroup } from "effect/unstable/rpc";

/**
 * The server RPCs the extensions use, mirrored from `packages/contracts/src/rpc.ts`.
 * Only the tags and payload shapes have to match the wire. Results stay `Unknown`
 * so new shell fields in a nightly don't break decoding.
 */
const SubscribeShellRpc = Rpc.make("orchestration.subscribeShell", {
  payload: Schema.Struct({
    afterSequence: Schema.optional(Schema.Number),
    requestCompletionMarker: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Unknown,
  error: Schema.Unknown,
  stream: true,
});

/** Server config and provider status stream; the usage bar reads `providers[].usageLimits`. */
const SubscribeServerConfigRpc = Rpc.make("subscribeServerConfig", {
  payload: Schema.Struct({}),
  success: Schema.Unknown,
  error: Schema.Unknown,
  stream: true,
});

/**
 * Re-probes provider instances; results arrive as `providerStatuses`. `limitsOnly` is
 * what the app's Usage → Limits view sends: it re-probes only usage limits (bypassing
 * the probe cache) without health checks or model discovery. Plain refreshes don't
 * re-probe limits for every driver (Antigravity keeps its last reading).
 */
const ServerRefreshProvidersRpc = Rpc.make("server.refreshProviders", {
  payload: Schema.Struct({
    instanceId: Schema.optional(Schema.String),
    limitsOnly: Schema.optional(Schema.Boolean),
    /** Explicit user refresh: skips per-driver read throttles (Antigravity: 5 min). */
    fresh: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Unknown,
  error: Schema.Unknown,
});

const AssetsCreateUrlRpc = Rpc.make("assets.createUrl", {
  payload: Schema.Struct({ resource: Schema.Unknown }),
  success: Schema.Unknown,
  error: Schema.Unknown,
});

/** `~` expands here, so it tells us where the server's home directory is. */
const FilesystemBrowseRpc = Rpc.make("filesystem.browse", {
  payload: Schema.Struct({ partialPath: Schema.String }),
  success: Schema.Unknown,
  error: Schema.Unknown,
});

/** An absolute `relativePath` reads any host file; `cwd` need not be a project. */
const ProjectsReadFileRpc = Rpc.make("projects.readFile", {
  payload: Schema.Struct({ cwd: Schema.String, relativePath: Schema.String }),
  success: Schema.Unknown,
  error: Schema.Unknown,
});

/** Writes under `cwd`, creating missing directories. */
const ProjectsWriteFileRpc = Rpc.make("projects.writeFile", {
  payload: Schema.Struct({ cwd: Schema.String, relativePath: Schema.String, contents: Schema.String }),
  success: Schema.Unknown,
  error: Schema.Unknown,
});

/** `ThreadGroup` in the contracts; threads in different environments share a group by `id`. */
const ThreadGroup = Schema.Struct({ id: Schema.String, name: Schema.String });
export type ThreadGroup = typeof ThreadGroup.Type;

/**
 * Orchestration commands, mirrored from `OrchestrationV2Command` in the contracts;
 * only the ones extensions send. `thread.group.set` is refused while the app's Labs
 * "Thread groups" setting is off, or when the thread is no longer in `expectedGroup`.
 */
const ThreadGroupSetCommand = Schema.Struct({
  type: Schema.Literal("thread.group.set"),
  commandId: Schema.String,
  threadId: Schema.String,
  group: Schema.NullOr(ThreadGroup),
  expectedGroup: Schema.optional(Schema.NullOr(ThreadGroup)),
});

/** Places a thread in the sidebar's Active section; refused for pinned or settled threads. */
const ThreadActiveReorderCommand = Schema.Struct({
  type: Schema.Literal("thread.active.reorder"),
  commandId: Schema.String,
  threadId: Schema.String,
  orderKey: Schema.String,
});

const RuntimeMode = Schema.Literals(["approval-required", "auto-accept-edits", "auto", "full-access"]);
const ModelSelection = Schema.Struct({ instanceId: Schema.String, model: Schema.String });

/** With `sideChat`, a hidden side chat in the source's view, as the thread header's side chat button makes. */
const ThreadForkCommand = Schema.Struct({
  type: Schema.Literal("thread.fork"),
  commandId: Schema.String,
  createdBy: Schema.Literal("user"),
  creationSource: Schema.Literal("web"),
  sourceThreadId: Schema.String,
  targetThreadId: Schema.String,
  sourcePoint: Schema.Struct({ type: Schema.Literal("latest_stable") }),
  title: Schema.String,
  sideChat: Schema.Literal(true),
});

const ThreadRuntimeModeSetCommand = Schema.Struct({
  type: Schema.Literal("thread.runtime-mode.set"),
  commandId: Schema.String,
  threadId: Schema.String,
  runtimeMode: RuntimeMode,
});

const ThreadInteractionModeSetCommand = Schema.Struct({
  type: Schema.Literal("thread.interaction-mode.set"),
  commandId: Schema.String,
  threadId: Schema.String,
  interactionMode: Schema.Literals(["default", "plan"]),
});

/** Sends a message; `freshContext` starts a provider session without the thread's earlier context. */
const MessageDispatchCommand = Schema.Struct({
  type: Schema.Literal("message.dispatch"),
  commandId: Schema.String,
  createdBy: Schema.Literal("user"),
  creationSource: Schema.Literal("web"),
  threadId: Schema.String,
  messageId: Schema.String,
  text: Schema.String,
  attachments: Schema.Array(Schema.Unknown),
  modelSelection: ModelSelection,
  freshContext: Schema.Boolean,
  dispatchMode: Schema.Struct({ type: Schema.Literal("start_immediately") }),
});

const ThreadDeleteCommand = Schema.Struct({
  type: Schema.Literal("thread.delete"),
  commandId: Schema.String,
  threadId: Schema.String,
});

const OrchestrationCommand = Schema.Union([
  ThreadGroupSetCommand,
  ThreadActiveReorderCommand,
  ThreadForkCommand,
  ThreadRuntimeModeSetCommand,
  ThreadInteractionModeSetCommand,
  MessageDispatchCommand,
  ThreadDeleteCommand,
]);
export type OrchestrationCommand = typeof OrchestrationCommand.Type;

const DispatchCommandRpc = Rpc.make("orchestration.dispatchCommand", {
  payload: OrchestrationCommand,
  success: Schema.Unknown,
  error: Schema.Unknown,
});

/** One thread's full state, messages included. */
const GetThreadProjectionRpc = Rpc.make("orchestration.getThreadProjection", {
  payload: Schema.Struct({ threadId: Schema.String }),
  success: Schema.Unknown,
  error: Schema.Unknown,
});

export const ServerRpcGroup = RpcGroup.make(
  SubscribeShellRpc,
  SubscribeServerConfigRpc,
  ServerRefreshProvidersRpc,
  AssetsCreateUrlRpc,
  FilesystemBrowseRpc,
  ProjectsReadFileRpc,
  ProjectsWriteFileRpc,
  DispatchCommandRpc,
  GetThreadProjectionRpc,
);

/** Must match the server; the /ws upgrade is rejected with 426 otherwise. */
export const ORCHESTRATION_PROTOCOL_VERSION = 2;
