import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@t3tools/contracts";
import { useEffect, useEffectEvent } from "react";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { focusedDocument, useDetachedRightPanelStore } from "../../detachedRightPanelStore";
import { resolveChatShortcutCommand, type ShortcutMatchContext } from "../../keybindings";
import { eventTargetElement } from "../../lib/editableFocus";
import { isTerminalCloseConfirmPending } from "../../lib/terminalCloseConfirm";
import {
  preventRepeatedTerminalCloseShortcut,
  preventTerminalCloseShortcut,
} from "../../lib/terminalCloseShortcut";
import { getTerminalFocusOwner, type TerminalFocusOwner } from "../../lib/terminalFocus";
import type { ComposerHandleRef } from "../../composerHandleContext";
import { isRightPanelShortcutBlockedByContextMenu } from "../../shortcuts/rightPanelShortcuts";
import type { BranchToolbarHandle } from "../BranchToolbar";
import { isInsideComposerFloatingLayer } from "./composerEventScope";
import {
  shouldTypeToFocusComposer,
  TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR,
} from "./composerFocusRedirect";
import { composerShortcutCommands } from "./composerShortcuts";

/** Returning false lets the key through, except for cycling while a terminal owns focus. */
type ChatShortcutHandler = (context: {
  readonly event: KeyboardEvent;
  readonly terminalFocusOwner: TerminalFocusOwner | null;
}) => boolean | void;

export type ChatShortcutCommands = Partial<Record<KeybindingCommand, ChatShortcutHandler>>;

/** Window-level commands the main chat still runs while focus is in its side chat pane. */
const SIDE_CHAT_PANE_COMMANDS: ReadonlySet<KeybindingCommand> = new Set([
  "rightPanel.toggle",
  "rightPanel.close",
  "rightPanel.toggleMaximized",
]);
/** A side chat's own commands, run from anywhere in its pane: its find and its queue. */
const SIDE_CHAT_OWN_COMMANDS: ReadonlySet<KeybindingCommand> = new Set([
  "chat.find",
  "thread.steerQueuedMessage",
  "thread.editQueuedMessage",
]);
// The narrow right panel renders as a sheet-popup, so it must not block closing itself.
const OPEN_LAYER = `:is(${TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR}):not([data-slot="sheet-popup"])`;

// The mobile sidebar is a layer of the app, not a popup a chat opened.
const PORTALLED_POPUP = `${OPEN_LAYER}:not([data-slot="sidebar"])`;

// Popups portal out of the side chat pane, so DOM ancestry cannot name their chat;
// the embedded pane that last took focus or a pointer press owns them instead.
let popupOwner: Element | null = null;
const embeddedPanes = new Set<Element>();

function isInsidePortalledPopup(target: Element): boolean {
  return isInsideComposerFloatingLayer(target) || target.closest(PORTALLED_POPUP) !== null;
}

function trackPopupOwner(eventTarget: EventTarget | null) {
  const target = eventTargetElement(eventTarget);
  if (target === null || target.hasAttribute("data-base-ui-focus-guard")) return;
  const pane = target.closest("[data-side-chat-pane]");
  if (pane === null && isInsidePortalledPopup(target)) return;
  popupOwner = pane && embeddedPanes.has(pane) ? pane : null;
}

const onPopupOwnerEvent = (event: Event) => trackPopupOwner(event.target);

/** Whether a key event belongs to a side chat: pressed in its pane or in a popup it opened. */
export function isSideChatShortcutTarget(target: EventTarget | null): boolean {
  return sideChatOwnerFor(target) !== null;
}

/**
 * Whether a side chat's key was pressed in its pane or a composer popup. Its other popups,
 * such as a message menu, keep their keys: neither chat acts on them.
 */
export function isSideChatCommandTarget(eventTarget: EventTarget | null): boolean {
  const target = eventTargetElement(eventTarget);
  return (
    target !== null &&
    (target.closest("[data-side-chat-pane]") !== null || isInsideComposerFloatingLayer(target))
  );
}

