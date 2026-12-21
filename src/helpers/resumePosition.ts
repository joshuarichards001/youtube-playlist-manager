// Resume positions live in two places:
// - localStorage: written every few seconds, read synchronously, per device.
// - /api/progress (D1): written less often, so positions follow you between
//   devices. When the two disagree, the entry with the newer savedAt wins.
//
// A finished video is stored as position 0 (not deleted) so that finishing a
// video on one device also resets it everywhere else.
//
// syncResumePositions pulls everything changed in the cloud since the last
// sync, so list thumbnails (progress bar, watched badge) reflect other devices
// without opening each video.

import { useSyncExternalStore } from "react";
import { isWatched, markWatched, markWatchedMany, WATCHED_FRACTION } from "./watched";

const STORAGE_KEY = "yt-resume";
const CURSOR_KEY = "yt-resume-cursor";
const MAX_ENTRIES = 500;
const MIN_SAVE_SECONDS = 5;
const COMPLETION_THRESHOLD_SECONDS = 10;
const REMOTE_TIMEOUT_MS = 1500;

export type ResumeEntry = {
  position: number;
  duration: number;
  savedAt: number;
};

type ResumeStore = Record<string, ResumeEntry>;

// In-memory copy so thumbnails can read progress on every render without
// re-parsing localStorage; listeners re-render them when an entry changes.
let cache: ResumeStore | null = null;
const listeners = new Set<() => void>();

function readStore(): ResumeStore {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    cache = parsed && typeof parsed === "object" ? (parsed as ResumeStore) : {};
  } catch {
    cache = {};
  }
  return cache;
}

function writeStore(store: ResumeStore) {
  cache = store;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // quota exceeded or storage unavailable — keep the in-memory copy
  }
  listeners.forEach((l) => l());
}

function writeEntry(videoId: string, entry: ResumeEntry) {
  const store = { ...readStore(), [videoId]: entry };
  prune(store);
  writeStore(store);
}

// Drops the oldest entries beyond MAX_ENTRIES, in place.
function prune(store: ResumeStore) {
  const keys = Object.keys(store);
  if (keys.length > MAX_ENTRIES) {
    const sorted = keys
      .map((k) => [k, store[k].savedAt] as const)
      .sort((a, b) => a[1] - b[1]);
    for (const [k] of sorted.slice(0, keys.length - MAX_ENTRIES)) {
      delete store[k];
    }
  }
}

function toStartSeconds(entry: ResumeEntry | null | undefined): number {
  if (!entry || entry.position < MIN_SAVE_SECONDS) return 0;
  return Math.floor(entry.position);
}

// Saves locally and returns the entry written, or null if nothing was saved
// (too early in the video to be worth remembering).
export function saveResumePosition(
  videoId: string,
  position: number,
  duration: number
): ResumeEntry | null {
  if (!videoId) return null;
  if (!Number.isFinite(position) || !Number.isFinite(duration)) return null;

  if (duration > 0 && position >= duration * WATCHED_FRACTION) {
    markWatched(videoId);
  }

  const finished =
    duration > 0 && position >= duration - COMPLETION_THRESHOLD_SECONDS;

  if (finished) {
    const existing = readStore()[videoId];
    // Already marked finished; nothing new to record.
    if (existing && existing.position === 0) return null;
    const entry = { position: 0, duration, savedAt: Date.now() };
    writeEntry(videoId, entry);
    return entry;
  }

  if (position < MIN_SAVE_SECONDS) return null;

  const entry = { position, duration, savedAt: Date.now() };
  writeEntry(videoId, entry);
  return entry;
}

