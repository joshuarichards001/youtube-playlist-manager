import { create } from "zustand";
import { devtools } from "zustand/middleware";
import { defaultSort, sortVideos } from "./functions";

interface State {
  playlists: Playlist[];
  setPlaylists: (playlists: Playlist[]) => void;

  subscriptions: Subscription[];
  setSubscriptions: (subscriptions: Subscription[]) => void;

  currentView: CurrentView;
  setCurrentView: (view: CurrentView) => void;

  videos: Video[];
  setVideos: (videos: Video[]) => void;

  accessToken: string | null;
  setAccessToken: (accessToken: string | null) => void;

  authLoading: boolean;
  setAuthLoading: (authLoading: boolean) => void;

  nextPageToken: string | null;
  setNextPageToken: (nextPageToken: string | null) => void;

  sort: Sort;
  setSort: (sort: Sort) => void;

  user: User;
  setUser: (user: User) => void;

  viewingVideo: Video | null;
  setViewingVideo: (viewingVideo: Video | null) => void;

  videoViewerPip: boolean;
  setVideoViewerPip: (videoViewerPip: boolean) => void;

  // True when a channel was opened from the Subscriptions page with no video
  // playing: HomePage keeps the subscriptions list on the left and shows the
  // channel in the right-hand pane. Cleared by any other navigation and by
  // opening a video.
  channelSplit: boolean;
  setChannelSplit: (channelSplit: boolean) => void;

  gridView: boolean;
  setGridView: (gridView: boolean) => void;

  sidebarOpen: boolean;
  setSidebarOpen: (sidebarOpen: boolean) => void;

  // Desktop (md+) only: hides the sidebar entirely. Persisted per device.
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (sidebarCollapsed: boolean) => void;

  // Recent Feed, loaded from /api/feed (see helpers/feed.ts).
  feed: StaticFeedData | null;
  setFeed: (feed: StaticFeedData) => void;
  feedError: string | null;
  setFeedError: (feedError: string | null) => void;
  // Non-null while a feed refresh is running.
  feedRefresh: FeedRefreshProgress | null;
  setFeedRefresh: (feedRefresh: FeedRefreshProgress | null) => void;

  // Short message shown as a toast (HomePage), cleared after a few seconds.
  notice: string | null;
  showNotice: (notice: string) => void;
}

export type FeedRefreshProgress = { done: number; total: number; failed: number };

const SIDEBAR_COLLAPSED_KEY = "yt-sidebar-collapsed";

const readSidebarCollapsed = () => {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
};

// Last-used sort per playlist id, persisted per device.
const PLAYLIST_SORT_KEY = "yt-playlist-sort";
const DEFAULT_SORT = defaultSort("dateAdded");

// Entries saved before sort directions existed are a bare SortValues string.
const readPlaylistSorts = (): Record<string, Sort | SortValues> => {
  try {
    return JSON.parse(localStorage.getItem(PLAYLIST_SORT_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
};

const readPlaylistSort = (playlistId: string): Sort => {
  const saved = readPlaylistSorts()[playlistId];
  if (!saved) return DEFAULT_SORT;
  return typeof saved === "string" ? defaultSort(saved) : saved;
};

const savePlaylistSort = (playlistId: string, sort: Sort) => {
  try {
    const sorts = readPlaylistSorts();
    sorts[playlistId] = sort;
    localStorage.setItem(PLAYLIST_SORT_KEY, JSON.stringify(sorts));
  } catch {
    // storage unavailable; keep in-memory state only
  }
};

let noticeTimer: ReturnType<typeof setTimeout> | undefined;

const useStore = create<State>(
  // @ts-expect-error-next-line
  devtools((set, get) => ({
    playlists: [],
    setPlaylists: (playlists) => set({ playlists }),

    subscriptions: [],
    setSubscriptions: (subscriptions) => set({ subscriptions }),

    currentView: { type: 'feed' },
    setCurrentView: (currentView) =>
      set({
        currentView,
        channelSplit: false,
        videos: [],
        nextPageToken: null,
        ...(currentView.type === "playlist" && {
          sort: readPlaylistSort(currentView.playlist.id),
        }),
      }),

    videos: [],
    setVideos: (videos) => set({ videos }),

    accessToken: null,
    setAccessToken: (accessToken) => set({ accessToken }),

    authLoading: true,
    setAuthLoading: (authLoading) => set({ authLoading }),

    nextPageToken: null,
    setNextPageToken: (nextPageToken) => set({ nextPageToken }),

    sort: DEFAULT_SORT,
    setSort: (sort) => {
      const { currentView, videos } = get();
      if (currentView.type === "playlist") savePlaylistSort(currentView.playlist.id, sort);
      set({ sort, videos: sortVideos(videos, sort) });
    },

    user: null,
    setUser: (user) => set({ user }),

    viewingVideo: null,
    setViewingVideo: (viewingVideo) =>
      set({ viewingVideo, ...(viewingVideo && { channelSplit: false }) }),

    videoViewerPip: false,
    setVideoViewerPip: (videoViewerPip) => set({ videoViewerPip }),

    channelSplit: false,
    setChannelSplit: (channelSplit) => set({ channelSplit }),

    gridView: true,
    setGridView: (gridView) => set({ gridView }),

    sidebarOpen: false,
    setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),

    sidebarCollapsed: readSidebarCollapsed(),
    setSidebarCollapsed: (sidebarCollapsed) => {
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, sidebarCollapsed ? "1" : "0");
      } catch {
        // storage unavailable; keep in-memory state only
      }
      set({ sidebarCollapsed });
    },

    feed: null,
    setFeed: (feed) => set({ feed, feedError: null }),
    feedError: null,
    setFeedError: (feedError) => set({ feedError }),
    feedRefresh: null,
    setFeedRefresh: (feedRefresh) => set({ feedRefresh }),

    notice: null,
    showNotice: (notice) => {
      clearTimeout(noticeTimer);
      set({ notice });
      noticeTimer = setTimeout(() => set({ notice: null }), 4000);
    },
  }))
);

export default useStore;
