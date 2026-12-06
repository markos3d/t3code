import { DESKTOP_DETACHED_PANEL_WINDOW_NAME } from "@t3tools/contracts";
import type * as Electron from "electron";

import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import {
  type DisplayBounds,
  displayMatching,
  normalBoundsOnWindowDisplay,
  windowFitsWithinDisplay,
} from "./DisplayBounds.ts";

export function isDetachedPanelWindowRequest(
  details: Pick<Electron.HandlerDetails, "url" | "frameName">,
): boolean {
  return details.url === "about:blank" && details.frameName === DESKTOP_DETACHED_PANEL_WINDOW_NAME;
}

/**
 * The panel reopens on the display it was last on, at the same place on that display even
 * when the display layout changed. Without that display, saved bounds come back only where
 * another display holds the whole window, so an unplugged monitor never leaves it off screen.
 */
export function resolveDetachedPanelBounds(
  persistedBounds: DesktopAppSettings.DetachedPanelBounds | null,
  displays: readonly DisplayBounds[],
):
  | DesktopAppSettings.DesktopWindowBounds
  | (typeof DesktopAppSettings.DEFAULT_DETACHED_PANEL_SIZE & { readonly center: true }) {
  if (persistedBounds !== null) {
    const { display: saved, ...bounds } = persistedBounds;
    const lastDisplay =
      saved === undefined ? undefined : displays.find((display) => display.id === saved.id);
    if (saved !== undefined && lastDisplay !== undefined) {
      const width = Math.min(bounds.width, lastDisplay.width);
      const height = Math.min(bounds.height, lastDisplay.height);
      const within = (value: number, start: number, room: number) =>
        Math.min(Math.max(value, start), start + room);
      return {
        x: within(lastDisplay.x + bounds.x - saved.x, lastDisplay.x, lastDisplay.width - width),
        y: within(lastDisplay.y + bounds.y - saved.y, lastDisplay.y, lastDisplay.height - height),
        width,
        height,
      };
    }
    if (displays.some((display) => windowFitsWithinDisplay(bounds, display))) return bounds;
  }
  return { ...DesktopAppSettings.DEFAULT_DETACHED_PANEL_SIZE, center: true };
}

export function detachedPanelWindowOptions(input: {
  readonly persistedBounds: DesktopAppSettings.DetachedPanelBounds | null;
  readonly displays: readonly DisplayBounds[];
  readonly backgroundColor: string;
  readonly title: string;
  readonly icon?: string;
}): Electron.BrowserWindowConstructorOptions {
  return {
    ...resolveDetachedPanelBounds(input.persistedBounds, input.displays),
    minWidth: DesktopAppSettings.MIN_MAIN_WINDOW_SIZE.width,
    minHeight: DesktopAppSettings.MIN_MAIN_WINDOW_SIZE.height,
    autoHideMenuBar: true,
    backgroundColor: input.backgroundColor,
    title: input.title,
    ...(input.icon === undefined ? {} : { icon: input.icon }),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Browser pages shown here must be this window's own guests, or they get no input.
      webviewTag: true,
      // Keeps a page's fullscreen inside its webview, as in the main window.
      disableHtmlFullscreenWindowResize: true,
    },
  };
}

/**
 * The renderer draws the panel into this `about:blank` window from its own realm, so the
 * window needs no app page. It still gets the main window's link and navigation policy,
 * saves its bounds, and closes with the main window it belongs to. Quitting destroys the
 * window without a `close` event, so the app calls `flushBounds` before that.
 */
export function attachDetachedPanelWindow(
  panel: Electron.BrowserWindow,
  input: {
    readonly owner: Electron.BrowserWindow;
    readonly isWebUrl: (url: string) => boolean;
    readonly openExternalUrl: (url: string) => void;
    readonly persistBounds: (bounds: DesktopAppSettings.DetachedPanelBounds) => void;
    readonly readDisplays: () => readonly DisplayBounds[];
    /** Runs `task` after the debounce delay; the returned function cancels it. */
    readonly debounce: (task: () => void) => () => void;
  },
): { readonly flushBounds: () => void } {
  const contents = panel.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    if (input.isWebUrl(url)) input.openExternalUrl(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    // A reloaded main renderer reclaims this window by name, which navigates it to about:blank.
    if (url === "about:blank") return;
    event.preventDefault();
    if (input.isWebUrl(url)) input.openExternalUrl(url);
  });

  let cancelPendingPersist: (() => void) | undefined;
  const cancelPersist = () => {
    cancelPendingPersist?.();
    cancelPendingPersist = undefined;
  };
  const persistBounds = () => {
    cancelPendingPersist = undefined;
    if (panel.isDestroyed() || panel.isMinimized()) return;
    const displays = input.readDisplays();
    const windowBounds = panel.getBounds();
    const bounds =
      panel.isMaximized() || panel.isFullScreen()
        ? normalBoundsOnWindowDisplay(panel.getNormalBounds(), windowBounds, displays)
        : windowBounds;
    const normalized = DesktopAppSettings.normalizeMainWindowBounds({
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    });
    if (normalized === null) return;
    const display = displayMatching(windowBounds, displays);
    input.persistBounds(
      display?.id === undefined
        ? normalized
        : { ...normalized, display: { id: display.id, x: display.x, y: display.y } },
    );
  };
  const schedulePersist = () => {
    cancelPersist();
    cancelPendingPersist = input.debounce(persistBounds);
  };
  panel.on("move", schedulePersist);
  panel.on("resize", schedulePersist);
  const flushBounds = () => {
    cancelPersist();
    persistBounds();
  };
  panel.on("close", flushBounds);

  const closeWithOwner = () => {
    if (!panel.isDestroyed()) panel.close();
  };
  input.owner.once("closed", closeWithOwner);
  panel.once("closed", () => {
    cancelPersist();
    if (!input.owner.isDestroyed()) input.owner.removeListener("closed", closeWithOwner);
  });
  return { flushBounds };
}