function sideChatOwnerFor(eventTarget: EventTarget | null): Element | null {
  const target = eventTargetElement(eventTarget);
  if (target === null) return null;
  const pane = target.closest("[data-side-chat-pane]");
  if (pane) return pane;
  return isInsidePortalledPopup(target) &&
    popupOwner?.isConnected &&
    popupOwner.closest("[inert]") === null
    ? popupOwner
    : null;
}

interface ChatShortcutsInput {
  readonly enabled: boolean;
  /**
   * A side chat inside another chat handles its pane's find and queue, composer chords, and
   * the popups it portals out via a capture listener on `window`, while keeping Escape find
   * dismissal on its pane and leaving non-composer window shortcuts to the outer chat.
   */
  readonly embedded?: boolean;
  readonly composerElement?: HTMLElement | null;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly scriptKeybindings: ResolvedKeybindingsConfig;
  readonly getShortcutContext: (target: EventTarget | null) => ShortcutMatchContext & {
    readonly modelPickerOpen: boolean;
  };
  readonly threadFindActive: boolean;
  /** Takes type-to-focus keys and the composer and branch toolbar chords. */
  readonly composerRef: ComposerHandleRef;
  readonly branchToolbarRef: { readonly current: BranchToolbarHandle | null };
  readonly closeThreadFind: () => void;
  readonly commands: ChatShortcutCommands;
  /** Handles commands not in `commands`, such as project scripts. */
  readonly fallback: (command: KeybindingCommand) => ChatShortcutHandler | undefined;
}

/**
 * The chat's window keyboard shortcuts, plus Escape closing thread find.
 * Listeners attach once; the effect events read the latest input, so handlers
 * act on the current render without re-registering on every change.
 */
