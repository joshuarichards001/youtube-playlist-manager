import axios from "axios";
import { convertDurationToSeconds } from "../functions";


export const fetchVideoCommentsAPI = async (
  accessToken: string,
  videoId: string
): Promise<VideoComment[]> => {
  try {
    const result = await axios.get(
      "https://www.googleapis.com/youtube/v3/commentThreads",
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        params: {
          part: "snippet",
          videoId,
          maxResults: 10,
          order: "relevance",
        },
      }
    );

    return result.data.items.map(
      (item: {
        id: string;
        snippet: {
          topLevelComment: {
            snippet: {
              authorDisplayName: string;
              authorProfileImageUrl: string;
              textDisplay: string;
              likeCount: number;
              publishedAt: string;
            };
          };
        };
      }) => ({
        id: item.id,
        authorName: item.snippet.topLevelComment.snippet.authorDisplayName,
        authorProfileImage:
          item.snippet.topLevelComment.snippet.authorProfileImageUrl,
        text: item.snippet.topLevelComment.snippet.textDisplay,
        likeCount: item.snippet.topLevelComment.snippet.likeCount,
        publishedAt: item.snippet.topLevelComment.snippet.publishedAt,
      })
    );
  } catch (error) {
    console.error("Error fetching comments:", error);
    return [];
  }
};

export const fetchVideoDescriptionAPI = async (
  accessToken: string,
  videoId: string
): Promise<string> => {
  try {
    const result = await axios.get(
      "https://www.googleapis.com/youtube/v3/videos",
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        params: {
          part: "snippet",
          id: videoId,
        },
      }
    );
    return result.data.items[0]?.snippet?.description ?? "";
  } catch (error) {
    console.error("Error fetching video description:", error);
    return "";
  }
};

export const fetchVideoDetailsAPI = async (
  accessToken: string,
  videoIds: string[]
): Promise<Video[]> => {
  if (videoIds.length === 0) return [];

  const videoDetails = await axios.get(
    "https://www.googleapis.com/youtube/v3/videos",
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      params: {
        part: "contentDetails,snippet,statistics",
        id: videoIds.join(","),
      },
    }
  );

  return videoDetails.data.items.map((video: YouTubeVideo) => ({
    id: video.id,
    title: video.snippet.title,
    channel: video.snippet.channelTitle,
    channelId: video.snippet.channelId,
    thumbnail: video.snippet.thumbnails.high?.url,
    resourceId: video.id,
    durationSeconds: convertDurationToSeconds(video.contentDetails.duration ?? ""),
    releaseDate: video.snippet.publishedAt,
    dateAdded: "",
    viewCount: Number(video.statistics.viewCount),
    selected: false,
  }));
};

export const fetchVideoByIdAPI = async (
  accessToken: string,
  videoId: string
): Promise<Video | null> => {
  try {
    const [video] = await fetchVideoDetailsAPI(accessToken, [videoId]);
    return video ?? null;
  } catch (error) {
    console.error("Error fetching video by id:", error);
    return null;
  }
};

export const fetchVideosAPI = async (
  accessToken: string,
  playlist: Playlist,
  pageToken: string | null
): Promise<{ videos: Video[]; nextPageToken: string | null }> => {
  try {
    const result = await axios.get(
      "https://www.googleapis.com/youtube/v3/playlistItems",
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        params: {
          part: "snippet",
          playlistId: playlist.id,
          maxResults: 50,
          pageToken,
        },
      }
    );

    const validItems: YouTubeVideo[] = result.data.items
      .filter((video: YouTubeVideo) => video.snippet.title !== "Private video")
      .filter((video: YouTubeVideo) => video.snippet.title !== "Deleted video");

    const videoIdToItemId = new Map<string, string>();
    const videoIdToDateAdded = new Map<string, string>();
    for (const item of validItems) {
      videoIdToItemId.set(item.snippet.resourceId.videoId, item.id);
      videoIdToDateAdded.set(item.snippet.resourceId.videoId, item.snippet.publishedAt);
    }

    const videoIds = validItems.map((video) => video.snippet.resourceId.videoId);
    const hydrated = await fetchVideoDetailsAPI(accessToken, videoIds);
    const videos = hydrated.map((video) => ({
      ...video,
      id: videoIdToItemId.get(video.resourceId) ?? video.id,
      dateAdded: videoIdToDateAdded.get(video.resourceId) ?? "",
    }));

    return { videos, nextPageToken: result.data.nextPageToken ?? null };
  } catch (error) {
    console.error("Error fetching videos:", error);
    return { videos: [], nextPageToken: null };
  }
};

