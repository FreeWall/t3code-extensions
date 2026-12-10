import { useSyncExternalStore } from "preact/compat";

import { ProjectIcon } from "../ui/ProjectIcon.tsx";
import { useOrderedProjects } from "./projects.ts";
import { railSettings, type RailSettings as Settings } from "./settings.ts";
import { getState, subscribe } from "../store.ts";
import { ColorInput, MoveButtons, Row, Section, Segmented, Switch } from "../ui/index.tsx";

const SORT_OPTIONS = [
  { value: "manual", label: "Manual", title: "Drag on the rail or use the arrows below" },
  { value: "app", label: "Same as sidebar", title: "Follow the sort set in the app's sidebar" },
] as const;

type DividerSide = "above" | "below";
const DIVIDER_KEYS = { above: "dividersAbove", below: "dividersBelow" } as const satisfies Record<
  DividerSide,
  keyof Settings
>;

const WIDTH_OPTIONS = [
  { value: "narrow", label: "Narrow", title: "Icons only" },
  { value: "wide", label: "Wide", title: "Icons with project names" },
] as const;

const COLOR_OPTIONS = [
  { value: "theme", label: "Theme", title: "Derived from the app theme" },
  { value: "custom", label: "Custom" },
] as const;

/** Theme-derived color, or a hex override seeded with `initial`. */
function ColorRow({
  title,
  description,
  setting,
  initial,
}: {
  title: string;
  description: string;
  setting: "background" | "pillBackground";
  initial: `#${string}`;
}) {
  const value = useSyncExternalStore(railSettings.subscribe, railSettings.get)[setting];
  return (
    <Row title={title} description={description}>
      {value === null ? null : (
        <ColorInput
          value={value}
          label={title}
          onChange={(color) => railSettings.update({ [setting]: color })}
        />
      )}
      <Segmented
        value={value === null ? "theme" : "custom"}
        label={title}
        options={COLOR_OPTIONS}
        onChange={(mode) => {
          if (mode === "theme") railSettings.update({ [setting]: null });
          else if (value === null) railSettings.update({ [setting]: initial });
        }}
      />
    </Row>
  );
}

/** The rail's section on the Extensions settings page. */
export function RailSettings() {
  const settings = useSyncExternalStore(railSettings.subscribe, railSettings.get);
  const live = useSyncExternalStore(subscribe, getState).status === "live";
  const projects = useOrderedProjects();
  const hidden = new Set(settings.hiddenProjects);
  const manual = settings.projectSort === "manual";

  /** Swaps with the neighbour; hidden projects take part, as they keep their rail slot. */
  const move = (index: number, direction: -1 | 1) => {
    const ids = projects.map((project) => project.id);
    const next = index + direction;
    if (next < 0 || next >= ids.length) return;
    [ids[index], ids[next]] = [ids[next]!, ids[index]!];
    railSettings.update({ projectOrder: ids });
  };

  const dividers = { above: new Set(settings.dividersAbove), below: new Set(settings.dividersBelow) };
  const setDivider = (side: DividerSide, id: string, on: boolean) => {
    const key = DIVIDER_KEYS[side];
    const others = settings[key].filter((other) => other !== id);
    railSettings.update({ [key]: on ? [...others, id] : others });
  };

  const setVisible = (id: string, visible: boolean) => {
    const others = settings.hiddenProjects.filter((other) => other !== id);
    railSettings.update({ hiddenProjects: visible ? others : [...others, id] });
  };

  return (
    <>
      <Section title="Appearance">
        <Row title="Width" description="Show project names beside the icons">
          <Segmented
            value={settings.width}
            label="Rail width"
            options={WIDTH_OPTIONS}
            onChange={(width) => railSettings.update({ width })}
          />
        </Row>
        <Row title="Tooltips" description="Show project names on hover in the narrow rail">
          <Switch
            checked={settings.tooltips}
            label="Project name tooltips"
            onChange={(tooltips) => railSettings.update({ tooltips })}
          />
        </Row>
        <ColorRow
          title="Background"
          description="Rail background color"
          setting="background"
          initial="#1e1f22"
        />
        <ColorRow
          title="Indicator"
          description="Pill beside the active project"
          setting="pillBackground"
          initial="#ffffff"
        />
      </Section>
      <Section title="Projects">
        <Row title="Order" description="How projects are ordered on the rail">
          <Segmented
            value={settings.projectSort}
            label="Project order"
            options={SORT_OPTIONS}
            onChange={(projectSort) => railSettings.update({ projectSort })}
          />
        </Row>
        <div class="t3rail-settings-list">
          {projects.map((project, index) => {
            const visible = !hidden.has(project.id);
            return (
              <div
                key={project.id}
                class="t3rail-settings-row"
                data-divider-above={dividers.above.has(project.id)}
                data-divider-below={dividers.below.has(project.id)}
                data-hidden={!visible}
                title={project.workspaceRoot}
              >
                <span class="t3rail-settings-icon">
                  <ProjectIcon project={project} live={live} />
                </span>
                <span class="t3rail-settings-name">{project.title}</span>
                <span class="t3rail-settings-actions">
                  <MoveButtons
                    name={project.title}
                    index={index}
                    count={projects.length}
                    disabled={!manual}
                    onMove={(direction) => move(index, direction)}
                  />
                  {(["above", "below"] as const).map((side) => {
                    const on = dividers[side].has(project.id);
                    return (
                      <button
                        key={side}
                        type="button"
                        class="t3ext-move"
                        title={`${on ? "Remove" : "Add"} divider ${side}`}
                        aria-label={`Divider ${side} ${project.title}`}
                        aria-pressed={on}
                        onClick={() => setDivider(side, project.id, !on)}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          {side === "above" ? (
                            <>
                              <path d="M5 3h14" />
                              <path d="m18 13-6-6-6 6" />
                              <path d="M12 7v14" />
                            </>
                          ) : (
                            <>
                              <path d="M12 17V3" />
                              <path d="m6 11 6 6 6-6" />
                              <path d="M19 21H5" />
                            </>
                          )}
                        </svg>
                      </button>
                    );
                  })}
                  <Switch
                    checked={visible}
                    label={`Show ${project.title} on the rail`}
                    title={visible ? "Shown on the rail" : "Hidden from the rail"}
                    onChange={(checked) => setVisible(project.id, checked)}
                  />
                </span>
              </div>
            );
          })}
        </div>
      </Section>
    </>
  );
}
