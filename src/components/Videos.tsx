import { useEffect, useRef, useState } from "react";
import { formatTotalDuration, sortVideos } from "../helpers/functions";
import useStore from "../helpers/store";
import { subscribeAPI, unsubscribeAPI } from "../helpers/youtubeAPI/subscriptionAPI";
import { deleteVideosFromPlaylistAPI, fetchChannelVideosAPI, fetchVideosAPI } from "../helpers/youtubeAPI/videoAPI";
import { deletePlaylistAPI } from "../helpers/youtubeAPI/playlistAPI";
import DeleteConfirmationModal from "./DeleteConfirmationModal";
import MoveDropdown from "./MoveDropdown";
import ListHeader from "./ListHeader";
import VideoRow from "./VideoRow";

const PLAYLIST_BATCH_SIZE = 500;
const UNDO_WINDOW_MS = 5000;

type PendingDelete = {
  video: Video;
  index: number;
  playlistId: string;
  timer: ReturnType<typeof setTimeout>;
};

const adjustPlaylistCount = (playlistId: string, delta: number) => {
  const { playlists, setPlaylists } = useStore.getState();
  setPlaylists(
    playlists.map((p) =>
      p.id === playlistId ? { ...p, videoCount: p.videoCount + delta } : p
    )
  );
};

// Put a video back at its old position, if we're still looking at its playlist.
const restoreVideo = (pending: Omit<PendingDelete, "timer">) => {
  const { videos, currentView, setVideos } = useStore.getState();
  if (currentView.type !== "playlist" || currentView.playlist.id !== pending.playlistId) return;
  if (videos.some((v) => v.id === pending.video.id)) return;
  setVideos([
    ...videos.slice(0, pending.index),
    pending.video,
    ...videos.slice(pending.index),
  ]);
};

type PaneProps = {
  expanded: boolean;
  onExpandToggle: () => void;
  onClose: () => void;
};

