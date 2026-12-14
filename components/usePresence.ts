"use client";

import { useEffect, useState } from "react";
import { db } from "../lib/db";

// supabase-js reuses a channel with an identical topic until removal finishes.
// Wait before swapping the observer and publisher on account changes.
let closing: Promise<unknown> = Promise.resolve();

export function usePresence(uid?: string, partner?: string) {
  const [online, setOnline] = useState<string | null>(null);
  useEffect(() => {
    setOnline(null);
    if (!uid || !partner || uid === partner) return;
    const client = db();
    let disposed = false;
    let disconnect: (() => void) | undefined;

    void closing.then(() => {
      if (disposed) return;
      const options = { config: { private: true, presence: { enabled: true } } };
      const own = client.channel("saitnal:" + uid, options);
      const peer = client.channel("saitnal:" + partner, options);
      let publishing = false;
      let observing = false;
      let published = false;
      let request = 0;
      let timer: number | undefined;

      function sync() {
        if (disposed) return;
        const now = Date.now();
        const present = Object.values(peer.presenceState<{ activeAt: number }>())
          .some(entries => entries.some(({ activeAt }) => Math.abs(now - activeAt) < 40000));
        setOnline(observing && published && present && !document.hidden ? partner! : null);
      }

      async function publish() {
        if (disposed || !publishing || document.hidden) return;
        const id = ++request;
        const result = await own.track({ activeAt: Date.now() }).catch(() => "error");
        if (disposed || request !== id) return;
        published = result === "ok";
        sync();
      }

      function pause() {
        window.clearInterval(timer);
        request++;
        published = false;
        if (publishing) void own.untrack().catch(() => {});
        sync();
      }
      function resume() {
        if (document.hidden || !navigator.onLine) return pause();
        window.clearInterval(timer);
        void publish();
        timer = window.setInterval(() => void publish(), 16000);
      }
      own.subscribe((status) => {
        publishing = status === "SUBSCRIBED";
        if (publishing) void publish();
        else {
          request++;
          published = false;
          sync();
        }
      });
      peer.on("presence", { event: "sync" }, sync).subscribe((status) => {
        observing = status === "SUBSCRIBED";
        sync();
      });
      document.addEventListener("visibilitychange", resume);
      window.addEventListener("pagehide", pause);
      window.addEventListener("pageshow", resume);
      window.addEventListener("offline", pause);
      window.addEventListener("online", resume);
      resume();
      disconnect = () => {
        pause();
        document.removeEventListener("visibilitychange", resume);
        window.removeEventListener("pagehide", pause);
        window.removeEventListener("pageshow", resume);
        window.removeEventListener("offline", pause);
        window.removeEventListener("online", resume);
        closing = Promise.allSettled([client.removeChannel(own), client.removeChannel(peer)]);
      };
    });
    return () => {
      disposed = true;
      disconnect?.();
    };
  }, [uid, partner]);
  return Boolean(partner && online === partner);
}
