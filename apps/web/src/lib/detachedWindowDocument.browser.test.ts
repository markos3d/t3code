import { describe, expect, it, vi } from "vite-plus/test";

import { mirrorDocument } from "./detachedWindowDocument";

const probeSheet = new CSSStyleSheet();
probeSheet.replaceSync("span { color: rgb(7, 8, 9); }");
customElements.define(
  "detached-probe-host",
  class extends HTMLElement {
    constructor() {
      super();
      const shadowRoot = this.attachShadow({ mode: "open" });
      shadowRoot.adoptedStyleSheets = [probeSheet];
      shadowRoot.append(document.createElement("span"));
    }
  },
);

describe("mirrorDocument", () => {
  it("renders this page's nodes, styles and theme into another window's document", async () => {
    const frame = document.createElement("iframe");
    const style = document.createElement("style");
    style.textContent = ".detached-probe { color: rgb(1, 2, 3); }";
    document.head.append(style);
    document.documentElement.classList.add("detached-probe-theme");
    document.body.append(frame);
    const target = frame.contentDocument;
    const targetWindow = frame.contentWindow;
    if (!target || !targetWindow) throw new Error("iframe has no document");
    const stop = mirrorDocument(document, target);
    try {
      const probe = target.createElement("div");
      probe.className = "detached-probe";
      target.body.append(probe);

      // App code checks nodes against this window's constructors.
      expect(probe instanceof HTMLElement).toBe(true);
      expect(targetWindow.getComputedStyle(probe).color).toBe("rgb(1, 2, 3)");
      expect(target.documentElement.classList.contains("detached-probe-theme")).toBe(true);

      // Libraries create shadow hosts with the global document; the move drops adopted sheets.
      const host = document.createElement("detached-probe-host");
      target.body.append(host);
      const shadowProbe = host.shadowRoot?.querySelector("span");
      if (!shadowProbe) throw new Error("probe host has no shadow content");
      await vi.waitFor(() => {
        expect(targetWindow.getComputedStyle(shadowProbe).color).toBe("rgb(7, 8, 9)");
      });

      style.textContent = ".detached-probe { color: rgb(4, 5, 6); }";
      document.documentElement.classList.remove("detached-probe-theme");
      await vi.waitFor(() => {
        expect(targetWindow.getComputedStyle(probe).color).toBe("rgb(4, 5, 6)");
        expect(target.documentElement.classList.contains("detached-probe-theme")).toBe(false);
      });
    } finally {
      stop();
      frame.remove();
      style.remove();
      document.documentElement.classList.remove("detached-probe-theme");
    }
  });
});
