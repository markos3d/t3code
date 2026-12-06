import * as NodeEvents from "node:events";

import { assert, describe, it } from "@effect/vitest";
import type * as Electron from "electron";
import { vi } from "vite-plus/test";

import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import { attachDetachedPanelWindow, resolveDetachedPanelBounds } from "./DetachedPanelWindow.ts";

function makeFakePanel() {
  const contents = Object.assign(new NodeEvents.EventEmitter(), {
    setWindowOpenHandler: vi.fn<(handler: (details: { url: string }) => unknown) => void>(),
  });
  const panel = Object.assign(new NodeEvents.EventEmitter(), {
    webContents: contents,
  });
  const owner = Object.assign(new NodeEvents.EventEmitter(), { isDestroyed: vi.fn(() => false) });
  return { panel, contents, owner };
}

describe("DetachedPanelWindow", () => {
  it("restores saved bounds only on a display that still holds the whole window", () => {
    const saved = { x: 1960, y: 80, width: 560, height: 780 };
    const laptop = { x: 0, y: 0, width: 1920, height: 1080 };
    const monitor = { x: 1920, y: 0, width: 2560, height: 1440 };

    assert.deepEqual(resolveDetachedPanelBounds(saved, [laptop, monitor]), saved);
    // The monitor is unplugged: the window opens centered on what is left.
    assert.deepEqual(resolveDetachedPanelBounds(saved, [laptop]), {
      ...DesktopAppSettings.DEFAULT_DETACHED_PANEL_SIZE,
      center: true,
    });
  });

  it("reopens on the display the panel was last on after the display layout changes", () => {
    const saved = { x: 1960, y: 80, width: 560, height: 780, display: { id: 2, x: 1920, y: 0 } };
    const placed = { x: 1960, y: 80, width: 560, height: 780 };
    const laptop = { id: 1, x: 0, y: 0, width: 1920, height: 1080 };
    const monitor = { id: 2, x: 1920, y: 0, width: 1920, height: 1080 };

    assert.deepEqual(resolveDetachedPanelBounds(saved, [laptop, monitor]), placed);
    // The two displays swap places: the panel follows its display, at the same place on it.
    assert.deepEqual(
      resolveDetachedPanelBounds(saved, [
        { ...laptop, x: 1920 },
        { ...monitor, x: 0 },
      ]),
      { ...placed, x: 40 },
    );
    // Its display moves below the other one.
    assert.deepEqual(resolveDetachedPanelBounds(saved, [laptop, { ...monitor, x: 0, y: 1080 }]), {
      ...placed,
      x: 40,
      y: 1160,
    });
    // Its display is unplugged and no other display holds the saved bounds.
    assert.deepEqual(resolveDetachedPanelBounds(saved, [laptop]), {
      ...DesktopAppSettings.DEFAULT_DETACHED_PANEL_SIZE,
      center: true,
    });
  });

  it("keeps links and navigations from the panel window out of the app", () => {
    const { panel, contents, owner } = makeFakePanel();
    const opened: string[] = [];
    attachDetachedPanelWindow(panel as unknown as Electron.BrowserWindow, {
      owner: owner as unknown as Electron.BrowserWindow,
      isWebUrl: (url) => url.startsWith("https:"),
      openExternalUrl: (url) => opened.push(url),
      persistBounds: () => {},
      readDisplays: () => [],
      debounce: () => () => {},
    });

    const openHandler = contents.setWindowOpenHandler.mock.lastCall?.[0];
    assert.isDefined(openHandler);
    assert.deepEqual(openHandler?.({ url: "https://example.com" }), { action: "deny" });
    assert.deepEqual(openHandler?.({ url: "vscode://file/etc/hosts" }), { action: "deny" });

    const navigate = (url: string) => {
      const event = { preventDefault: vi.fn() };
      contents.emit("will-navigate", event, url);
      return event.preventDefault.mock.calls.length > 0;
    };
    assert.isTrue(navigate("https://example.org"));
    assert.isTrue(navigate("t3code://app/settings"));
    // The main renderer reclaims the window by name after a reload.
    assert.isFalse(navigate("about:blank"));

    assert.deepEqual(opened, ["https://example.com", "https://example.org"]);
  });
});