// `pane` renders the list as the right-hand pane beside Subscriptions, laid
// out like the video viewer: half width on xl+, the whole main pane below it
// or when expanded.
export default function Videos({ pane }: { pane?: PaneProps } = {}) {
  const accessToken = useStore((state) => state.accessToken);
  const videos = useStore((state) => state.videos);
  const setVideos = useStore((state) => state.setVideos);
  const currentView = useStore((state) => state.currentView);
  const setCurrentView = useStore((state) => state.setCurrentView);
  const subscriptions = useStore((state) => state.subscriptions);
  const setSubscriptions = useStore((state) => state.setSubscriptions);
  const nextPageToken = useStore((state) => state.nextPageToken);
  const setNextPageToken = useStore((state) => state.setNextPageToken);
  const [loading, setLoading] = useState(false);
  const viewingVideo = useStore((state) => state.viewingVideo);
  const setViewingVideo = useStore((state) => state.setViewingVideo);
  const videoViewerPip = useStore((state) => state.videoViewerPip);
  const gridView = useStore((state) => state.gridView);

  const selectedPlaylist = currentView.type === 'playlist' ? currentView.playlist : null;
  const selectedSubscription = currentView.type === 'channel' ? currentView.subscription : null;

  // Merge a freshly fetched page into the list and keep it sorted. Reads the
  // latest videos/sort from the store so an in-flight fetch can't clobber a
  // sort change or optimistic edit made while it was loading.
  const appendSorted = (fetched: Video[]) => {
    const { videos: current, sort } = useStore.getState();
    const seen = new Set(current.map((v) => v.id));
    const merged = [...current, ...fetched.filter((v) => !seen.has(v.id))];
    setVideos(sortVideos(merged, sort));
  };

  const fetchNextPlaylistVideos = async () => {
    try {
      if (!accessToken) {
        console.error("No access token available.");
        return;
      }

      if (!selectedPlaylist) {
        return;
      }

      setLoading(true);
      // The API caps pages at 50, so keep paging until we have a full batch.
      const fetched: Video[] = [];
      let pageToken = nextPageToken;
      do {
        const videoResponse = await fetchVideosAPI(
          accessToken,
          selectedPlaylist,
          pageToken
        );
        fetched.push(...videoResponse.videos);
        pageToken = videoResponse.nextPageToken;
      } while (pageToken && fetched.length < PLAYLIST_BATCH_SIZE);

      // Bail if the user switched views while we were paging.
      const view = useStore.getState().currentView;
      if (view.type !== "playlist" || view.playlist.id !== selectedPlaylist.id) return;

      appendSorted(fetched);
      setNextPageToken(pageToken);
      setLoading(false);
    } catch (error) {
      console.error("Error fetching videos:", error);
    }
  };

  const fetchNextChannelVideos = async () => {
    try {
      if (!accessToken) {
        console.error("No access token available.");
        return;
      }

      if (!selectedSubscription) {
        return;
      }

      setLoading(true);
      // Shorts are filtered out after fetching, so a page from a Shorts-heavy
      // channel can come back empty — keep going (bounded) until there's
      // something to show.
      const fetched: Video[] = [];
      let pageToken = nextPageToken;
      let pages = 0;
      do {
        const videoResponse = await fetchChannelVideosAPI(
          accessToken,
          selectedSubscription.channelId,
          pageToken
        );
        fetched.push(...videoResponse.videos);
        pageToken = videoResponse.nextPageToken;
        pages++;
      } while (pageToken && fetched.length === 0 && pages < 3);

      // Bail if the user switched views while we were loading.
      const view = useStore.getState().currentView;
      if (view.type !== "channel" || view.subscription.channelId !== selectedSubscription.channelId) return;

      appendSorted(fetched);
      setNextPageToken(pageToken);
      setLoading(false);
    } catch (error) {
      console.error("Error fetching channel videos:", error);
    }
  };

  useEffect(() => {
    if (!selectedPlaylist || videos.length > 0) return;
    fetchNextPlaylistVideos();
  }, [selectedPlaylist]);

  useEffect(() => {
    if (!selectedSubscription || videos.length > 0) return;
    fetchNextChannelVideos();
  }, [selectedSubscription]);

  const handleDragStart = (e: React.DragEvent, video: Video) => {
    e.dataTransfer.setData(
      "video",
      JSON.stringify({
        videoId: video.resourceId,
        sourcePlaylistId: selectedPlaylist?.id,
        videoItemId: video.id,
      })
    );

    const dragImage = document.createElement("img");
    dragImage.style.position = "absolute";
    dragImage.style.top = "-9999px";
    dragImage.style.left = "-9999px";
    dragImage.src = video.thumbnail;
    e.dataTransfer.setDragImage(dragImage, 20, 20);
  };

  // Single-video delete is deferred for UNDO_WINDOW_MS so it can be undone
  // without re-adding (which would mint a new playlist item ID).
  const pendingDeleteRef = useRef<PendingDelete | null>(null);
  const [pendingDeleteTitle, setPendingDeleteTitle] = useState<string | null>(null);

  const commitPendingDelete = () => {
    const pending = pendingDeleteRef.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingDeleteRef.current = null;
    setPendingDeleteTitle(null);

    const token = useStore.getState().accessToken;
    if (!token) {
      adjustPlaylistCount(pending.playlistId, 1);
      restoreVideo(pending);
      return;
    }
    deleteVideosFromPlaylistAPI(token, [pending.video.id]).then((success) => {
      if (success) return;
      adjustPlaylistCount(pending.playlistId, 1);
      restoreVideo(pending);
    });
  };

  const undoPendingDelete = () => {
    const pending = pendingDeleteRef.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingDeleteRef.current = null;
    setPendingDeleteTitle(null);
    adjustPlaylistCount(pending.playlistId, 1);
    restoreVideo(pending);
  };

  // Don't lose a pending delete when leaving the view or closing the tab.
  useEffect(() => {
    window.addEventListener("pagehide", commitPendingDelete);
    return () => {
      window.removeEventListener("pagehide", commitPendingDelete);
      commitPendingDelete();
    };
  }, []);

  const deleteVideo = (video: Video) => {
    if (!accessToken || !selectedPlaylist) return;

    // Only one undo at a time: a new delete commits the previous one.
    commitPendingDelete();

    const index = videos.findIndex((v) => v.id === video.id);
    setVideos(videos.filter((v) => v.id !== video.id));
    adjustPlaylistCount(selectedPlaylist.id, -1);

    pendingDeleteRef.current = {
      video,
      index,
      playlistId: selectedPlaylist.id,
      timer: setTimeout(commitPendingDelete, UNDO_WINDOW_MS),
    };
    setPendingDeleteTitle(video.title);
  };

  const deletePlaylist = async (id: string | undefined) => {
    if (!id) {
      return;
    }

    if (!accessToken) {
      console.error("No access token available.");
      return;
    }

    const confirmDelete = window.confirm(
      "Are you sure you want to delete this playlist?"
    );

    if (confirmDelete) {
      try {
        await deletePlaylistAPI(accessToken, id);
        window.location.reload();
      } catch (error) {
        console.error("Error deleting playlist:", error);
      }
    }
  };

  const handleUnsubscribe = async () => {
    if (!selectedSubscription || !accessToken) return;

    const existing = subscriptions.find(
      (sub) => sub.channelId === selectedSubscription.channelId
    );
    if (!existing) return;

    const confirmUnsubscribe = window.confirm(
      `Are you sure you want to unsubscribe from ${selectedSubscription.title}?`
    );

    if (confirmUnsubscribe) {
      const success = await unsubscribeAPI(accessToken, existing.id);
      if (success) {
        setSubscriptions(subscriptions.filter((sub) => sub.id !== existing.id));
        setCurrentView({ type: 'none' });
      }
    }
  };

  const handleSubscribe = async () => {
    if (!selectedSubscription || !accessToken) return;
    const newSub = await subscribeAPI(accessToken, selectedSubscription.channelId);
    if (newSub) {
      setSubscriptions([...subscriptions, newSub]);
    }
  };

  const currentTitle = selectedPlaylist?.title || selectedSubscription?.title || "";
  const isPlaylistView = currentView.type === 'playlist';
  const isChannelView = currentView.type === 'channel';
  const isSubscribed =
    isChannelView &&
    subscriptions.some((s) => s.channelId === selectedSubscription?.channelId);

  const totalDurationSeconds = videos.reduce(
    (sum, video) => sum + (video.durationSeconds || 0),
    0
  );

  const selectedVideos = videos.filter((video) => video.selected);
  const selectedVideoResourceIds = selectedVideos.map((v) => v.resourceId);
  const selectedVideoItemIds = selectedVideos.map((v) => v.id);

  const setAllSelected = (value: boolean) =>
    setVideos(videos.map((v) => ({ ...v, selected: value })));

  const handleChannelClick = (channelId: string, channelTitle: string) => {
    const match = subscriptions.find((s) => s.channelId === channelId);
    const subscription = match ?? { id: "", title: channelTitle, thumbnail: "", channelId };
    setCurrentView({ type: "channel", subscription });
  };

  const openDeleteModal = () => {
    const modal = document.getElementById(
      "delete-confirmation-modal"
    ) as HTMLDialogElement | null;
    modal?.showModal();
  };

  const hasSelection = selectedVideos.length > 0;
  useEffect(() => {
    if (!isPlaylistView || !hasSelection) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      const modal = document.getElementById(
        "delete-confirmation-modal"
      ) as HTMLDialogElement | null;
      if (!modal || modal.open) return;
      e.preventDefault();
      modal.showModal();
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isPlaylistView, hasSelection]);

  return (
    <>
      {(selectedPlaylist || selectedSubscription) && (
        <div className={`pt-4 px-4 md:pt-10 md:px-10 overflow-y-auto flex-col ${
          pane
            ? `flex min-w-0 xl:border-l border-base-300 bg-base-100 ${pane.expanded ? 'w-full' : 'w-full xl:w-1/2'}`
            : viewingVideo && !videoViewerPip ? 'hidden xl:flex xl:w-1/2' : 'flex w-full'
        }`}>
          <ListHeader
            paneActions={pane && (
              <>
                <button
                  className="btn btn-ghost btn-sm btn-circle hidden xl:flex"
                  onClick={pane.onExpandToggle}
                  title={pane.expanded ? "Collapse" : "Expand"}
                >
                  {pane.expanded ? (
                    <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="3" y1="12" x2="10" y2="12" />
                      <polyline points="6 8 10 12 6 16" />
                      <line x1="21" y1="12" x2="14" y2="12" />
                      <polyline points="18 8 14 12 18 16" />
                    </svg>
                  ) : (
                    <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="10" y1="12" x2="3" y2="12" />
                      <polyline points="6 8 3 12 6 16" />
                      <line x1="14" y1="12" x2="21" y2="12" />
                      <polyline points="18 8 21 12 18 16" />
                    </svg>
                  )}
                </button>
                <button
                  className="btn btn-ghost btn-sm btn-circle"
                  onClick={pane.onClose}
                  title="Close"
                >
                  ✕
                </button>
              </>
            )}
            selectedCount={selectedVideos.length}
            totalCount={videos.length}
            onSelectAll={() => setAllSelected(true)}
            onDeselectAll={() => setAllSelected(false)}
            onDelete={isPlaylistView ? openDeleteModal : undefined}
            selectionActions={
              <>
                <MoveDropdown
                  selectedVideoResourceIds={selectedVideoResourceIds}
                  selectedVideoItemIds={
                    isPlaylistView ? selectedVideoItemIds : undefined
                  }
                  sourcePlaylistId={selectedPlaylist?.id}
                  onComplete={() =>
                    setVideos(videos.filter((v) => !v.selected))
                  }
                />
                {isPlaylistView && (
                  <MoveDropdown
                    mode="copy"
                    selectedVideoResourceIds={selectedVideoResourceIds}
                    sourcePlaylistId={selectedPlaylist?.id}
                    onComplete={() => setAllSelected(false)}
                  />
                )}
              </>
            }
          >
            <h2 className="font-bold text-lg md:text-xl truncate">
              {isPlaylistView && selectedPlaylist ? (
                <a
                  href={`https://www.youtube.com/playlist?list=${selectedPlaylist.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="link link-hover"
                >
                  {currentTitle}
                </a>
              ) : isChannelView && selectedSubscription ? (
                <a
                  href={`https://www.youtube.com/channel/${selectedSubscription.channelId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="link link-hover"
                >
                  {currentTitle}
                </a>
              ) : (
                currentTitle
              )}
            </h2>
            {isPlaylistView && videos.length > 0 && (
              <span
                className="badge badge-neutral badge-sm flex-shrink-0 whitespace-nowrap"
                title={
                  nextPageToken
                    ? `Total watch time of the ${videos.length} loaded videos (more not yet loaded)`
                    : `Total watch time of ${videos.length} videos`
                }
              >
                {formatTotalDuration(totalDurationSeconds)}
                {nextPageToken ? "+" : ""}
              </span>
            )}
            {isPlaylistView && (
              <button
                className="btn btn-error btn-xs flex-shrink-0"
                onClick={() => deletePlaylist(selectedPlaylist?.id)}
              >
                Delete
              </button>
            )}
            {isChannelView && (isSubscribed ? (
              <button
                className="btn btn-error btn-xs flex-shrink-0"
                onClick={handleUnsubscribe}
              >
                Unsubscribe
              </button>
            ) : (
              <button
                className="btn btn-primary btn-xs flex-shrink-0"
                onClick={handleSubscribe}
              >
                Subscribe
              </button>
            ))}
          </ListHeader>
          <div className="overflow-y-auto">
            <ul
              className={
                gridView
                  ? "grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4"
                  : "flex flex-col"
              }
            >
              {videos.map((video, i) => (
                <VideoRow
                  key={video.id}
                  video={video}
                  index={i}
                  gridView={gridView}
                  selected={video.selected}
                  onToggleSelect={() =>
                    setVideos(
                      videos.map((mapVideo) =>
                        mapVideo.id === video.id
                          ? { ...mapVideo, selected: !mapVideo.selected }
                          : mapVideo
                      )
                    )
                  }
                  onOpenViewer={() => setViewingVideo(video)}
                  onDragStart={(e) => handleDragStart(e, video)}
                  onChannelClick={isChannelView ? undefined : handleChannelClick}
                  hideChannel={isChannelView}
                  onDelete={isPlaylistView ? () => deleteVideo(video) : undefined}
                />
              ))}
            </ul>
            {loading && videos.length === 0 && (
              <div className="flex items-center justify-center py-10">
                <span className="loading loading-spinner loading-lg"></span>
                <span className="ml-4">Loading videos...</span>
              </div>
            )}
            {nextPageToken && (
              <button
                className="btn btn-primary my-10"
                onClick={selectedPlaylist ? fetchNextPlaylistVideos : fetchNextChannelVideos}
                disabled={loading}
              >
                {loading && <span className="loading loading-spinner"></span>}
                Show More Videos
              </button>
            )}
          </div>
        </div>
      )}
      <DeleteConfirmationModal />
      {pendingDeleteTitle !== null && (
        <div className="toast toast-center z-50">
          <div className="alert shadow-lg flex items-center gap-3 py-2">
            <span className="text-sm max-w-[60vw] md:max-w-sm truncate">
              Removed "{pendingDeleteTitle}"
            </span>
            <button className="btn btn-sm btn-primary" onClick={undoPendingDelete}>
              Undo
            </button>
          </div>
        </div>
      )}
    </>
  );
}
