import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";
import {
  createPopoutContainer,
  openPopoutWindow,
  type PanelPopout,
  stylesLoaded,
  trackWorkingPopout,
  useThreadPopoutStore,
} from "./threadPopoutStore";

interface PanelWindowBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const PANEL_WINDOW_KEY = "right-panel";
const DEFAULT_PANEL_WINDOW_SIZE = { width: 720, height: 800 } as const;

interface DetachedPanelState {
  readonly detached: boolean;
  readonly bounds: PanelWindowBounds | null;
}

/** Whether the right panel is in its own window. It survives restarts, as does the window's place. */
export const useDetachedPanelStore = create<DetachedPanelState>()(
  persist((): DetachedPanelState => ({ detached: false, bounds: null }), {
    name: "t3code:detached-right-panel:v1",
    version: 1,
    storage: createJSONStorage(() =>
      resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
    ),
  }),
);

export const undockRightPanel = () => useDetachedPanelStore.setState({ detached: true });
export const dockRightPanel = () => useDetachedPanelStore.setState({ detached: false });

/** Brings the panel's window to the front. A page cannot raise an Electron window by itself. */
export function revealDetachedPanel(): void {
  const { panel } = useThreadPopoutStore.getState();
  if (panel) void window.desktopBridge?.revealThreadPopout(panel.name);
}

interface ScreenArea {
  readonly availLeft: number;
  readonly availTop: number;
  readonly availWidth: number;
  readonly availHeight: number;
}

/** The saved place, unless its display is gone and the window would open out of reach. */
async function reachableBounds(): Promise<PanelWindowBounds | null> {
  const { bounds } = useDetachedPanelStore.getState();
  if (bounds === null) return null;
  const { getScreenDetails } = window as Window & {
    getScreenDetails?: () => Promise<{ readonly screens: ReadonlyArray<ScreenArea> }>;
  };
  const screens = await getScreenDetails?.call(window).then(
    (details) => details.screens,
    () => undefined,
  );
  const titleBarX = bounds.x + bounds.width / 2;
  const titleBarY = bounds.y + 16;
  return screens?.some(
    (screen) =>
      titleBarX >= screen.availLeft &&
      titleBarX < screen.availLeft + screen.availWidth &&
      titleBarY >= screen.availTop &&
      titleBarY < screen.availTop + screen.availHeight,
  )
    ? bounds
    : null;
}

/**
 * Opens the panel's window and returns what closes it. `onFailed` runs when the window could not
 * be made. The user closing the window docks the panel; this page going away does not, so the
 * window opens again with the app.
 */
export function openDetachedPanel(onFailed: (error?: unknown) => void): () => void {
  let stopped = false;
  let close = () => {};
  const open = async () => {
    const bounds = await reachableBounds();
    if (stopped) return;
    const opened = await openPopoutWindow(
      "t3-right-panel",
      bounds ? { left: bounds.x, top: bounds.y } : undefined,
    );
    if (opened === null) return onFailed();
    const { window: child } = opened;
    const saveBounds = () => {
      if (child.closed || child.innerWidth === 0) return;
      // Windows counts an invisible border in the outer size. Opening at a place and sizing the
      // content each shift the window left by one side of it.
      const border = child.outerWidth - child.innerWidth;
      useDetachedPanelStore.setState({
        bounds: {
          x: child.screenX + border,
          y: child.screenY,
          width: child.innerWidth,
          height: child.innerHeight,
        },
      });
    };
    close = () => {
      saveBounds();
      window.removeEventListener("pagehide", close);
      child.removeEventListener("pagehide", dockRightPanel);
      useThreadPopoutStore.setState((state) => ({
        panel: null,
        workingKey: state.workingKey === PANEL_WINDOW_KEY ? null : state.workingKey,
      }));
      opened.stopMirroringStyles();
      child.close();
    };
    if (stopped) return close();
    const { width, height } = bounds ?? DEFAULT_PANEL_WINDOW_SIZE;
    child.resizeTo(width, height);
    window.addEventListener("pagehide", close);
    child.addEventListener("pagehide", dockRightPanel);
    // No event reports a move, so the place is read when the user turns to or from the window.
    for (const event of ["resize", "focus", "blur"]) child.addEventListener(event, saveBounds);
    const [, icons] = await Promise.all([stylesLoaded(child.document), import("./pierre-icons")]);
    if (stopped || child.closed) return;
    icons.ensurePierreIconSprite(child.document);
    const content = createPopoutContainer(child.document);
    content.className = "peer flex h-dvh min-h-0 flex-col empty:hidden";
    const placeholder = createPopoutContainer(child.document);
    placeholder.className = "hidden h-dvh flex-col peer-empty:flex";
    const panel: PanelPopout = {
      ...opened,
      key: PANEL_WINDOW_KEY,
      content,
      placeholder,
      popups: createPopoutContainer(child.document),
    };
    trackWorkingPopout(panel);
    useThreadPopoutStore.setState((state) => ({
      panel,
      workingKey: child.document.hasFocus() ? PANEL_WINDOW_KEY : state.workingKey,
    }));
  };
  void open().catch(onFailed);
  return () => {
    stopped = true;
    close();
  };
}
