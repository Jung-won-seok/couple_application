import { db } from "./db";
import { mediaError, type MediaCommand } from "./r2Transfer";

export function mediaCommand(
  uid?: string,
  endpoint: "/api/media" | "/api/drive" = "/api/media",
): MediaCommand {
  return async (body, signal) => {
    signal?.throwIfAborted();
    const {
      data: { session },
    } = await db().auth.getSession();
    if (!session || (uid && session.user.id !== uid)) throw mediaError(401);
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + session.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal,
    }).catch(() => {
      signal?.throwIfAborted();
      throw mediaError(0);
    });
    if (!response.ok)
      throw mediaError(
        response.status,
        await response.json().catch(() => undefined),
      );
    return response.json();
  };
}

export function driveCommand(uid?: string) {
  return mediaCommand(uid, "/api/drive");
}
