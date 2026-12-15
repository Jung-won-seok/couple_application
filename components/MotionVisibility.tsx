"use client";
import { useEffect } from "react";

export function MotionVisibility() {
  useEffect(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    const update = () => root.toggleAttribute("data-paused", document.hidden);
    update();
    document.addEventListener("visibilitychange", update);

    // Safari can pan an open keyboard without a layout resize. Share the
    // visible area between sheets, and leave page pinch zoom to the browser.
    function resetInsets() {
      if (!root.hasAttribute("data-keyboard")) return;
      root.removeAttribute("data-keyboard");
      root.style.removeProperty("--keyboard-height");
      root.style.removeProperty("--keyboard-top");
      root.style.removeProperty("--keyboard-bottom");
    }
    function fit(event?: Event) {
      if (!viewport) return;
      const inset = window.innerHeight - viewport.height;
      if (viewport.scale !== 1 || inset <= 96) {
        resetInsets();
        return;
      }
      const top = Math.max(0, viewport.offsetTop);
      const bottom = Math.max(0, inset - top);
      root.style.setProperty("--keyboard-height", viewport.height + "px");
      root.style.setProperty("--keyboard-top", top + "px");
      root.style.setProperty("--keyboard-bottom", bottom + "px");
      root.toggleAttribute("data-keyboard", true);
      // Reveal the editing field when opening the keyboard. Don't interrupt
      // intentional scrolling to other fields or to the Save button.
      if (event?.type === "scroll") return;
      const field = document.activeElement;
      if (!field?.matches("input, textarea, select")) return;
      const sheet = field.closest(".dialog");
      if (!sheet) return;
      const box = sheet.getBoundingClientRect();
      const rect = field.getBoundingClientRect();
      if (rect.bottom > box.bottom - 8 || rect.top < box.top + 8) {
        const padding = Math.max(8, (box.height - rect.height) / 2);
        sheet.scrollTop += rect.top - box.top - padding;
      }
    }
    fit();
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    document.addEventListener("focusin", fit);
    return () => {
      document.removeEventListener("visibilitychange", update);
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      document.removeEventListener("focusin", fit);
      resetInsets();
    };
  }, []);
  return null;
}
