import { getWatchedFraction } from "./resumePosition";

export const convertDurationToSeconds = (duration: string): number => {
  const match = duration.match(/PT(\d+H)?(\d+M)?(\d+S)?/);
  if (!match) {
    return 0;
  }

  const hours = parseInt((match[1] || "0H").slice(0, -1), 10);
  const minutes = parseInt((match[2] || "0M").slice(0, -1), 10);
  const seconds = parseInt((match[3] || "0S").slice(0, -1), 10);

  return hours * 3600 + minutes * 60 + seconds;
};

export const convertDurationToTimeString = (
  durationSeconds: number
): string => {
  const hours = Math.floor(durationSeconds / 3600);
  const minutes = Math.floor((durationSeconds % 3600) / 60);
  const seconds = durationSeconds % 60;

  return `${hours}:${String(minutes).padStart(2, "0")}:${String(
    seconds
  ).padStart(2, "0")}`;
};

export function convertReleaseDateToTimeSinceRelease(
  releaseDate: string
): string {
  const releaseDateDate = new Date(releaseDate);
  const now = new Date();
  const diff = now.getTime() - releaseDateDate.getTime();

  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const weeks = Math.floor(days / 7);
  const months = Math.floor(days / 30);
  const years = Math.floor(days / 365);

  if (hours < 24) {
    return `${hours} hours ago`;
  } else if (days < 7) {
    return `${days} days ago`;
  } else if (weeks < 4) {
    return `${weeks} weeks ago`;
  } else if (months < 12) {
    return `${months} months ago`;
  } else {
    return `${years} years ago`;
  }
}

export const formatTotalDuration = (totalSeconds: number): string => {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);

  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return `${totalSeconds}s`;
};

// Direction used when a sort is picked without choosing one explicitly.
export const defaultSort = (by: SortValues): Sort => ({
  by,
  direction: by === "title" || by === "channel" ? "asc" : "desc",
});

// The value a video is sorted on, or null if it's missing (or NaN).
const sortKey = (video: Partial<Video>, by: SortValues): string | number | null => {
  if (by === "progress") {
    return getWatchedFraction(video.resourceId ?? video.id ?? "");
  }
  const value = video[by === "duration" ? "durationSeconds" : by];
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  return value || null;
};

// Returns a new array; never mutates. Videos missing the sorted field go last
// in either direction.
export const sortVideos = <T extends Partial<Video>>(
  videos: T[],
  { by, direction }: Sort
): T[] => {
  const sign = direction === "asc" ? 1 : -1;
  return videos
    .map((video) => ({ video, key: sortKey(video, by) }))
    .sort((a, b) => {
      if (a.key === null || b.key === null) {
        return Number(a.key === null) - Number(b.key === null);
      }
      return typeof a.key === "string"
        ? sign * a.key.localeCompare(String(b.key))
        : sign * (a.key - Number(b.key));
    })
    .map(({ video }) => video);
};
