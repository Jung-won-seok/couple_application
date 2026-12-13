"use client";
import { createContext, useContext } from "react";
import type { Space, Plan, Media, Kind } from "../lib/model";
export type Tab = "home" | "calendar" | "date" | "album" | "us";
export type Panel =
  | { type: "edit"; plan?: Plan; day?: string; kind?: Kind; bucket?: boolean }
  | { type: "detail"; id: string }
  | { type: "upload"; plan?: Plan }
  | { type: "media"; media: Media }
  | { type: "settings" }
  | { type: "invite" };
export type Room = {
  space: Space;
  uid: string;
  today: string;
  refresh: () => Promise<void>;
  open: (p: Panel | null) => void;
  go: (t: Tab) => void;
  notify: (text: string) => void;
};
export const RoomContext = createContext<Room | null>(null);
export function useRoom() {
  const room = useContext(RoomContext);
  if (!room) throw new Error("커플 공간을 열 수 없어요.");
  return room;
}
