import { useState } from "react";

import type { ThreadRightPanelState } from "./rightPanelStore";

/**
 * While the right panel is in its own window, browser tabs stay in the main window: Electron
 * destroys a webview that moves to another document. The thread keeps one list of tabs with one
 * active tab, so this remembers what the other window was showing.
 */
export interface RightPanelSplitMemory {
  readonly activeId: string | null;
  readonly browserId: string | null;
  readonly detachedId: string | null;
  readonly browserOpen: boolean;
}

const EMPTY_MEMORY: RightPanelSplitMemory = {
  activeId: null,
  browserId: null,
  detachedId: null,
  browserOpen: false,
};

function nextSplitMemory(
  previous: RightPanelSplitMemory | undefined,
  state: ThreadRightPanelState,
): RightPanelSplitMemory {
  const memory = previous ?? EMPTY_MEMORY;
  const active = state.surfaces.find((surface) => surface.id === state.activeSurfaceId);
  const browserActive = active?.kind === "preview";
  // A closed tab hands the active place to its neighbour, which is not a request to show it.
  const fellBack =
    memory.activeId !== null &&
    memory.activeId !== state.activeSurfaceId &&
    !state.surfaces.some((surface) => surface.id === memory.activeId);
  const next = {
    activeId: state.activeSurfaceId,
    browserId: browserActive ? active.id : memory.browserId,
    detachedId: browserActive ? memory.detachedId : state.activeSurfaceId,
    browserOpen: state.isOpen && ((browserActive && !fellBack) || memory.browserOpen),
  };
  return previous !== undefined &&
    next.activeId === previous.activeId &&
    next.browserId === previous.browserId &&
    next.detachedId === previous.detachedId &&
    next.browserOpen === previous.browserOpen
    ? previous
    : next;
}

/** The part of the panel each window shows. */
export function splitRightPanel(state: ThreadRightPanelState, memory: RightPanelSplitMemory) {
  const part = (browser: boolean, rememberedId: string | null) => {
    const surfaces = state.surfaces.filter((surface) => (surface.kind === "preview") === browser);
    const shown = surfaces.find((surface) => surface.id === rememberedId) ?? surfaces.at(-1);
    return { ...state, surfaces, activeSurfaceId: shown?.id ?? null };
  };
  const docked = part(true, memory.browserId);
  return {
    docked: { ...docked, isOpen: memory.browserOpen && docked.surfaces.length > 0 },
    detached: { ...part(false, memory.detachedId), isOpen: true },
  };
}

export function useRightPanelSplit(
  threadKey: string | null,
  state: ThreadRightPanelState,
  enabled: boolean,
) {
  const [memories, setMemories] = useState<Readonly<Record<string, RightPanelSplitMemory>>>({});
  if (!enabled || threadKey === null) return null;
  const memory = nextSplitMemory(memories[threadKey], state);
  if (memory !== memories[threadKey]) setMemories({ ...memories, [threadKey]: memory });
  return { memory, ...splitRightPanel(state, memory) };
}
