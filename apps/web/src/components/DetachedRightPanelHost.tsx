import { DESKTOP_DETACHED_PANEL_WINDOW_NAME } from "@t3tools/contracts";
import { msg, T } from "gt-react";
import { SquareArrowDownLeftIcon } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";

import { useDetachedRightPanelStore } from "../detachedRightPanelStore";
import { m } from "../i18n/messages";
import { mirrorDocument } from "../lib/detachedWindowDocument";
import { subscribeThemeCss } from "../themeCss";
import { Button } from "./ui/button";
import { toastManager } from "./ui/toast";

/**
 * Owns the desktop window the right panel moves into when the user undocks it. The window
 * outlives route and thread changes; the open thread's ChatView portals its panel into it.
 */
export function DetachedRightPanelHost() {
  const detached = useDetachedRightPanelStore((state) => state.detached);
  return detached ? <DetachedRightPanelWindow /> : null;
}

function DetachedRightPanelWindow() {
  const windowRoot = useDetachedRightPanelStore((state) => state.windowRoot);
  const setContainer = useDetachedRightPanelStore((state) => state.setContainer);
  const dock = useDetachedRightPanelStore((state) => state.dock);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns a native window: opens it on mount, closes it on unmount, and docks the panel when the user closes it
  useEffect(() => {
    const store = useDetachedRightPanelStore.getState();
    // An empty URL reclaims the window this page opened before a reload instead of reloading it.
    const panelWindow = window.open("", DESKTOP_DETACHED_PANEL_WINDOW_NAME);
    if (panelWindow === null) {
      store.finishDock();
      toastManager.add({ type: "error", title: m(msg("Could not open the panel window")) });
      return;
    }
    const panelDocument = panelWindow.document;
    panelDocument.head.replaceChildren();
    panelDocument.body.replaceChildren();
    const stopMirroring = mirrorDocument(document, panelDocument, {
      subscribeAdoptedStyles: subscribeThemeCss,
    });
    panelDocument.title = m(msg("Workspace panel"));
    const rootElement = document.createElement("div");
    rootElement.className = "flex h-full min-h-0 flex-col bg-background text-foreground";
    panelDocument.body.append(rootElement);
    store.setWindowRoot(rootElement);

    let releasing = false;
    // Only the user closing the window docks the panel. The main window unloading keeps the
    // detached mode, so the panel window opens again with the app.
    const onPanelWindowHide = () => {
      if (!releasing) useDetachedRightPanelStore.getState().finishDock();
    };
    const onMainWindowHide = () => {
      releasing = true;
      // This page's script dies with it; leftover controls would not respond until the reload reclaims the window.
      panelDocument.body.replaceChildren();
    };
    panelWindow.addEventListener("pagehide", onPanelWindowHide);
    window.addEventListener("pagehide", onMainWindowHide);
    return () => {
      releasing = true;
      panelWindow.removeEventListener("pagehide", onPanelWindowHide);
      window.removeEventListener("pagehide", onMainWindowHide);
      stopMirroring();
      useDetachedRightPanelStore.getState().setWindowRoot(null);
      // A closing window still answers to its name; a quick undock must get a new one.
      panelWindow.name = "";
      panelWindow.close();
    };
  }, []);

  if (windowRoot === null) return null;
  return createPortal(
    <>
      <div ref={setContainer} className="peer flex min-h-0 flex-1 flex-col empty:hidden" />
      <div className="hidden min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center peer-empty:flex">
        <p className="text-muted-foreground text-sm">
          <T>Open a thread to show its panel here.</T>
        </p>
        <Button variant="outline" size="sm" onClick={dock}>
          <SquareArrowDownLeftIcon />
          <T>Dock back to main window</T>
        </Button>
      </div>
    </>,
    windowRoot,
  );
}
