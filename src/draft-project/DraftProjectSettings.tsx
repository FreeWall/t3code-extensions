import { useSyncExternalStore } from "preact/compat";

import { Row, Section, Switch } from "../ui/index.tsx";
import { draftProjectSettings } from "./settings.ts";

export function DraftProjectSettings() {
  const settings = useSyncExternalStore(draftProjectSettings.subscribe, draftProjectSettings.get);
  return (
    <Section>
      <Row
        title="On start"
        description="The new thread the app opens at start goes to the sidebar's project, not the last used one"
      >
        <Switch
          checked={settings.onStart}
          label="Use the sidebar's project on start"
          onChange={(onStart) => draftProjectSettings.update({ onStart })}
        />
      </Row>
      <Row
        title="Follow the sidebar"
        description="Switching the sidebar's project moves an empty new thread to it"
      >
        <Switch
          checked={settings.followScope}
          label="Follow the sidebar's project"
          onChange={(followScope) => draftProjectSettings.update({ followScope })}
        />
      </Row>
    </Section>
  );
}