async function fetchRemoteEntry(
  accessToken: string,
  videoId: string
): Promise<ResumeEntry | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REMOTE_TIMEOUT_MS);
  try {
    const res = await fetch(`/api/progress?id=${encodeURIComponent(videoId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as ResumeEntry | null;
    if (!data || !Number.isFinite(data.position) || !Number.isFinite(data.savedAt)) {
      return null;
    }
    return data;
  } catch {
    // offline, timed out, or /api not available (npm run dev:vite)
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

// Returns the start time for a video, preferring the cloud copy when it is
// newer than the local one. Falls back to the local copy if the request fails
// or takes longer than REMOTE_TIMEOUT_MS.
export async function resolveResumePosition(
  accessToken: string | null,
  videoId: string
): Promise<number> {
  const local = readStore()[videoId];
  if (!accessToken || !videoId) return toStartSeconds(local);

  const remote = await fetchRemoteEntry(accessToken, videoId);
  if (remote && (!local || remote.savedAt > local.savedAt)) {
    writeEntry(videoId, remote);
    return toStartSeconds(remote);
  }
  return toStartSeconds(local);
}

// Fire-and-forget upload. keepalive lets it finish even if the tab is closing.
export function pushResumeEntry(
  accessToken: string | null,
  videoId: string,
  entry: ResumeEntry
) {
  if (!accessToken || !videoId) return;
  fetch("/api/progress", {
    method: "PUT",
    keepalive: true,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ videoId, ...entry }),
  }).catch(() => {
    // offline — the local copy still has it and the next push will catch up
  });
}

// A synced entry counts as watched if it is past WATCHED_FRACTION, or is a
// finished tombstone (position 0 — only ever written on completion).
function entryIsWatched(entry: ResumeEntry): boolean {
  if (!(entry.duration > 0)) return false;
  return entry.position === 0 || entry.position >= entry.duration * WATCHED_FRACTION;
}

function isValidEntry(e: unknown): e is ResumeEntry & { videoId: string } {
  if (!e || typeof e !== "object") return false;
  const r = e as Record<string, unknown>;
  return (
    typeof r.videoId === "string" &&
    Number.isFinite(r.position) &&
    Number.isFinite(r.duration) &&
    Number.isFinite(r.savedAt)
  );
}

let syncInFlight: Promise<boolean> | null = null;

// Pulls every cloud position written since the last sync and merges it into
// the local store (newer savedAt wins), so thumbnails show progress and the
// watched badge for videos watched on other devices. The cursor is the
// server's updated_at clock, kept in localStorage. Resolves to whether any
// local position changed.
export function syncResumePositions(accessToken: string | null): Promise<boolean> {
  if (!accessToken) return Promise.resolve(false);
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    let since = 0;
    try {
      since = Number(localStorage.getItem(CURSOR_KEY)) || 0;
    } catch {
      // storage unavailable — do a full sync
    }

    let data: { entries?: unknown; cursor?: unknown };
    try {
      const res = await fetch(`/api/progress?since=${since}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) return false;
      data = await res.json();
    } catch {
      return false; // offline or /api unavailable (npm run dev:vite)
    }
    if (!Array.isArray(data.entries)) return false;

    const local = readStore();
    const next: ResumeStore = { ...local };
    const watchedIds: string[] = [];
    let changed = false;

    for (const e of data.entries) {
      if (!isValidEntry(e)) continue;
      const { videoId, position, duration, savedAt } = e;
      const entry = { position, duration, savedAt };
      if (entryIsWatched(entry)) watchedIds.push(videoId);
      const existing = local[videoId];
      if (!existing || savedAt > existing.savedAt) {
        next[videoId] = entry;
        changed = true;
      }
    }

    if (changed) {
      prune(next);
      writeStore(next);
    }
    markWatchedMany(watchedIds);

    if (Number.isFinite(data.cursor)) {
      try {
        localStorage.setItem(CURSOR_KEY, String(data.cursor));
      } catch {
        // next sync will just re-fetch from the old cursor
      }
    }
    return changed;
  })().finally(() => {
    syncInFlight = null;
  });

  return syncInFlight;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Fraction (0–1) of a partially watched video, or null if there is no saved
// position (never started, or finished and reset to 0).
function getResumeProgress(videoId: string): number | null {
  const entry = readStore()[videoId];
  if (!entry || entry.position <= 0 || !(entry.duration > 0)) return null;
  return Math.min(1, entry.position / entry.duration);
}

export function useResumeProgress(videoId: string): number | null {
  return useSyncExternalStore(subscribe, () => getResumeProgress(videoId));
}

// Fraction (0–1) watched, matching the thumbnail's progress bar: finished
// videos count as 1, never-started ones as 0.
export function getWatchedFraction(videoId: string): number {
  return getResumeProgress(videoId) ?? (isWatched(videoId) ? 1 : 0);
}
