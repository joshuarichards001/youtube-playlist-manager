import { useEffect, useState } from "react";
import useStore from "../helpers/store";
import {
  fetchSubscriptionsAPI,
  unsubscribeAPI,
} from "../helpers/youtubeAPI/subscriptionAPI";

type Layout = "list" | "grid";
type TileSize = "sm" | "md" | "lg";
type Columns = "auto" | number;

interface ViewOptions {
  layout: Layout;
  columns: Columns;
  size: TileSize;
}

const VIEW_KEY = "yt-subscriptions-view";
const DEFAULT_VIEW: ViewOptions = { layout: "grid", columns: "auto", size: "md" };
const COLUMN_CHOICES: Columns[] = ["auto", 2, 3, 4, 5, 6, 8];

const SIZES: Record<
  TileSize,
  { label: string; gridAvatar: string; listAvatar: string; text: string; minWidth: number }
> = {
  sm: { label: "S", gridAvatar: "w-12 h-12", listAvatar: "w-8 h-8", text: "text-sm", minWidth: 110 },
  md: { label: "M", gridAvatar: "w-20 h-20", listAvatar: "w-10 h-10", text: "text-sm", minWidth: 150 },
  lg: { label: "L", gridAvatar: "w-28 h-28", listAvatar: "w-14 h-14", text: "text-base", minWidth: 200 },
};

function loadViewOptions(): ViewOptions {
  try {
    const raw = localStorage.getItem(VIEW_KEY);
    if (!raw) return DEFAULT_VIEW;
    const parsed = JSON.parse(raw) as Partial<ViewOptions>;
    return {
      layout: parsed.layout === "list" ? "list" : "grid",
      columns: COLUMN_CHOICES.includes(parsed.columns as Columns)
        ? (parsed.columns as Columns)
        : "auto",
      size: parsed.size && parsed.size in SIZES ? parsed.size : "md",
    };
  } catch {
    return DEFAULT_VIEW;
  }
}

function UnsubscribeIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      className="h-4 w-4"
      viewBox="0 0 20 20"
      fill="currentColor"
    >
      <path
        fillRule="evenodd"
        d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
        clipRule="evenodd"
      />
    </svg>
  );
}

