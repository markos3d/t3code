// @effect-diagnostics globalTimers:off -- Synchronous Electron event handlers drive this; held history must expire outside any Effect runtime.

import type * as Electron from "electron";

const HELD_HISTORY_LIFETIME_MS = 10_000;

interface HeldHistory {
  readonly url: string;
  readonly session: Electron.Session;
  readonly entries: Electron.NavigationEntry[];
  readonly index: number;
}

/**
 * A `<webview>` guest cannot move between windows: moving a browser tab to or from the detached
 * right panel window destroys its page and makes a new one. This carries the tab's history,
 * with the scroll position and form input Chromium keeps in it, over to the tab's new guest.
 */
export function makeGuestNavigationHandoff() {
  const guestByTabId = new Map<string, Electron.WebContents>();
  const heldByTabId = new Map<string, HeldHistory>();
  // Guests attached without a URL; they load once their tab is known.
  const urlByBlankGuest = new Map<Electron.WebContents, string>();
  let expiry: NodeJS.Timeout | undefined;

  const load = (guest: Electron.WebContents, url: string) =>
    void guest.loadURL(url).catch(() => undefined);

  const holdGuest = (tabId: string, guest: Electron.WebContents) => {
    const entries = guest.navigationHistory.getAllEntries();
    const index = guest.navigationHistory.getActiveIndex();
    const url = entries[index]?.url;
    if (url === undefined) return;
    heldByTabId.set(tabId, { url, session: guest.session, entries, index });
    clearTimeout(expiry);
    expiry = setTimeout(() => {
      heldByTabId.clear();
      // A guest whose tab never registered must not stay blank.
      for (const [blankGuest, blankUrl] of urlByBlankGuest) {
        if (!blankGuest.isDestroyed()) load(blankGuest, blankUrl);
      }
      urlByBlankGuest.clear();
    }, HELD_HISTORY_LIFETIME_MS);
  };

  return {
    /** Remembers a tab's history, just before the renderer replaces the tab's guest. */
    hold: (tabId: string): void => {
      const guest = guestByTabId.get(tabId);
      if (guest !== undefined && !guest.isDestroyed()) holdGuest(tabId, guest);
    },
    /** Remembers the history of every tab a window embeds, just before that window closes. */
    holdHost: (host: Electron.WebContents): void => {
      for (const [tabId, guest] of guestByTabId) {
        if (guest.isDestroyed()) guestByTabId.delete(tabId);
        else if (guest.hostWebContents === host) holdGuest(tabId, guest);
      }
    },
    /**
     * Tells whether a guest about to load this URL may be a held tab's new guest. History only
     * restores into a guest that has loaded nothing, so the caller attaches it without a URL
     * and passes it to the returned function. The guest loads when its tab registers.
     */
    claim: (url: string): ((guest: Electron.WebContents) => void) | undefined => {
      for (const history of heldByTabId.values()) {
        if (history.url === url) return (guest) => void urlByBlankGuest.set(guest, url);
      }
      return undefined;
    },
    /** Records a tab's guest. Returns the URL this loaded, when a claim held the page back. */
    registered: (tabId: string, guest: Electron.WebContents): string | undefined => {
      for (const [knownTabId, knownGuest] of guestByTabId) {
        if (knownGuest.isDestroyed()) guestByTabId.delete(knownTabId);
      }
      guestByTabId.set(tabId, guest);
      const url = urlByBlankGuest.get(guest);
      if (url === undefined) return undefined;
      urlByBlankGuest.delete(guest);
      const history = heldByTabId.get(tabId);
      heldByTabId.delete(tabId);
      if (history === undefined || history.url !== url || history.session !== guest.session) {
        load(guest, url);
        return url;
      }
      void guest.navigationHistory
        .restore({ entries: history.entries, index: history.index })
        // ERR_ABORTED means a newer navigation took over; that one must win.
        .catch((error: { errno?: number }) => (error.errno === -3 ? undefined : guest.loadURL(url)))
        .catch(() => undefined);
      return url;
    },
  };
}

export type GuestNavigationHandoff = ReturnType<typeof makeGuestNavigationHandoff>;
