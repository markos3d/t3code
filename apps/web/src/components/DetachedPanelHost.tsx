import { getMessages, msg, T } from "gt-react";
import { SquareArrowDownLeftIcon } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect } from "react";
import { createPortal } from "react-dom";

import { dockRightPanel, openDetachedPanel, useDetachedPanelStore } from "../detachedPanelStore";
import { OwnerWindowContext } from "../lib/ownerWindow";
import { usePanelAnimationSettings } from "../panelAnimations";
import { type PanelPopout, useThreadPopoutStore } from "../threadPopoutStore";
import { useChatShortcuts } from "./chat/useChatShortcuts";
import { ConfirmDialogHost } from "./ConfirmDialogHost";
import { startPopoutWindow } from "./ThreadPopoutHost";
import { Button } from "./ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "./ui/empty";
import { PortalContainerContext } from "./ui/portal-container";
import { SharedTooltipProvider } from "./ui/shared-tooltip";
import { toastManager } from "./ui/toast";

/** Draws its children for the panel's window, so their popups, keys and sizes are that window's. */
export function DetachedPanelWindowScope(props: {
  readonly panel: PanelPopout;
  readonly children: ReactNode;
}) {
  return (
    <OwnerWindowContext value={props.panel.window}>
      <PortalContainerContext value={props.panel.popups}>
        <SharedTooltipProvider>{props.children}</SharedTooltipProvider>
      </PortalContainerContext>
    </OwnerWindowContext>
  );
}

/** The panel of the main window's chat, drawn in the panel's window. */
export function DetachedPanelContent(props: {
  readonly panel: PanelPopout;
  readonly title: string;
  readonly children: ReactNode;
}) {
  const panelAnimations = usePanelAnimationSettings();
  return createPortal(
    <DetachedPanelWindowScope panel={props.panel}>
      <title>{props.title}</title>
      <div
        className="flex min-h-0 flex-1 flex-col bg-background text-foreground"
        data-panel-animations={panelAnimations.active ? "true" : "false"}
        style={{ "--panel-animation-duration": `${panelAnimations.durationMs}ms` } as CSSProperties}
      >
        {props.children}
      </div>
    </DetachedPanelWindowScope>,
    props.panel.content,
  );
}

/** The chat's keys while the panel's window has the keyboard. Mount inside the window's scope. */
export function DetachedPanelShortcuts(props: Parameters<typeof useChatShortcuts>[0]) {
  useChatShortcuts(props);
  return null;
}

/**
 * Owns the window of an undocked right panel. The window outlives route and thread changes; the
 * main window's chat draws its panel into it.
 */
export function DetachedPanelHost() {
  const detached = useDetachedPanelStore((state) => state.detached);
  const panel = useThreadPopoutStore((state) => state.panel);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns a native window: opens it with the mode and closes it when the mode ends
  useEffect(() => {
    if (!detached) return;
    return openDetachedPanel(async (error) => {
      dockRightPanel();
      const m = await getMessages();
      toastManager.add({
        type: "error",
        title: m(msg("Could not open the panel window")),
        ...(error instanceof Error ? { description: error.message } : {}),
      });
    });
  }, [detached]);
  return panel && <DetachedPanelPlaceholder panel={panel} />;
}

function DetachedPanelPlaceholder({ panel }: { readonly panel: PanelPopout }) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the panel window's key scopes and area focus, and stops them when it closes
  useEffect(() => startPopoutWindow(panel.window, window), [panel.window]);
  return createPortal(
    <DetachedPanelWindowScope panel={panel}>
      <ConfirmDialogHost />
      <div className="drag-region h-(--workspace-topbar-height) shrink-0" />
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyTitle>
            <T>Open a thread to show its panel here</T>
          </EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Button size="sm" variant="outline" onClick={dockRightPanel}>
            <SquareArrowDownLeftIcon />
            <T>Dock back to main window</T>
          </Button>
        </EmptyContent>
      </Empty>
    </DetachedPanelWindowScope>,
    panel.placeholder,
  );
}
