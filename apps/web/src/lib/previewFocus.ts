import { focusedDocument } from "../detachedRightPanelStore";

// A webview in the detached panel window belongs to that window's realm, so no instanceof here.
function focusedElement(): Element | null {
  const activeElement = focusedDocument().activeElement;
  return activeElement?.isConnected ? activeElement : null;
}

export function isPreviewFocused(): boolean {
  const activeElement = focusedElement();
  if (activeElement === null) return false;
  if (activeElement.tagName.toLowerCase() === "webview") return true;
  // Page overlays of a sheet-hosted browser render outside the panel, above its webview.
  if (activeElement.closest("[data-browser-surface-overlay]")) return true;
  // A side chat shares the preview's right panel but is a chat, not the preview.
  return (
    activeElement.closest("[data-preview-panel-mode]") !== null &&
    activeElement.closest("[data-side-chat-pane]") === null
  );
}

/** Narrower than isPreviewFocused, whose panel also hosts PR, diff, files and other surfaces. */
export function isBrowserSurfaceFocused(): boolean {
  const activeElement = focusedElement();
  if (activeElement === null) return false;
  if (activeElement.tagName.toLowerCase() === "webview") return true;
  if (activeElement.closest("[data-browser-surface-overlay]")) return true;
  const panel = activeElement.closest("[data-preview-panel-mode]");
  return panel?.querySelector("[data-preview-view]") != null;
}

export function isPanelFindAvailable(): boolean {
  if (isBrowserSurfaceFocused()) return true;
  const panel = focusedElement()?.closest("[data-preview-panel-mode]");
  if (!panel) return false;
  return Array.from(panel.querySelectorAll("[data-panel-find-responder]")).some(
    (responder) => responder.getClientRects().length > 0,
  );
}
