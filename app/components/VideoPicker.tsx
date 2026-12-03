import { useEffect, useMemo, useState } from "react";
import { useFetcher } from "react-router";
import type { ShopVideo } from "../lib/video.server";

export type PickedVideo = {
  url: string;
  previewUrl: string;
  hlsUrl: string;
  posterUrl: string;
  name: string;
};

type VideosResponse = {
  videos: ShopVideo[];
  nextCursor: string | null;
  hiddenCount?: number;
  error?: string;
};

const FILES_URL = "shopify://admin/content/files";

function formatDuration(total: number) {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Lets the merchant pick one of their Shopify videos, or paste a link.
 * `pendingUrl` marks the video being saved, so its tile shows a spinner.
 */
export function VideoPicker({
  onPick,
  currentUrl = null,
  pendingUrl = null,
}: {
  onPick: (video: PickedVideo) => void;
  currentUrl?: string | null;
  pendingUrl?: string | null;
}) {
  const library = useFetcher<VideosResponse>();
  const hider = useFetcher();
  const [videos, setVideos] = useState<ShopVideo[]>([]);
  const [query, setQuery] = useState("");
  const [link, setLink] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [hiddenCount, setHiddenCount] = useState(0);
  const loading = library.state !== "idle";
  const busy = pendingUrl !== null;
  const base = showHidden ? "/app/library?hidden=1" : "/app/library";

  const refresh = (hidden = showHidden) => {
    setVideos([]);
    library.load(hidden ? "/app/library?hidden=1" : "/app/library");
  };

  const switchHidden = (hidden: boolean) => {
    setShowHidden(hidden);
    setQuery("");
    refresh(hidden);
  };

  /** Hide a video from this list (or bring it back). The file stays in Shopify. */
  const setHidden = (video: ShopVideo, hide: boolean) => {
    setVideos((prev) => prev.filter((v) => v.id !== video.id));
    setHiddenCount((n) => Math.max(0, n + (hide ? 1 : -1)));
    hider.submit(
      { intent: hide ? "hide" : "unhide", fileId: video.id },
      { method: "post", action: "/app/library" },
    );
  };

  useEffect(() => {
    if (library.state === "idle" && !library.data) library.load("/app/library");
  }, [library]);

  useEffect(() => {
    if (typeof library.data?.hiddenCount === "number")
      setHiddenCount(library.data.hiddenCount);
  }, [library.data]);

  useEffect(() => {
    if (!library.data) return;
    const page = library.data.videos;
    setVideos((prev) => {
      const seen = new Set(prev.map((v) => v.id));
      return [...prev, ...page.filter((v) => !seen.has(v.id))];
    });
  }, [library.data]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? videos.filter((v) => v.name.toLowerCase().includes(q)) : videos;
  }, [videos, query]);

  const firstLoad = loading && videos.length === 0;
  const empty = !loading && videos.length === 0 && !library.data?.error;

  return (
    <s-stack gap="large">
      <s-stack gap="base">
        <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="center">
          <s-stack gap="small-200">
            <s-heading>
              {showHidden ? "Hidden videos" : "Your Shopify videos"}
            </s-heading>
            <s-text color="subdued">
              {showHidden
                ? "Videos you hid from this list. They're still in your Shopify files."
                : "Videos you upload in Content › Files appear here."}
            </s-text>
          </s-stack>
          <s-stack direction="inline" gap="small">
            <s-button href={FILES_URL} target="_blank" icon="upload">
              Upload video
            </s-button>
            <s-button
              onClick={() => refresh()}
              icon="refresh"
              accessibilityLabel="Refresh videos"
              {...(loading ? { loading: true } : {})}
            />
          </s-stack>
        </s-grid>

        {library.data?.error && (
          <s-banner tone="warning">{library.data.error}</s-banner>
        )}

        {videos.length > 6 && (
          <s-search-field
            label="Search videos"
            labelAccessibilityVisibility="exclusive"
            placeholder="Search by file name"
            value={query}
            onInput={(e: Event) =>
              setQuery((e.currentTarget as HTMLInputElement).value)
            }
          />
        )}

        {firstLoad ? (
          <s-box padding="large">
            <s-stack alignItems="center">
              <s-spinner accessibilityLabel="Loading your videos" />
            </s-stack>
          </s-box>
        ) : empty && showHidden ? (
          <s-box padding="base" background="subdued" borderRadius="base">
            <s-text>No hidden videos.</s-text>
          </s-box>
        ) : empty ? (
          <s-box padding="large" background="subdued" borderRadius="base">
            <s-stack gap="base" alignItems="center">
              <s-heading>No videos yet</s-heading>
              <s-paragraph>
                Upload a video to Shopify, then come back and click refresh. It
                can take a minute to finish processing.
              </s-paragraph>
              <s-button
                variant="primary"
                href={FILES_URL}
                target="_blank"
                icon="upload"
              >
                Upload video
              </s-button>
            </s-stack>
          </s-box>
        ) : shown.length === 0 && query ? (
          <s-text color="subdued">No videos match “{query}”.</s-text>
        ) : (
          <s-grid
            gridTemplateColumns="repeat(auto-fill, minmax(150px, 1fr))"
            gap="base"
          >
            {shown.map((v) => {
              const selected = v.url === currentUrl;
              const pending = v.url === pendingUrl;
              return (
                <s-stack key={v.id} gap="small-300">
                  <s-clickable
                    accessibilityLabel={
                      selected ? `${v.name} (current video)` : `Use ${v.name}`
                    }
                    border={selected ? "base strong" : "base"}
                    borderRadius="base"
                    padding="small-300"
                    disabled={busy || selected}
                    {...(pending ? { loading: true } : {})}
                    onClick={() =>
                      onPick({
                        url: v.url,
                        previewUrl: v.previewUrl ?? "",
                        hlsUrl: v.hlsUrl ?? "",
                        posterUrl: v.posterUrl ?? "",
                        name: v.name,
                      })
                    }
                  >
                    <s-stack gap="small-300">
                      <div style={{ position: "relative" }}>
                        {v.posterUrl ? (
                          <s-image
                            src={v.posterUrl}
                            alt=""
                            aspectRatio="3/4"
                            objectFit="cover"
                            inlineSize="fill"
                            borderRadius="base"
                            loading="lazy"
                          />
                        ) : (
                          <s-box
                            background="subdued"
                            borderRadius="base"
                            minBlockSize="180px"
                          />
                        )}
                        {v.durationSeconds !== null && (
                          <span
                            style={{
                              position: "absolute",
                              right: 6,
                              bottom: 6,
                              padding: "2px 6px",
                              borderRadius: 6,
                              background: "rgba(0,0,0,0.7)",
                              color: "#fff",
                              fontSize: 12,
                              fontWeight: 600,
                            }}
                          >
                            {formatDuration(v.durationSeconds)}
                          </span>
                        )}
                      </div>
                      <s-stack gap="small-300">
                        <span
                          style={{
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            fontWeight: 600,
                          }}
                          title={v.name}
                        >
                          {v.name}
                        </span>
                        {selected ? (
                          <s-badge tone="success">Current video</s-badge>
                        ) : pending ? (
                          <s-text color="subdued">Adding…</s-text>
                        ) : null}
                      </s-stack>
                    </s-stack>
                  </s-clickable>
                  {!selected && (
                    <s-stack direction="inline" justifyContent="end">
                      <s-button
                        variant="tertiary"
                        icon={showHidden ? "view" : "hide"}
                        accessibilityLabel={`${showHidden ? "Show" : "Hide"} ${v.name}`}
                        onClick={() => setHidden(v, !showHidden)}
                        disabled={busy}
                      >
                        {showHidden ? "Unhide" : "Hide"}
                      </s-button>
                    </s-stack>
                  )}
                </s-stack>
              );
            })}
          </s-grid>
        )}

        {(hiddenCount > 0 || showHidden) && (
          <s-stack direction="inline">
            <s-button
              variant="tertiary"
              onClick={() => switchHidden(!showHidden)}
            >
              {showHidden
                ? "Back to all videos"
                : `Show hidden videos (${hiddenCount})`}
            </s-button>
          </s-stack>
        )}

        {library.data?.nextCursor && !query && (
          <s-stack alignItems="center">
            <s-button
              onClick={() =>
                library.load(
                  `${base}${showHidden ? "&" : "?"}after=${encodeURIComponent(library.data!.nextCursor!)}`,
                )
              }
              {...(loading ? { loading: true } : {})}
            >
              Show more videos
            </s-button>
          </s-stack>
        )}
      </s-stack>

      <s-divider />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          const url = link.trim();
          if (!url) return;
          onPick({
            url,
            previewUrl: "",
            hlsUrl: "",
            posterUrl: "",
            name: url.split("?")[0].split("/").pop() || "",
          });
        }}
      >
        <s-stack gap="small">
          <s-heading>Or use a video link</s-heading>
          <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="end">
            <s-url-field
              label="Video link"
              labelAccessibilityVisibility="exclusive"
              name="videoUrl"
              value={link}
              placeholder="https://…/video.mp4"
              details="A direct link to an .mp4 or .m3u8 file. YouTube and Vimeo page links won't play."
              onInput={(e: Event) =>
                setLink((e.currentTarget as HTMLInputElement).value)
              }
            />
            <s-button
              type="submit"
              disabled={!link.trim() || busy}
              {...(pendingUrl === link.trim() && link.trim()
                ? { loading: true }
                : {})}
            >
              Use link
            </s-button>
          </s-grid>
        </s-stack>
      </form>
    </s-stack>
  );
}
