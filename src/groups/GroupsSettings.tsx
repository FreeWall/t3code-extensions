import { useEffect, useMemo, useState, useSyncExternalStore } from "preact/compat";

import { isSettingsProject } from "../settings.ts";
import { getState, subscribe } from "../store.ts";
import { Row, Section, Switch } from "../ui/index.tsx";
import { ProjectIcon } from "../ui/ProjectIcon.tsx";
import { groupsEnabled, watchGroupsEnabled } from "./groups.ts";
import { DEFAULT_PROMPT, PROMPT_VARIABLES } from "./prompt.ts";
import { useProviders } from "./providers.ts";
import { activePrompt, groupsSettings, setProjectEnabled } from "./settings.ts";

const SEPARATOR = "\u0000";

function useGroupsEnabled(): boolean {
  const [enabled, setEnabled] = useState(groupsEnabled);
  useEffect(() => watchGroupsEnabled(() => setEnabled(groupsEnabled())), []);
  return enabled;
}

/** One row per project with its switch. */
function Projects() {
  const settings = useSyncExternalStore(groupsSettings.subscribe, groupsSettings.get);
  const state = useSyncExternalStore(subscribe, getState);
  const enabled = useGroupsEnabled();
  const on = new Set(settings.projects);
  const projects = useMemo(
    () =>
      [...state.projects.values()]
        .filter((project) => !isSettingsProject(project.workspaceRoot))
        .sort((a, b) => a.title.localeCompare(b.title)),
    [state.projects],
  );
  return (
    <Section title="Projects">
      {enabled ? null : (
        <Row
          title="Thread groups are off"
          description="Turn on Thread groups in the app's Settings → Labs; until then nothing is grouped."
        />
      )}
      <Row
        title="Group new threads"
        description="When a new thread's first run ends and it has no group, a model puts it with related threads: in an existing group, or a new one with them. Groups you make or change by hand are left alone."
      />
      <div class="t3groups-projects">
        {projects.map((project) => (
          <div key={project.id} class="t3groups-project" title={project.workspaceRoot}>
            <span class="t3groups-project-icon">
              <ProjectIcon project={project} live={state.status === "live"} />
            </span>
            <span class="t3groups-project-name">{project.title}</span>
            <Switch
              checked={on.has(project.id)}
              label={`Group new ${project.title} threads`}
              onChange={(checked) => setProjectEnabled(project.id, checked)}
            />
          </div>
        ))}
      </div>
    </Section>
  );
}

/** Auto-groups' section on the Extensions settings page. */
export function GroupsSettings() {
  return (
    <>
      <Projects />
      <AgentSettings />
    </>
  );
}

/** The agent's model and prompt. */
function AgentSettings() {
  const settings = useSyncExternalStore(groupsSettings.subscribe, groupsSettings.get);
  const providers = useProviders();
  const prompt = activePrompt(settings);
  const [draft, setDraft] = useState(prompt);
  useEffect(() => setDraft(prompt), [prompt]);
  const editable = settings.customPrompt;
  const savePrompt = (text: string) => {
    if (text !== settings.prompt) groupsSettings.update({ prompt: text });
    // A blank prompt falls back to the built-in one; show that.
    if (!text.trim()) setDraft(DEFAULT_PROMPT);
  };
  /** Turning it on starts from the built-in prompt unless there's an earlier custom one. */
  const setCustom = (customPrompt: boolean) =>
    groupsSettings.update(
      customPrompt && !settings.prompt.trim() ? { customPrompt, prompt: DEFAULT_PROMPT } : { customPrompt },
    );

  const selected = `${settings.model.instanceId}${SEPARATOR}${settings.model.model}`;
  const known = providers.some(
    (provider) =>
      provider.instanceId === settings.model.instanceId &&
      provider.models.some((model) => model.slug === settings.model.model),
  );

  return (
    <Section title="Agent">
      <Row title="Model" description="Runs in a hidden thread that is deleted afterwards; a small model is enough">
        <select
          class="t3groups-settings-select"
          aria-label="Agent model"
          value={selected}
          onChange={(event) => {
            const [instanceId, model] = event.currentTarget.value.split(SEPARATOR);
            if (instanceId && model) groupsSettings.update({ model: { instanceId, model } });
          }}
        >
          {known ? null : (
            <option value={selected}>
              {settings.model.model} ({settings.model.instanceId}){providers.length ? ", unavailable" : ""}
            </option>
          )}
          {providers.map((provider) => (
            <optgroup key={provider.instanceId} label={provider.name}>
              {provider.models.map((model) => (
                <option key={model.slug} value={`${provider.instanceId}${SEPARATOR}${model.slug}`}>
                  {model.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </Row>
      <div class="t3ext-row t3groups-settings-block">
        <div class="t3groups-settings-head">
          <div class="t3ext-row-text">
            <div class="t3ext-row-title">Prompt</div>
            <div class="t3ext-row-description">
              {settings.customPrompt
                ? "Your prompt. Keep the JSON reply format, or no group is read from the answer."
                : "The built-in prompt. Override it to edit; switching back keeps your version for later."}
            </div>
          </div>
          <label class="t3groups-settings-override">
            Override
            <Switch checked={settings.customPrompt} label="Override the built-in prompt" onChange={setCustom} />
          </label>
        </div>
        <textarea
          class="t3groups-settings-textarea t3groups-settings-prompt"
          rows={20}
          spellcheck={false}
          value={settings.customPrompt ? draft : DEFAULT_PROMPT}
          readOnly={!editable}
          aria-readonly={!editable}
          onInput={(event) => setDraft(event.currentTarget.value)}
          onBlur={() => {
            if (editable) savePrompt(draft);
          }}
        />
        <dl class="t3groups-settings-variables">
          {PROMPT_VARIABLES.map((variable) => (
            <div key={variable.name}>
              <dt>
                <code>{"${" + variable.name + "}"}</code>
              </dt>
              <dd>{variable.description}</dd>
            </div>
          ))}
        </dl>
        {editable && settings.prompt !== DEFAULT_PROMPT ? (
          <button type="button" class="t3groups-settings-reset" onClick={() => savePrompt(DEFAULT_PROMPT)}>
            Reset to built-in
          </button>
        ) : null}
      </div>
    </Section>
  );
}
