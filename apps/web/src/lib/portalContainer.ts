import { createContext, use } from "react";

const PortalContainerContext = createContext<HTMLElement | undefined>(undefined);

/**
 * Sets where overlays (menus, tooltips, dialogs) portal. Base UI portals into the global
 * document's body, which is the wrong window for content rendered into another window.
 */
export const PortalContainerProvider = PortalContainerContext.Provider;

export function usePortalContainer(): HTMLElement | undefined {
  return use(PortalContainerContext);
}
