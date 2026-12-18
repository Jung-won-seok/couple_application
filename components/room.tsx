"use client";
import { createContext, useContext, type RefObject } from "react";
import type { Space, Plan, Media, Kind, Category, Place } from "../lib/model";
import type { Viewport } from "../lib/places";
import type { QuizSession } from "../lib/quiz";
export type Tab = "home" | "calendar" | "date" | "album" | "us";
export type Panel =
  | { type: "icons" }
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
  | { type: "detail"; id: string; occurrence?: string; saved?: boolean }
  | {
      type: "upload";
      plan?: Plan;
      place?: Place;
      onSaved?: (planId: string | null) => void;
    }
  | {
      type: "media";
      media: Media;
      ids?: string[];
      timelineOrder?: import("../lib/album").Order;
      returnPlanId?: string;
    }
  | { type: "settings"; storage?: boolean };
// Only in this signed-in session. Home jumps reference the row revision,
// so removing a house also retires the saved camera target.
export type PlaceSession = {
  showHomes: boolean;
  camera: Viewport | { homeRevision: string; zoom: number };
};
export type BrowseState = {
  calendar?: { month: string; selected: string; filter: Kind | null };
  album?: {
    filter: import("../lib/album").Filter;
    order: import("../lib/album").Order;
    limit: number;
    id?: string;
    top?: number;
    y: number;
  };
};
export type Room = {
  browsing: RefObject<BrowseState>;
  placeSession?: RefObject<PlaceSession | null>;
  quizSession?: RefObject<QuizSession | null>;
  space: Space;
  uid: string;
  today: string;
  syncError: "" | "permission" | "unavailable";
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
