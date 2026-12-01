import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "preact/compat";

import { activeRoute, navigate, readScopeLabel, selectScope, watchScope } from "../app.ts";
import { getDrafts, subscribeDrafts, type Draft } from "../drafts.ts";
import { ProjectIcon } from "./ProjectIcon.tsx";
import { orderProjects, useOrderedProjects } from "./projects.ts";
import { railSettings } from "./settings.ts";
import {
  getState,
  subscribe,
  threadsAskedByChildren,
  type Project,
  type SideChat,
  type Subagent,
  type Thread,
} from "../store.ts";

interface ProjectActivity {
  readonly working: number;
  readonly waiting: number;
  readonly needsInput: ReadonlyArray<Thread>;
  readonly unread: ReadonlyArray<Thread>;
  readonly drafts: ReadonlyArray<Draft>;
}

function summarize(
  threads: ReadonlyMap<string, Thread>,
  sideChats: ReadonlyMap<string, SideChat>,
  subagents: ReadonlyMap<string, Subagent>,
  drafts: ReadonlyArray<Draft>,
  route: string,
): Map<string, ProjectActivity> {
  const byProject = new Map<
    string,
    { working: number; waiting: number; needsInput: Thread[]; unread: Thread[]; drafts: Draft[] }
  >();
  const entry = (projectId: string) => {
    let found = byProject.get(projectId);
    if (!found) {
      found = { working: 0, waiting: 0, needsInput: [], unread: [], drafts: [] };
      byProject.set(projectId, found);
    }
    return found;
  };
  const asked = threadsAskedByChildren(threads, sideChats, subagents);
  for (const thread of threads.values()) {
    // Settled with subagents still running; may also be unread.
    if (thread.waiting) entry(thread.projectId).waiting += 1;
    if (thread.needsInput || asked.has(thread.id)) entry(thread.projectId).needsInput.push(thread);
    else if (thread.working) entry(thread.projectId).working += 1;
    // The open thread is marked visited a moment after its run finishes; skip it so
    // the badge doesn't flash in between.
    else if (thread.unread && !route.endsWith(`/${thread.id}`)) {
      entry(thread.projectId).unread.push(thread);
    }
  }
  for (const sideChat of sideChats.values()) {
    if (sideChat.working) entry(sideChat.projectId).working += 1;
    // A side chat has no route of its own: flag its parent, which opens it in a tab.
    else if (sideChat.unread && sideChat.parentThreadId !== null) {
      const parent = threads.get(sideChat.parentThreadId);
      if (!parent || route.endsWith(`/${parent.id}`)) continue;
      const found = entry(parent.projectId);
      if (!found.needsInput.includes(parent) && !found.unread.includes(parent)) found.unread.push(parent);
    }
  }
  for (const draft of drafts) {
    // The sidebar doesn't flag the draft you are looking at either.
    if (draft.path === route) continue;
    const projectId = threads.get(draft.threadId)?.projectId ?? draft.projectId;
    if (projectId) entry(projectId).drafts.push(draft);
  }
  return byProject;
}

/** Sidebar scope and current route; both change with the app's DOM. */
function useAppLocation(): { scopeLabel: string | null; route: string } {
  const [scopeLabel, setScopeLabel] = useState(readScopeLabel);
  const [route, setRoute] = useState(activeRoute);
  useEffect(
    () =>
      watchScope(() => {
        setScopeLabel(readScopeLabel());
        setRoute(activeRoute());
      }),
    [],
  );
  return { scopeLabel, route };
}

/** The project's activity, for its tooltip. */
function activitySummary(activity: ProjectActivity | undefined): string {
  const parts: string[] = [];
  if (activity?.needsInput.length) parts.push(`${activity.needsInput.length} waiting for you`);
  if (activity?.working) parts.push(`${activity.working} working`);
  if (activity?.waiting) parts.push(`${activity.waiting} waiting on background work`);
  if (activity?.unread.length) parts.push(`${activity.unread.length} finished`);
  if (activity?.drafts.length) parts.push(`${activity.drafts.length} unsent draft`);
  return parts.join(" · ");
}

interface Tip {
  readonly title: string;
  readonly detail: string;
  /** Viewport coordinates of the item's right edge, vertically centered. */
  readonly left: number;
  readonly top: number;
}

/** Name popover beside a narrow rail's item; fixed, so the scrolling list doesn't clip it. */
function RailTooltip({ tip }: { tip: Tip }) {
  return (
    <div class="t3rail-tooltip" role="tooltip" style={{ left: tip.left, top: tip.top }}>
      <span class="t3rail-tooltip-title">{tip.title}</span>
      {tip.detail ? <span class="t3rail-tooltip-detail">{tip.detail}</span> : null}
    </div>
  );
}

