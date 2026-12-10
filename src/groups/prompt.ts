/**
 * The agent rule's prompt: a template the user can replace in settings, with
 * `${name}` placeholders filled per thread. Unknown placeholders stay as written.
 */

export const PROMPT_VARIABLES = [
  { name: "title", description: "The new thread's title" },
  { name: "firstMessage", description: "Its first message, cut to 2000 characters" },
  { name: "project", description: "The project's name" },
  { name: "groups", description: "The project's groups, one name per line" },
  { name: "threads", description: "Up to 60 other threads of the project, as `number. title [group]`" },
] as const;

export type PromptValues = Record<(typeof PROMPT_VARIABLES)[number]["name"], string>;

export const DEFAULT_PROMPT = [
  "You sort threads of a coding app into groups of related work. Do not use any tools.",
  "Reply with one JSON object and nothing else.",
  "",
  "NEW THREAD",
  "Title: ${title}",
  "First message: ${firstMessage}",
  "",
  "EXISTING GROUPS IN THE PROJECT ${project}",
  "${groups}",
  "",
  "OTHER THREADS IN THE PROJECT (number. title [group])",
  "${threads}",
  "",
  "Rules:",
  "- Group the new thread only when it clearly works on the same task or feature as other threads.",
  "- Prefer an existing group: reply its exact name.",
  "- A new group is a short name (2-5 words) for the shared task, and must list the numbers",
  "  of the ungrouped threads that belong in it.",
  '- When nothing is clearly related, reply {"group":null}.',
  "",
  'Format: {"group":"<name>","threads":[<numbers of ungrouped threads to add too>]}',
].join("\n");

const isVariable = (name: string): name is keyof PromptValues => PROMPT_VARIABLES.some((v) => v.name === name);

export const fillPrompt = (template: string, values: PromptValues): string =>
  template.replace(/\$\{(\w+)\}/g, (match, name: string) => (isVariable(name) ? values[name] : match));