export default function Subscriptions() {
  const subscriptions = useStore((state) => state.subscriptions);
  const accessToken = useStore((state) => state.accessToken);
  const setSubscriptions = useStore((state) => state.setSubscriptions);
  const setCurrentView = useStore((state) => state.setCurrentView);
  const setSidebarOpen = useStore((state) => state.setSidebarOpen);
  const setViewingVideo = useStore((state) => state.setViewingVideo);
  const viewingVideo = useStore((state) => state.viewingVideo);
  const videoViewerPip = useStore((state) => state.videoViewerPip);
  const setChannelSplit = useStore((state) => state.setChannelSplit);
  const currentView = useStore((state) => state.currentView);
  // Rendered next to a channel pane (HomePage), not as the whole main pane.
  const channelSplit = useStore(
    (state) => state.channelSplit && state.currentView.type === "channel",
  );
  const activeChannelId =
    channelSplit && currentView.type === "channel"
      ? currentView.subscription.channelId
      : null;

  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<ViewOptions>(loadViewOptions);

  const updateView = (patch: Partial<ViewOptions>) =>
    setView((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(VIEW_KEY, JSON.stringify(next));
      } catch {
        // Storage unavailable (private mode etc.) — keep it in memory only.
      }
      return next;
    });

  const size = SIZES[view.size];
  const gridTemplateColumns =
    view.columns === "auto"
      ? `repeat(auto-fill, minmax(${size.minWidth}px, 1fr))`
      : `repeat(${view.columns}, minmax(0, 1fr))`;

  useEffect(() => {
    if (!accessToken) return;
    setLoading(true);
    fetchSubscriptionsAPI(accessToken)
      .then((subs) => setSubscriptions(subs))
      .catch((error) => console.error("Error fetching subscriptions:", error))
      .finally(() => setLoading(false));
  }, [accessToken, setSubscriptions]);

  const handleUnsubscribe = async (
    e: React.MouseEvent,
    subscription: Subscription,
  ) => {
    e.stopPropagation();
    if (!accessToken) return;

    const confirmUnsubscribe = window.confirm(
      `Are you sure you want to unsubscribe from ${subscription.title}?`,
    );

    if (confirmUnsubscribe) {
      const success = await unsubscribeAPI(accessToken, subscription.id);
      if (success) {
        setSubscriptions(
          subscriptions.filter((sub) => sub.id !== subscription.id),
        );
      }
    }
  };

  const openChannel = (subscription: Subscription) => {
    setCurrentView({ type: "channel", subscription });
    setSidebarOpen(false);
    if (window.innerWidth < 768) setViewingVideo(null);
    // With no video playing, open the channel beside the list instead of
    // replacing it (same split / full-pane rules as the video viewer).
    if (!useStore.getState().viewingVideo) setChannelSplit(true);
  };

  const sorted = [...subscriptions].sort((a, b) =>
    a.title.localeCompare(b.title),
  );

  const exportOpml = () => {
    const escapeXml = (value: string) =>
      value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&apos;");

    const outlines = sorted
      .map((sub) => {
        const title = escapeXml(sub.title);
        const xmlUrl = escapeXml(
          `https://www.youtube.com/feeds/videos.xml?channel_id=${sub.channelId}`,
        );
        const htmlUrl = escapeXml(
          `https://www.youtube.com/channel/${sub.channelId}`,
        );
        return `        <outline text="${title}" title="${title}" type="rss" xmlUrl="${xmlUrl}" htmlUrl="${htmlUrl}"/>`;
      })
      .join("\n");

    const opml = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="1.1">
  <head>
    <title>YouTube Subscriptions</title>
  </head>
  <body>
    <outline text="YouTube Subscriptions" title="YouTube Subscriptions">
${outlines}
    </outline>
  </body>
</opml>
`;

    const blob = new Blob([opml], { type: "text/x-opml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "youtube-subscriptions.opml";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className={`pt-4 px-4 md:pt-10 md:px-10 overflow-y-auto flex-col ${
        (viewingVideo && !videoViewerPip) || channelSplit
          ? "hidden xl:flex xl:w-1/2"
          : "flex w-full"
      }`}
    >
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <h2 className="font-bold text-lg md:text-xl truncate">Subscriptions</h2>
        {subscriptions.length > 0 && (
          <p className="text-xs text-base-content/60">
            {subscriptions.length} channels
          </p>
        )}
        {subscriptions.length > 0 && (
          <div className="ml-auto flex items-center gap-2">
            <div className="join">
              <button
                className={`btn btn-sm btn-square join-item ${view.layout === "list" ? "btn-primary" : "btn-neutral"}`}
                onClick={() => updateView({ layout: "list" })}
                title="List view"
                aria-label="List view"
                aria-pressed={view.layout === "list"}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-4 w-4"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                >
                  <path d="M3 4h14v2H3V4zm0 5h14v2H3V9zm0 5h14v2H3v-2z" />
                </svg>
              </button>
              <button
                className={`btn btn-sm btn-square join-item ${view.layout === "grid" ? "btn-primary" : "btn-neutral"}`}
                onClick={() => updateView({ layout: "grid" })}
                title="Grid view"
                aria-label="Grid view"
                aria-pressed={view.layout === "grid"}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-4 w-4"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                >
                  <path d="M3 3h6v6H3V3zm0 8h6v6H3v-6zm8-8h6v6h-6V3zm0 8h6v6h-6v-6z" />
                </svg>
              </button>
            </div>
            <div className="dropdown dropdown-end">
              <div
                tabIndex={0}
                role="button"
                className="btn btn-sm btn-neutral"
                title="View options"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-4 w-4"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                >
                  <path d="M5 3a1 1 0 012 0v6.27a2 2 0 010 3.46V17a1 1 0 11-2 0v-4.27a2 2 0 010-3.46V3zm8 0a1 1 0 112 0v1.27a2 2 0 010 3.46V17a1 1 0 11-2 0V7.73a2 2 0 010-3.46V3z" />
                </svg>
                <span className="hidden sm:inline">View</span>
              </div>
              <div
                tabIndex={0}
                className="dropdown-content z-20 mt-2 w-64 rounded-box bg-base-200 p-3 shadow-lg flex flex-col gap-3"
              >
                <div>
                  <p className="text-xs font-semibold text-base-content/60 mb-1">
                    Size
                  </p>
                  <div className="join w-full">
                    {(Object.keys(SIZES) as TileSize[]).map((key) => (
                      <button
                        key={key}
                        className={`btn btn-sm join-item flex-1 ${view.size === key ? "btn-primary" : "btn-neutral"}`}
                        onClick={() => updateView({ size: key })}
                      >
                        {SIZES[key].label}
                      </button>
                    ))}
                  </div>
                </div>
                {view.layout === "grid" && (
                  <div>
                    <p className="text-xs font-semibold text-base-content/60 mb-1">
                      Columns
                    </p>
                    <div className="join w-full">
                      {COLUMN_CHOICES.map((cols) => (
                        <button
                          key={cols}
                          className={`btn btn-sm join-item flex-1 px-0 ${view.columns === cols ? "btn-primary" : "btn-neutral"}`}
                          onClick={() => updateView({ columns: cols })}
                        >
                          {cols === "auto" ? "Auto" : cols}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
        {subscriptions.length > 0 && (
          <button
            className="btn btn-sm btn-outline"
            onClick={exportOpml}
            title="Export subscriptions as OPML"
          >
            Export to OPML
          </button>
        )}
      </div>
      {loading && subscriptions.length === 0 && (
        <div className="flex items-center justify-center py-10">
          <span className="loading loading-spinner loading-lg"></span>
        </div>
      )}
      {!loading && subscriptions.length === 0 && (
        <p className="text-sm text-base-content/60">No subscriptions found.</p>
      )}
      {subscriptions.length > 0 && view.layout === "list" && (
        <ul className="flex flex-col overflow-y-auto pb-4">
          {sorted.map((subscription) => (
            <li key={subscription.id}>
              <button
                className={`group w-full px-3 py-2 rounded-md hover:bg-neutral/10 flex flex-row items-center gap-3 ${size.text} ${
                  activeChannelId === subscription.channelId ? "bg-neutral/10" : ""
                }`}
                onClick={() => openChannel(subscription)}
              >
                <img
                  src={subscription.thumbnail}
                  alt=""
                  loading="lazy"
                  className={`${size.listAvatar} rounded-full flex-shrink-0`}
                />
                <p className="flex-1 text-left truncate">{subscription.title}</p>
                <span
                  className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-red-500/20 hover:text-red-500 transition-opacity"
                  onClick={(e) => handleUnsubscribe(e, subscription)}
                  title="Unsubscribe"
                >
                  <UnsubscribeIcon />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {subscriptions.length > 0 && view.layout === "grid" && (
        <ul className="grid gap-3 overflow-y-auto pb-4" style={{ gridTemplateColumns }}>
          {sorted.map((subscription) => (
            <li key={subscription.id} className="min-w-0">
              <button
                className={`group relative w-full h-full p-3 rounded-md hover:bg-neutral/10 flex flex-col items-center gap-2 ${size.text} ${
                  activeChannelId === subscription.channelId ? "bg-neutral/10" : ""
                }`}
                onClick={() => openChannel(subscription)}
              >
                <img
                  src={subscription.thumbnail}
                  alt=""
                  loading="lazy"
                  className={`${size.gridAvatar} max-w-full aspect-square object-cover rounded-full flex-shrink-0`}
                />
                <p className="w-full text-center line-clamp-2 break-words">
                  {subscription.title}
                </p>
                <span
                  className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-red-500/20 hover:text-red-500 transition-opacity"
                  onClick={(e) => handleUnsubscribe(e, subscription)}
                  title="Unsubscribe"
                >
                  <UnsubscribeIcon />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