export function useChatShortcuts(input: ChatShortcutsInput) {
  const embedded = input.embedded === true;
  const composerElement = embedded ? (input.composerElement ?? null) : null;
  // The detached right panel window takes its own keys; the chat's shortcuts apply there too.
  const panelWindow = useDetachedRightPanelStore(
    (state) => state.windowRoot?.ownerDocument.defaultView ?? null,
  );
  const handleShortcut = useEffectEvent((event: KeyboardEvent, inPanelWindow = false) => {
    if (eventTargetElement(event.target)?.closest("[data-keybinding-capture]")) {
      return;
    }
    const { keybindings } = input;
    if (preventRepeatedTerminalCloseShortcut(event, keybindings)) {
      event.stopPropagation();
      return;
    }
    if (input.threadFindActive && event.key === "Escape") return;
    if (isTerminalCloseConfirmPending() && preventTerminalCloseShortcut(event, keybindings)) {
      event.stopPropagation();
      return;
    }
    if (!input.enabled || isCommandPaletteOpen()) return;
    const inSideChatPane = sideChatOwnerFor(event.target) !== null;
    const terminalFocusOwner = getTerminalFocusOwner();
    if (event.defaultPrevented && terminalFocusOwner === null) return;
    const shortcutContext = input.getShortcutContext(event.target);

    if (
      !inSideChatPane &&
      !inPanelWindow &&
      !shortcutContext.terminalFocus &&
      !shortcutContext.modelPickerOpen &&
      shouldTypeToFocusComposer(event) &&
      input.composerRef.current?.insertTextAtEnd(event.key) === true
    ) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    const command = resolveChatShortcutCommand(event, keybindings, input.scriptKeybindings, {
      context: shortcutContext,
    });
    if (!command || (inSideChatPane && !SIDE_CHAT_PANE_COMMANDS.has(command))) return;
    if (isRightPanelShortcutBlockedByContextMenu(command)) return;
    const isBlockedByOpenLayer =
      command === "rightPanel.close" ||
      command === "rightPanel.toggle" ||
      command === "rightPanel.toggleMaximized" ||
      command === "terminal.toggle";
    const layerDocument = focusedDocument();
    if (isBlockedByOpenLayer && layerDocument.querySelector(OPEN_LAYER) !== null) return;
    // Escape dismisses any open layer, the narrow right panel sheet included, before it stops.
    if (
      command === "thread.stop" &&
      event.key === "Escape" &&
      layerDocument.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) !== null
    )
      return;
    const run =
      input.commands[command] ??
      composerShortcutCommands(input.composerRef, input.branchToolbarRef)[command] ??
      input.fallback(command);
    if (!run) return;
    if (!inSideChatPane) popupOwner = null;
    const handled = run({ event, terminalFocusOwner });
    if (
      handled === false &&
      (terminalFocusOwner === null ||
        (command !== "terminal.previous" && command !== "terminal.next"))
    )
      return;
    event.preventDefault();
    event.stopPropagation();
  });
  const dismissFind = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.key !== "Escape" ||
      !input.threadFindActive ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      isCommandPaletteOpen() ||
      (sideChatOwnerFor(event.target) !== null) !== embedded
    )
      return;
    const context = input.getShortcutContext(event.target);
    if (context.terminalFocus || context.previewFocus || context.modelPickerOpen) return;
    // The narrow right panel sheet closes on Escape and ignores defaultPrevented.
    event.preventDefault();
    event.stopPropagation();
    input.closeThreadFind();
  });
  const handleSideChatShortcut = useEffectEvent((event: KeyboardEvent, pane: HTMLElement) => {
    if (event.defaultPrevented || isCommandPaletteOpen()) return;
    if (sideChatOwnerFor(event.target) !== pane || !isSideChatCommandTarget(event.target)) return;
    const command = resolveChatShortcutCommand(event, input.keybindings, input.scriptKeybindings, {
      context: input.getShortcutContext(event.target),
    });
    let run: ChatShortcutHandler | undefined;
    if (command && SIDE_CHAT_OWN_COMMANDS.has(command)) run = input.commands[command];
    else if (
      command &&
      (isInsideComposerFloatingLayer(event.target) ||
        (event.target instanceof Node && composerElement?.contains(event.target)))
    ) {
      run = composerShortcutCommands(input.composerRef, input.branchToolbarRef)[command];
    }
    if (!run || run({ event, terminalFocusOwner: null }) === false) return;
    event.preventDefault();
    event.stopPropagation();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attaches window capture shortcut/popup-owner listeners and pane/window bubble find-dismissal listeners
  useEffect(() => {
    const pane = embedded
      ? (composerElement?.closest<HTMLElement>("[data-side-chat-pane]") ?? null)
      : null;
    const target: Pick<HTMLElement, "addEventListener" | "removeEventListener"> | null = embedded
      ? pane
      : window;
    if (!target) return;
    // A side chat in the detached panel window gets its keys and popups in that window.
    const paneWindow = pane?.ownerDocument.defaultView ?? window;
    if (pane) {
      if (embeddedPanes.size === 0) {
        paneWindow.addEventListener("focusin", onPopupOwnerEvent, true);
        paneWindow.addEventListener("pointerdown", onPopupOwnerEvent, true);
      }
      embeddedPanes.add(pane);
      trackPopupOwner(pane.ownerDocument.activeElement);
    }
    const onKeyDownCapture = (event: KeyboardEvent) =>
      pane ? handleSideChatShortcut(event, pane) : handleShortcut(event);
    const onPanelKeyDownCapture = (event: KeyboardEvent) => handleShortcut(event, true);
    const onKeyDown = (event: KeyboardEvent) => dismissFind(event);
    paneWindow.addEventListener("keydown", onKeyDownCapture, true);
    if (!pane) panelWindow?.addEventListener("keydown", onPanelKeyDownCapture, true);
    target.addEventListener("keydown", onKeyDown);
    return () => {
      paneWindow.removeEventListener("keydown", onKeyDownCapture, true);
      panelWindow?.removeEventListener("keydown", onPanelKeyDownCapture, true);
      target.removeEventListener("keydown", onKeyDown);
      if (pane) {
        embeddedPanes.delete(pane);
        if (popupOwner === pane) popupOwner = null;
        if (embeddedPanes.size === 0) {
          paneWindow.removeEventListener("focusin", onPopupOwnerEvent, true);
          paneWindow.removeEventListener("pointerdown", onPopupOwnerEvent, true);
        }
      }
    };
  }, [composerElement, embedded, panelWindow]);
}
