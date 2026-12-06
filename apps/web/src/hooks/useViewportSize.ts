import { useSyncExternalStore } from "react";

/** A window's CSS viewport (this window's by default), re-read on every resize. */
export function useViewportSize(view: Window = window) {
  const subscribe = (onChange: () => void) => {
    view.addEventListener("resize", onChange);
    return () => view.removeEventListener("resize", onChange);
  };
  const width = useSyncExternalStore(subscribe, () => view.innerWidth);
  const height = useSyncExternalStore(subscribe, () => view.innerHeight);
  return { width, height };
}