export const fetchChannelVideosAPI = async (
  accessToken: string,
  channelId: string,
  pageToken: string | null
): Promise<{ videos: Video[]; nextPageToken: string | null }> => {
  try {
    // Page the channel's uploads playlist (UC… → UU…) rather than the search
    // endpoint: playlistItems costs 1 quota unit vs. 100 for search, and isn't
    // subject to search's per-minute rate limit. It's newest-first already.
    const uploadsPlaylistId = channelId.replace(/^UC/, "UU");
    const result = await axios.get(
      "https://www.googleapis.com/youtube/v3/playlistItems",
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        params: {
          part: "contentDetails",
          playlistId: uploadsPlaylistId,
          maxResults: 50,
          pageToken,
        },
      }
    );

    const videoIds: string[] = result.data.items
      .map((item: { contentDetails: { videoId: string } }) => item.contentDetails.videoId);

    if (videoIds.length === 0) {
      return { videos: [], nextPageToken: null };
    }

    const hydrated = await fetchVideoDetailsAPI(accessToken, videoIds);

    // Exclude Shorts (<= 60s) from the channel videos list.
    const videos = hydrated.filter((video) => video.durationSeconds > 60);

    return { videos, nextPageToken: result.data.nextPageToken ?? null };
  } catch (error) {
    console.error("Error fetching channel videos:", error);
    return { videos: [], nextPageToken: null };
  }
};

export const searchVideosAPI = async (
  accessToken: string,
  query: string
): Promise<Video[]> => {
  try {
    const searchResult = await axios.get(
      "https://www.googleapis.com/youtube/v3/search",
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        params: {
          part: "snippet",
          q: query,
          order: "relevance",
          type: "video",
          maxResults: 25,
        },
      }
    );

    const videoIds: string[] = searchResult.data.items
      .map((item: { id: { videoId: string } }) => item.id.videoId)
      .filter(Boolean);

    if (videoIds.length === 0) {
      return [];
    }

    const hydrated = await fetchVideoDetailsAPI(accessToken, videoIds);

    // Preserve the relevance order returned by the search endpoint.
    const byId = new Map(hydrated.map((video) => [video.id, video]));
    const ordered = videoIds
      .map((id) => byId.get(id))
      .filter((video): video is Video => video !== undefined);

    // Exclude Shorts (<= 60s) and keep the ten most relevant results.
    return ordered.filter((video) => video.durationSeconds > 60).slice(0, 10);
  } catch (error) {
    console.error("Error searching videos:", error);
    return [];
  }
};

// Every video ID currently in a playlist. Pages through playlistItems asking
// only for the video IDs (1 quota unit per 50 items).
export const fetchPlaylistVideoIdsAPI = async (
  accessToken: string,
  playlistId: string
): Promise<Set<string>> => {
  const ids = new Set<string>();
  let pageToken: string | undefined;
  do {
    const result = await axios.get(
      "https://www.googleapis.com/youtube/v3/playlistItems",
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        params: {
          part: "contentDetails",
          playlistId,
          maxResults: 50,
          pageToken,
          fields: "nextPageToken,items/contentDetails/videoId",
        },
      }
    );
    for (const item of result.data.items ?? []) {
      ids.add(item.contentDetails.videoId);
    }
    pageToken = result.data.nextPageToken;
  } while (pageToken);
  return ids;
};

// Adds only the videos that aren't already in the playlist (YouTube happily
// accepts duplicates). `skipped` counts videos that were already there.
export const addVideosToPlaylistAPI = async (
  accessToken: string,
  videoIds: string[],
  playlistId: string
): Promise<{ added: number; skipped: number }> => {
  const unique = [...new Set(videoIds)];
  let added = 0;
  let skipped = 0;
  try {
    const existing = await fetchPlaylistVideoIdsAPI(accessToken, playlistId);
    const toAdd = unique.filter((id) => !existing.has(id));
    skipped = unique.length - toAdd.length;
    for (const videoId of toAdd) {
      await axios.post(
        "https://www.googleapis.com/youtube/v3/playlistItems",
        {
          snippet: {
            playlistId,
            resourceId: {
              kind: "youtube#video",
              videoId: videoId,
            },
          },
        },
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          params: {
            part: "snippet",
          },
        }
      );
      added++;
    }
  } catch (error) {
    console.error("Error adding videos to playlist:", error);
  }
  return { added, skipped };
};

export const deleteVideosFromPlaylistAPI = async (
  accessToken: string,
  videoItemIds: string[]
) => {
  try {
    for (const videoItemId of videoItemIds) {
      await axios.delete(
        "https://www.googleapis.com/youtube/v3/playlistItems",
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
          params: {
            id: videoItemId,
          },
        }
      );
    }
    return true;
  } catch (error) {
    console.error("Error deleting videos from playlist:", error);
    return false;
  }
};