/** Activity arc around a wide rail's item; CSS shows it while the item is working. */
function Sweep() {
  return (
    <svg class="t3rail-sweep" aria-hidden="true">
      <rect pathLength="100" />
    </svg>
  );
}

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/** FLIP: slides slots from where they are on screen whenever the order changes. */
function useSlideOnReorder(
  slots: ReadonlyMap<string, HTMLElement>,
  order: unknown,
  draggedId: string | undefined,
): void {
  const lastTops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const tops = new Map<string, number>();
    for (const [id, el] of slots) {
      const top = el.offsetTop;
      tops.set(id, top);
      // The dragged slot follows the pointer instead.
      if (id === draggedId) continue;
      // Mid-slide, or the pointer offset of a just released slot.
      const shift = new DOMMatrix(getComputedStyle(el).transform).m42;
      el.style.transform = "";
      const last = lastTops.current.get(id);
      if (last === undefined || last + shift === top || reducedMotion.matches) continue;
      for (const animation of el.getAnimations()) animation.cancel();
      el.animate(
        [{ transform: `translateY(${last + shift - top}px)` }, { transform: "none" }],
        { duration: 150, easing: "ease-out" },
      );
    }
    lastTops.current = tops;
  }, [order]);
}

/** Pointer travel before a press on a project becomes a drag. */
const DRAG_THRESHOLD = 4;

