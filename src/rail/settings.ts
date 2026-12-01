import { strings } from "../json.ts";
import { settingsSection } from "../settings.ts";

export type HexColor = `#${string}`;

export const isHexColor = (value: unknown): value is HexColor =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

export interface RailSettings {
  /** "wide" shows project names beside the icons. */
  readonly width: "narrow" | "wide";
  /** Name popover on hover in the narrow rail; off falls back to the native title. */
  readonly tooltips: boolean;
  /** "app" follows the sidebar's own project order instead of `projectOrder`. */
  readonly projectSort: "manual" | "app";
  /** Project ids in the order dragged on the rail. */
  readonly projectOrder: ReadonlyArray<string>;
  /** Project ids left off the rail; the app's own project picker still lists them. */
  readonly hiddenProjects: ReadonlyArray<string>;
  /** Project ids with a divider above them on the rail. */
  readonly dividersAbove: ReadonlyArray<string>;
  /** Project ids with a divider below them on the rail. */
  readonly dividersBelow: ReadonlyArray<string>;
  /** Overrides the theme-derived rail background; null follows the theme. */
  readonly background: HexColor | null;
  /** Overrides the active project indicator's `--primary`; null follows the theme. */
  readonly pillBackground: HexColor | null;
}

export const railSettings = settingsSection(
  "rail",
  (raw): RailSettings => ({
    width: raw.width === "wide" ? "wide" : "narrow",
    tooltips: raw.tooltips !== false,
    projectSort: raw.projectSort === "app" ? "app" : "manual",
    projectOrder: strings(raw.projectOrder),
    hiddenProjects: strings(raw.hiddenProjects),
    dividersAbove: strings(raw.dividersAbove),
    dividersBelow: strings(raw.dividersBelow),
    background: isHexColor(raw.background) ? raw.background : null,
    pillBackground: isHexColor(raw.pillBackground) ? raw.pillBackground : null,
  }),
);
