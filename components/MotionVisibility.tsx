"use client";
import { useEffect } from "react";

export function MotionVisibility() {
  useEffect(() => {
    const update = () => document.documentElement.toggleAttribute("data-paused", document.hidden);
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return null;
}
