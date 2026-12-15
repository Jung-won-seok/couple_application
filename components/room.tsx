"use client";
import { createContext, useContext } from "react";
import type { Space, Plan, Media, Kind, Category, Place } from "../lib/model";
export type Tab = "home" | "calendar" | "date" | "album" | "us";
export type Panel =
  | {
      type: "edit";
      plan?: Plan;
      day?: string;
      kind?: Kind;
      bucket?: boolean;
      category?: Category;
      presetPlaces?: Place[];
      presetTime?: string;
    }
  | { type: "detail"; id: string }
  | {
      type: "upload";
      plan?: Plan;
      place?: Place;
      onSaved?: (planId: string | null) => void;
    }
  | { type: "media"; media: Media; ids?: string[]; returnPlanId?: string }
  | { type: "settings" };
export type Room = {
  space: Space;
  uid: string;
  today: string;
  refresh: () => Promise<void>;
  open: (p: Panel | null) => void;
  go: (t: Tab, options?: { day?: string; albumPlanId?: string | null }) => void;
  notify: (text: string) => void;
};
export const RoomContext = createContext<Room | null>(null);
export function useRoom() {
  const room = useContext(RoomContext);
  if (!room) throw new Error("커플 공간을 열 수 없어요.");
  return room;
}
