import { record, string, strings } from "../json.ts";
import { settingsSection } from "../settings.ts";
import { DEFAULT_PROMPT } from "./prompt.ts";

export interface ModelChoice {
  readonly instanceId: string;
  readonly model: string;
}

export interface GroupsSettings {
  /** Ids of the projects whose new threads are grouped. */
  readonly projects: ReadonlyArray<string>;
  readonly model: ModelChoice;
  /** Use `prompt` instead of the built-in `DEFAULT_PROMPT`. */
  readonly customPrompt: boolean;
  /** The user's prompt template, kept while the override is off. */
  readonly prompt: string;
}

export const DEFAULT_MODEL: ModelChoice = { instanceId: "claudeAgent", model: "claude-haiku-5-5" };

function toModel(value: unknown): ModelChoice {
  const raw = record(value);
  const instanceId = string(raw?.instanceId);
  const model = string(raw?.model);
  return instanceId && model ? { instanceId, model } : DEFAULT_MODEL;
}

export const groupsSettings = settingsSection(
  "groups",
  (raw): GroupsSettings => ({
    projects: strings(raw.projects),
    model: toModel(raw.model),
    customPrompt: raw.customPrompt === true,
    prompt: string(raw.prompt) ?? "",
  }),
);

export function setProjectEnabled(projectId: string, on: boolean): void {
  const others = groupsSettings.get().projects.filter((id) => id !== projectId);
  groupsSettings.update({ projects: on ? [...others, projectId] : others });
}

/** The template the agent sends: the user's while overridden and not blank, else the built-in one. */
export const activePrompt = ({ customPrompt, prompt }: GroupsSettings): string =>
  customPrompt && prompt.trim() ? prompt : DEFAULT_PROMPT;
