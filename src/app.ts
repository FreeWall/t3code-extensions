/**
 * Actions on the running app. Which project the sidebar is filtered to lives only in
 * the app's client store, so the rail reads it from, and drives, the sidebar's own
 * "Projects" picker. Selectors here follow `Sidebar.tsx`; expect to
 * touch them when a nightly reshapes the sidebar header.
 */

const SCOPE_TRIGGER =
  '[data-slot="sidebar"] button:is([aria-label="Projects"], [aria-label^="Projects: "])';
const SCOPE_LABEL_PREFIX = "Projects: ";
const WAIT_TIMEOUT_MS = 1500;

/** The sidebar's project picker; null while the sidebar isn't rendered (Settings, startup). */
export const scopeTrigger = (): HTMLElement | null => document.querySelector(SCOPE_TRIGGER);

/** Display name of the project the sidebar is filtered to; null for all projects. */
export function readScopeLabel(): string | null {
  const label = scopeTrigger()?.getAttribute("aria-label") ?? "";
  return label.startsWith(SCOPE_LABEL_PREFIX) ? label.slice(SCOPE_LABEL_PREFIX.length) : null;
}

/** Current route path, `/…`, under hash routing (desktop) or the pathname (browser). */
export function activeRoute(): string {
  return window.location.hash.startsWith("#/")
    ? window.location.hash.slice(1).split("?")[0]!
    : window.location.pathname;
}

/** Calls back whenever the sidebar's scope may have changed. */
export function watchScope(onChange: () => void): () => void {
  let frame = 0;
  const observer = new MutationObserver(() => {
    if (frame !== 0) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      onChange();
    });
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["aria-label"],
  });
  return () => observer.disconnect();
}

export function waitFor<T>(find: () => T | null | undefined): Promise<T | null> {
  return new Promise((resolve) => {
    const found = find();
    if (found) return resolve(found);
    const deadline = performance.now() + WAIT_TIMEOUT_MS;
    const tick = () => {
      const next = find();
      if (next) resolve(next);
      else if (performance.now() > deadline) resolve(null);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/** Base UI listens to pointer events as well as clicks; send the whole sequence. */
function press(element: HTMLElement): void {
  const init = { bubbles: true, cancelable: true, composed: true, button: 0, pointerType: "mouse" };
  element.dispatchEvent(new PointerEvent("pointerdown", init));
  element.dispatchEvent(new MouseEvent("mousedown", init));
  element.dispatchEvent(new PointerEvent("pointerup", init));
  element.dispatchEvent(new MouseEvent("mouseup", init));
  element.click();
}

const optionLabel = (option: Element): string =>
  (option.querySelector(".truncate")?.textContent ?? option.textContent ?? "").trim();

/**
 * Client-side navigation. The desktop window uses hash routing (`t3code://app/#/…`);
 * assigning the hash fires the popstate TanStack Router listens to.
 */
export function navigate(path: string): void {
  if (window.location.hash.startsWith("#/")) {
    if (window.location.hash !== `#${path}`) window.location.hash = path;
    return;
  }
  if (window.location.pathname === path) return;
  window.history.pushState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
}

/**
 * Filters the sidebar to the project with this display name, or to all projects when
 * `label` is null. Routes without the thread sidebar (Settings) go home first.
 */
export async function selectScope(label: string | null): Promise<boolean> {
  if (readScopeLabel() === label) return true;
  if (scopeTrigger() === null) navigate("/");
  const trigger = await waitFor(scopeTrigger);
  if (trigger === null) return false;

  // Other listboxes can be open on the page (thread views render their own pickers),
  // so only count the one offering "All projects".
  const options = (listbox: Element) =>
    Array.from(listbox.querySelectorAll<HTMLElement>('[role="option"]'));
  const listbox = () =>
    Array.from(document.querySelectorAll('[role="listbox"]')).find((candidate) =>
      options(candidate).some((option) => optionLabel(option) === "All projects"),
    );
  if (listbox() === undefined) trigger.click();
  if ((await waitFor(listbox)) === null) {
    press(trigger);
    if ((await waitFor(listbox)) === null) return false;
  }
  const wanted = label ?? "All projects";
  const option = await waitFor(() => {
    const open = listbox();
    return open && options(open).find((candidate) => optionLabel(candidate) === wanted);
  });
  if (option === null) {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    return false;
  }
  option.click();
  if ((await waitFor(() => readScopeLabel() === label || null)) === null) press(option);
  return readScopeLabel() === label;
}

const NEW_THREAD_BUTTON = '[data-slot="sidebar"] button[aria-label="New thread"]';
const PALETTE_ITEM = '[aria-label="Command palette"] [data-slot="command-item"]';

const paletteItem = (label: string): HTMLElement | undefined =>
  Array.from(document.querySelectorAll<HTMLElement>(PALETTE_ITEM)).find(
    (item) => item.querySelector(".truncate")?.textContent?.trim() === label,
  );

/**
 * Starts (or reopens) the new-thread draft of the project the sidebar is filtered to,
 * with the sidebar's own New thread button. Filtered, the app opens the draft directly
 * (`resolveScopedNewThreadProjectRef`); the folder sidebar opens the "New thread in..."
 * picker instead, picked here while hidden so it doesn't flash.
 */
export async function startScopedNewThread(label: string): Promise<void> {
  const button = document.querySelector<HTMLElement>(NEW_THREAD_BUTTON);
  if (button === null) return;
  const from = activeRoute();
  document.documentElement.dataset.t3newthread = "";
  try {
    button.click();
    const result = await waitFor(() => (activeRoute() !== from ? true : paletteItem(label)));
    if (result instanceof HTMLElement) result.click();
  } finally {
    delete document.documentElement.dataset.t3newthread;
  }
}
