// Vercel serverless entry for Frostora's action API.
//
// POST /api/actions  { action, args, deviceId } -> action result
// (same contract as the Express dev server in server/src/index.ts,
// which shares handleAction from server/src/handler.ts).
//
// No auto-migration here: on Vercel the database is Turso, and
// migrations are applied explicitly (see SERVER-NOTES.md) — a
// serverless function must never auto-migrate shared production data.
// DATABASE_URL / DATABASE_AUTH_TOKEN / BLOB_READ_WRITE_TOKEN come
// from Vercel env vars.

import { handleAction } from "../server/src/handler.js";

/* Rate limiting (14 Dec 2026 security batch: an audit fired rapid
   requests with no throttling at all). Sliding one-minute windows
   per IP and per deviceId, plus a tighter window for the heavy
   actions that fan out to YouTube/Turso. Limits are generous —
   normal listening peaks far below them — the point is a ceiling
   on scripted hammering that would burn the free Vercel/Turso
   quotas. In-memory per serverless instance: not a hard global
   limit, but it blunts a flood from one source. */
const WINDOW_MS = 60_000;
const LIMITS = {
  ip: 600,
  device: 300,
  heavyDevice: 90,
};
const HEAVY_ACTIONS = new Set([
  "searchMusic",
  "getSimilarQueue",
  "getMoreSimilarSongs",
  "getFlowQueue",
  "getStationCategory",
  "previewPlaylistImport",
  "importPlaylist",
  "setWallpaperUrl",
]);

const hits = new Map<string, number[]>();

function overLimit(key: string, limit: number, now: number): boolean {
  const stamps = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  stamps.push(now);
  hits.set(key, stamps);
  return stamps.length > limit;
}

function rateLimited(req: any, action: string, deviceId: unknown): boolean {
  const now = Date.now();
  // Occasional sweep so the map cannot grow without bound.
  if (hits.size > 5000) {
    for (const [key, stamps] of hits) {
      if (stamps.every((t) => now - t >= WINDOW_MS)) hits.delete(key);
    }
  }
  const forwarded = req.headers?.["x-forwarded-for"];
  const ip =
    (typeof forwarded === "string" ? forwarded.split(",")[0]?.trim() : "") ||
    req.socket?.remoteAddress ||
    "unknown";
  if (overLimit(`ip:${ip}`, LIMITS.ip, now)) return true;
  if (typeof deviceId === "string" && deviceId) {
    if (overLimit(`dev:${deviceId}`, LIMITS.device, now)) return true;
    if (HEAVY_ACTIONS.has(action) && overLimit(`heavy:${deviceId}`, LIMITS.heavyDevice, now)) {
      return true;
    }
  }
  return false;
}

export default async function handler(req: any, res: any): Promise<void> {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed." });
    return;
  }
  const { action, args, deviceId } = (req.body ?? {}) as {
    action?: unknown;
    args?: unknown;
    deviceId?: unknown;
  };
  if (typeof action !== "string" || !action) {
    res.status(400).json({ error: "Missing action." });
    return;
  }
  if (rateLimited(req, action, deviceId)) {
    res.status(429).json({ error: "Too many requests. Slow down a little." });
    return;
  }
  try {
    const result = await handleAction(action, args, deviceId as string);
    res.status(200).json(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Action failed.";
    const status =
      message.startsWith("Unknown action") ||
      message.startsWith("Invalid deviceId") ||
      message.startsWith("Invalid args")
        ? 400
        : 500;
    res.status(status).json({ error: message });
  }
}