export function Rail() {
  const state = useSyncExternalStore(subscribe, getState);
  const drafts = useSyncExternalStore(subscribeDrafts, getDrafts);
  const { scopeLabel, route } = useAppLocation();
  const settings = useSyncExternalStore(railSettings.subscribe, railSettings.get);
  // While dragging, the order the rail previews; saved on release.
  const [drag, setDrag] = useState<{ id: string; order: string[] } | null>(null);
  // Read by the document listeners, which outlive a render.
  const dragRef = useRef(drag);
  dragRef.current = drag;
  /** Where the dragged slot was grabbed, and where the pointer is now; list coordinates. */
  const pointer = useRef<{ grab: number; clientY: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const slots = useRef(new Map<string, HTMLDivElement>()).current;
  const live = state.status === "live";
  const manual = settings.projectSort === "manual";
  const allProjects = useOrderedProjects();
  const hidden = useMemo(() => new Set(settings.hiddenProjects), [settings.hiddenProjects]);
  const { projects, dividerBefore } = useMemo(() => {
    const ordered = drag ? orderProjects(allProjects, drag.order) : allProjects;
    // A hidden project's divider lands before the next visible project; none goes
    // first or last, and adjacent ones collapse into one.
    const above = new Set(settings.dividersAbove);
    const below = new Set(settings.dividersBelow);
    const dividerBefore = new Set<string>();
    let pending = false;
    let seenVisible = false;
    for (const project of ordered) {
      if (above.has(project.id)) pending = true;
      if (!hidden.has(project.id)) {
        if (pending && seenVisible) dividerBefore.add(project.id);
        pending = false;
        seenVisible = true;
      }
      if (below.has(project.id)) pending = true;
    }
    return { projects: ordered.filter((project) => !hidden.has(project.id)), dividerBefore };
  }, [allProjects, drag, hidden, settings.dividersAbove, settings.dividersBelow]);
  const wide = settings.width === "wide";
  // `#root` makes room for the rail through `--t3rail-width`, set per width on <html>.
  useLayoutEffect(() => {
    document.documentElement.dataset.t3rail = settings.width;
  }, [settings.width]);
  useSlideOnReorder(slots, projects, drag?.id);
  useLayoutEffect(() => follow(), [projects]);
  const activity = useMemo(
    () => summarize(state.threads, state.sideChats, state.subagents, drafts, route),
    [state.threads, state.sideChats, state.subagents, drafts, route],
  );
  // Hidden projects have no slot to mark, so "All projects" carries their activity.
  const hiddenActivity = useMemo(() => {
    const entries = allProjects.flatMap((project) => {
      const entry = hidden.has(project.id) ? activity.get(project.id) : undefined;
      return entry ? [entry] : [];
    });
    return {
      working: entries.some((e) => e.working > 0),
      waiting: entries.some((e) => e.waiting > 0),
      attention: [...entries.flatMap((e) => e.needsInput), ...entries.flatMap((e) => e.unread)],
    };
  }, [allProjects, hidden, activity]);
  const hiddenAttention = hiddenActivity.attention;
  const [tip, setTip] = useState<Tip | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>();
  const hideTip = () => {
    clearTimeout(hideTimer.current);
    setTip(null);
  };
  // Selecting a project briefly lays the app's scope picker over the rail, a leave and
  // re-enter in quick succession; a short grace keeps that from blinking the tip.
  const leaveTip = () => {
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setTip(null), 100);
  };
  // The wide rail shows its label, and tooltips can be turned off; both keep a native title.
  const nativeTitles = wide || !settings.tooltips;
  // Dropping the hover handlers means a shown tip would never hear the leave.
  useEffect(hideTip, [nativeTitles]);
  /** Hover/focus props for an item: the tooltip popover, or a native title. */
  const tipProps = (title: string, detail: string) =>
    nativeTitles
      ? { title: detail ? `${title} · ${detail}` : title }
      : {
          "aria-label": title,
          onPointerEnter: (event: PointerEvent) => showTip(event.currentTarget, title, detail),
          onPointerLeave: leaveTip,
          // Keyboard focus only: a click focuses too, and the app then takes focus back.
          onFocus: (event: FocusEvent) => {
            const target = event.currentTarget;
            if (target instanceof HTMLElement && target.matches(":focus-visible")) {
              showTip(target, title, detail);
            }
          },
          onBlur: (event: FocusEvent) => {
            const target = event.currentTarget;
            if (target instanceof HTMLElement && !target.matches(":hover")) hideTip();
          },
        };
  const showTip = (target: EventTarget | null, title: string, detail: string) => {
    if (!(target instanceof HTMLElement) || dragRef.current) return;
    clearTimeout(hideTimer.current);
    const rect = target.getBoundingClientRect();
    setTip({ title, detail, left: rect.right, top: rect.top + rect.height / 2 });
  };

  const listY = (list: HTMLElement, clientY: number) =>
    clientY - list.getBoundingClientRect().top + list.scrollTop;

  /** Keeps the dragged slot under the pointer; its layout spot moves as the order does. */
  const follow = () => {
    const el = dragRef.current && slots.get(dragRef.current.id);
    if (!el || !pointer.current || !listRef.current) return;
    const y = listY(listRef.current, pointer.current.clientY) - pointer.current.grab;
    el.style.transform = `translateY(${y - el.offsetTop}px)`;
  };

  /** Puts the dragged project before the first slot whose middle is below the pointer. */
  const previewDrop = (clientY: number) => {
    const current = dragRef.current;
    if (!current || !listRef.current) return;
    const y = listY(listRef.current, clientY);
    // offsetTop ignores transforms, so slides and the dragged slot don't shift targets.
    let before: HTMLElement | undefined;
    let beforeId: string | undefined;
    for (const [id, slot] of slots) {
      if (id === current.id || slot.offsetTop + slot.offsetHeight / 2 <= y) continue;
      if (!before || slot.offsetTop < before.offsetTop) [before, beforeId] = [slot, id];
    }
    // Hidden projects keep their place, so unhiding one puts it back where it was.
    const order = current.order.filter((id) => id !== current.id);
    order.splice(beforeId ? order.indexOf(beforeId) : order.length, 0, current.id);
    if (order.every((id, index) => id === current.order[index])) return;
    dragRef.current = { id: current.id, order };
    setDrag(dragRef.current);
  };

  /** A press turns into a drag once it moves; a plain click still selects the project. */
  const pressProject = (event: PointerEvent, id: string) => {
    const el = slots.get(id);
    const list = listRef.current;
    if (!manual || event.button !== 0 || !el || !list) return;
    const { pointerId, clientY: startY } = event;
    const grab = listY(list, startY) - el.offsetTop;

    const move = (moved: PointerEvent) => {
      if (moved.pointerId !== pointerId) return;
      if (!pointer.current) {
        if (Math.abs(moved.clientY - startY) < DRAG_THRESHOLD) return;
        pointer.current = { grab, clientY: moved.clientY };
        el.setPointerCapture(pointerId);
        hideTip();
        dragRef.current = { id, order: allProjects.map((project) => project.id) };
        setDrag(dragRef.current);
      }
      pointer.current.clientY = moved.clientY;
      follow();
      previewDrop(moved.clientY);
    };
    const finish = (save: boolean) => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", release);
      document.removeEventListener("pointercancel", cancel);
      document.removeEventListener("keydown", escape, true);
      if (!pointer.current) return;
      pointer.current = null;
      if (save && dragRef.current) railSettings.update({ projectOrder: dragRef.current.order });
      dragRef.current = null;
      setDrag(null);
      // The release would also click the project under it.
      const swallow = (click: Event) => click.stopPropagation();
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true));
    };
    const release = (up: PointerEvent) => up.pointerId === pointerId && finish(true);
    const cancel = (up: PointerEvent) => up.pointerId === pointerId && finish(false);
    const escape = (key: KeyboardEvent) => {
      if (key.key !== "Escape" || !pointer.current) return;
      key.stopPropagation();
      finish(false);
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", release);
    document.addEventListener("pointercancel", cancel);
    document.addEventListener("keydown", escape, true);
  };

  /**
   * Opening a thread the sidebar filter hides makes the app widen it to all projects,
   * so a filtered sidebar moves to the thread's project first.
   */
  const openInProject = async (project: Project, path: string) => {
    if (scopeLabel !== null && scopeLabel !== project.title) await selectScope(project.title);
    navigate(path);
  };
  const openThread = (project: Project, thread: Thread) => {
    if (state.environmentId) void openInProject(project, `/${state.environmentId}/${thread.id}`);
  };

  return (
    <nav
      class="t3rail"
      data-status={state.status}
      aria-label="Projects"
      style={{
        "--t3rail-background": settings.background ?? undefined,
        "--t3rail-pill-background": settings.pillBackground ?? undefined,
      }}
    >
      <div class="t3rail-slot">
        <span class="t3rail-pill" />
        <button
          type="button"
          class="t3rail-item t3rail-all"
          data-active={scopeLabel === null}
          data-working={hiddenActivity.working}
          data-waiting={!hiddenActivity.working && hiddenActivity.waiting}
          {...tipProps("All projects", "")}
          onClick={() => void selectScope(null)}
        >
          <span class="t3rail-icon">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
            </svg>
          </span>
          <span class="t3rail-label">All projects</span>
          <Sweep />
        </button>
        {hiddenAttention.length > 0 ? (
          <button
            type="button"
            class="t3rail-badge"
            title={`Open "${hiddenAttention[0]!.title}" (hidden project)`}
            onClick={() => {
              const thread = hiddenAttention[0]!;
              const project = state.projects.get(thread.projectId);
              if (project) openThread(project, thread);
            }}
          >
            {hiddenAttention.length}
          </button>
        ) : null}
      </div>
      <div class="t3rail-separator" />
      <div class="t3rail-list" ref={listRef} onScroll={hideTip}>
        {projects.map((project) => {
          const entry = activity.get(project.id);
          // Waiting threads first: they block an agent, a finished one doesn't.
          const attention = [...(entry?.needsInput ?? []), ...(entry?.unread ?? [])];
          const draft = entry?.drafts[0];
          return (
            <Fragment key={project.id}>
              {dividerBefore.has(project.id) ? <div class="t3rail-separator" /> : null}
              <div
                class="t3rail-slot"
                ref={(el) => {
                  if (el) slots.set(project.id, el);
                  else slots.delete(project.id);
                }}
                data-dragging={drag?.id === project.id}
                onPointerDown={(event) => pressProject(event, project.id)}
                // Native drag of the favicon would steal the pointer.
                onDragStart={(event) => event.preventDefault()}
              >
                <span class="t3rail-pill" />
                <button
                  type="button"
                  class="t3rail-item"
                  data-active={scopeLabel === project.title}
                  data-working={(entry?.working ?? 0) > 0}
                  data-waiting={!entry?.working && (entry?.waiting ?? 0) > 0}
                  {...tipProps(project.title, activitySummary(entry))}
                  onClick={() =>
                    void selectScope(project.title)
                  }
                >
                  <span class="t3rail-icon">
                    <ProjectIcon project={project} live={live} />
                  </span>
                  <span class="t3rail-label">{project.title}</span>
                  <Sweep />
                </button>
                {attention.length > 0 ? (
                  <button
                    type="button"
                    class="t3rail-badge"
                    title={`Open "${attention[0]!.title}"`}
                    onClick={() => openThread(project, attention[0]!)}
                  >
                    {attention.length}
                  </button>
                ) : null}
                {draft ? (
                  <button
                    type="button"
                    class="t3rail-draft"
                    title={
                      entry!.drafts.length > 1
                        ? `${entry!.drafts.length} unsent drafts`
                        : "Open unsent draft"
                    }
                    onClick={() => void openInProject(project, draft.path)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                      <path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
                    </svg>
                  </button>
                ) : null}
              </div>
            </Fragment>
          );
        })}
      </div>
      <div class="t3rail-footer">
        <button
          type="button"
          class="t3rail-item t3rail-tool"
          title={wide ? "Collapse rail" : "Expand rail"}
          aria-expanded={wide}
          onClick={() => railSettings.update({ width: wide ? "narrow" : "wide" })}
        >
          <span class="t3rail-icon">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect width="18" height="18" x="3" y="3" rx="2" />
              <path d="M9 3v18" />
              <path d={wide ? "m16 15-3-3 3-3" : "m14 9 3 3-3 3"} />
            </svg>
          </span>
          <span class="t3rail-label">Collapse</span>
        </button>
      </div>
      {tip && !nativeTitles && !drag ? <RailTooltip tip={tip} /> : null}
    </nav>
  );
}
