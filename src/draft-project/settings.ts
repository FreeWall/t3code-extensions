import { settingsSection } from "../settings.ts";

export interface DraftProjectSettings {
  /** Retarget the draft the app opens on its own (startup, home route) to the sidebar's project. */
  readonly onStart: boolean;
  /** Retarget an empty draft when the sidebar is switched to another project. */
  readonly followScope: boolean;
}

export const draftProjectSettings = settingsSection(
  "draftProject",
  (raw): DraftProjectSettings => ({
    onStart: raw.onStart !== false,
    followScope: raw.followScope !== false,
  }),
);
