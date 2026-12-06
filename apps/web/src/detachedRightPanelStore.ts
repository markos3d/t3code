import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

interface DetachedRightPanelState {
  /** The user's chosen mode. It survives restarts, so a detached panel reopens with the app. */
  readonly detached: boolean;
  /** The detached window's root element, while that window is open. */
  readonly windowRoot: HTMLElement | null;
  /** Where the active thread renders its panel while the detached window is open. */
  readonly container: HTMLElement | null;
  /** Runs as the panel docks, so the open thread can show its panel in the main window. */
  readonly beforeDock: (() => void) | null;
  /** The thread whose panel the detached window shows. */
  readonly threadKey: string | null;
  readonly undock: () => void;
  /**
   * Docks the panel by having the desktop close its window, like the window's own close button.
   * The desktop then sees the close while the window's browser pages are alive and carries
   * their history over; a window this page closes itself would lose it.
   */
  readonly dock: () => void;
  /** The detached window closed, or could not open. */
  readonly finishDock: () => void;
  readonly setPanelThread: (threadKey: string | null, beforeDock: (() => void) | null) => void;
  readonly setWindowRoot: (windowRoot: HTMLElement | null) => void;
  readonly setContainer: (container: HTMLElement | null) => void;
}

export const useDetachedRightPanelStore = create<DetachedRightPanelState>()(
  persist(
    (set, get) => ({
      detached: false,
      windowRoot: null,
      container: null,
      beforeDock: null,
      threadKey: null,
      undock: () => set({ detached: true }),
      dock: () => {
        const panelWindow = get().windowRoot?.ownerDocument.defaultView;
        if (!panelWindow) get().finishDock();
        else if (window.desktopBridge) void window.desktopBridge.closeDetachedPanel();
        else panelWindow.close();
      },
      finishDock: () => {
        get().beforeDock?.();
        set({ detached: false });
      },
      setPanelThread: (threadKey, beforeDock) => set({ threadKey, beforeDock }),
      setWindowRoot: (windowRoot) => set({ windowRoot }),
      setContainer: (container) => set({ container }),
    }),
    {
      name: "t3code:right-panel-detached:v1",
      version: 1,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      partialize: (state) => ({ detached: state.detached }),
    },
  ),
);

/** The document that holds keyboard focus: the detached panel window's while it has focus. */
export function focusedDocument(): Document {
  const panelDocument = useDetachedRightPanelStore.getState().windowRoot?.ownerDocument;
  return panelDocument?.hasFocus() ? panelDocument : document;
}

/** Raises the detached panel window, if one is open. */
export function focusDetachedRightPanel(): void {
  useDetachedRightPanelStore.getState().windowRoot?.ownerDocument.defaultView?.focus();
}
