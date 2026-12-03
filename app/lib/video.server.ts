/**
 * Pre-recorded videos for shoppable shows (v1).
 *
 * Merchants either pick a video they uploaded to Shopify (Content › Files)
 * or paste a direct link to an MP4/HLS file hosted elsewhere.
 */

type AdminGraphql = (
  query: string,
  options?: { variables?: Record<string, unknown> },
) => Promise<Response>;

export type ShopVideo = {
  id: string;
  name: string;
  /** Full-quality MP4, up to 1080p: the fallback when adaptive streaming can't play. */
  url: string;
  /** Small MP4 (about 480p) for the silent card previews. */
  previewUrl: string | null;
  /** Adaptive (HLS) playlist: starts fast, then sharpens to the best quality the connection allows. */
  hlsUrl: string | null;
  posterUrl: string | null;
  durationSeconds: number | null;
};

// Requires the read_files access scope.
const VIDEOS_QUERY = `#graphql
  query StagecartVideos($after: String) {
    files(first: 30, after: $after, query: "media_type:VIDEO", sortKey: CREATED_AT, reverse: true) {
      nodes {
        ... on Video {
          id
          alt
          filename
          fileStatus
          duration
          preview { image { url } }
          sources { url mimeType format width height }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

type VideoSource = {
  url: string;
  mimeType: string;
  format: string;
  width?: number;
  height: number;
};

type VideoNode = {
  id?: string;
  alt?: string | null;
  filename?: string | null;
  fileStatus?: string;
  duration?: number | null;
  preview?: { image?: { url: string } | null } | null;
  sources?: VideoSource[];
};

// "1080p" means the short side, so a portrait 1080x1920 video counts as 1080p.
const shortSide = (s: VideoSource) => Math.min(s.width || s.height, s.height);

/**
 * Picks the URLs to play from a Shopify video's sources:
 * - url: the sharpest MP4 up to 1080p (plays natively everywhere)
 * - previewUrl: the smallest MP4 that still looks sharp on a card (360p+)
 * - hlsUrl: the adaptive playlist, if there is one
 */
export function pickSources(sources: VideoSource[]) {
  const mp4 = sources
    .filter((s) => s.mimeType === "video/mp4" || s.format === "mp4")
    .sort((a, b) => shortSide(a) - shortSide(b));
  const hls = sources.find(
    (s) => s.format === "m3u8" || s.mimeType.toLowerCase().includes("mpegurl"),
  );
  const full = [...mp4].reverse().find((s) => shortSide(s) <= 1080) ?? mp4[0];
  const preview = mp4.find((s) => shortSide(s) >= 360) ?? mp4[mp4.length - 1];
  return {
    url: full?.url ?? hls?.url ?? null,
    previewUrl: preview?.url ?? null,
    hlsUrl: hls?.url ?? null,
    allUrls: sources.map((s) => s.url),
  };
}

/** The shop's ready-to-play videos from Shopify Files, newest first. */
export async function listShopVideos(
  graphql: AdminGraphql,
  after?: string | null,
): Promise<{ videos: ShopVideo[]; nextCursor: string | null }> {
  const res = await graphql(VIDEOS_QUERY, { variables: { after: after || null } });
  const body = (await res.json()) as {
    data?: {
      files: {
        nodes: VideoNode[];
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
      };
    };
  };
  const files = body.data?.files;
  if (!files) return { videos: [], nextCursor: null };

  const videos: ShopVideo[] = [];
  for (const node of files.nodes) {
    if (!node.id || node.fileStatus !== "READY") continue;
    const { url, previewUrl, hlsUrl } = pickSources(node.sources ?? []);
    if (!url) continue;
    videos.push({
      id: node.id,
      name: node.filename || node.alt || "Untitled video",
      url,
      previewUrl,
      hlsUrl,
      posterUrl: node.preview?.image?.url ?? null,
      durationSeconds: node.duration ? Math.round(node.duration / 1000) : null,
    });
  }
  return {
    videos,
    nextCursor: files.pageInfo.hasNextPage ? files.pageInfo.endCursor : null,
  };
}

const PAGE_HOSTS = [
  "youtube.com",
  "youtu.be",
  "vimeo.com",
  "tiktok.com",
  "instagram.com",
  "facebook.com",
  "drive.google.com",
];

/** Checks a pasted video link. Returns the cleaned URL or an error message. */
export function checkVideoUrl(raw: string): { url: string } | { error: string } {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { error: "Enter a full link that starts with https://" };
  }
  if (url.protocol !== "https:") {
    return { error: "The video link must start with https://" };
  }
  const host = url.hostname.replace(/^www\./, "");
  if (PAGE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
    return {
      error:
        "That's a link to a video page, not a video file. Upload the video to Shopify (Content › Files) instead, or use a direct .mp4 or .m3u8 link.",
    };
  }
  return { url: url.toString() };
}

/** A readable title from a file name: "unboxing-cake_carrier.mp4" → "Unboxing cake carrier". */
export function titleFromName(name: string): string {
  let base = name.split("?")[0].split("/").pop() || "";
  try {
    base = decodeURIComponent(base);
  } catch {
    // Not URL-encoded; use as is.
  }
  base = base.replace(/\.[a-z0-9]{2,5}$/i, ""); // extension
  base = base.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!base) return "Untitled video";
  return (base.charAt(0).toUpperCase() + base.slice(1)).slice(0, 120);
}

export type ShopImage = { id: string; url: string; alt: string };

// Requires the read_files access scope.
const IMAGES_QUERY = `#graphql
  query StagecartImages($after: String) {
    files(first: 30, after: $after, query: "media_type:IMAGE", sortKey: CREATED_AT, reverse: true) {
      nodes {
        ... on MediaImage {
          id
          alt
          fileStatus
          image { url width height }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

/** The shop's images from Shopify Files, newest first, for choosing a cover. */
export async function listShopImages(
  graphql: AdminGraphql,
  after?: string | null,
): Promise<{ images: ShopImage[]; nextCursor: string | null }> {
  const res = await graphql(IMAGES_QUERY, { variables: { after: after || null } });
  const body = (await res.json()) as {
    data?: {
      files: {
        nodes: {
          id?: string;
          alt?: string | null;
          fileStatus?: string;
          image?: { url: string } | null;
        }[];
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
      };
    };
  };
  const files = body.data?.files;
  if (!files) return { images: [], nextCursor: null };
  const images: ShopImage[] = [];
  for (const node of files.nodes) {
    if (!node.id || node.fileStatus !== "READY" || !node.image?.url) continue;
    images.push({ id: node.id, url: node.image.url, alt: node.alt ?? "" });
  }
  return {
    images,
    nextCursor: files.pageInfo.hasNextPage ? files.pageInfo.endCursor : null,
  };
}

/**
 * Videos added before Stagecart stored a preview and an adaptive stream only
 * have one MP4 link (and portrait videos got a small one). This finds their
 * Shopify file by that link and fills in the better sources. Videos it can't
 * match (pasted links, deleted files) are marked so they aren't looked up again.
 */
export async function upgradeVideoSources(
  graphql: AdminGraphql,
  shows: { id: string; playbackUrl: string }[],
  save: (id: string, data: { playbackUrl?: string; previewUrl: string; hlsUrl: string | null }) => Promise<unknown>,
) {
  if (shows.length === 0) return;
  const pending = new Map(shows.map((s) => [s.playbackUrl, s.id]));
  let after: string | null = null;
  for (let page = 0; page < 5 && pending.size > 0; page++) {
    const res = await graphql(VIDEOS_QUERY, { variables: { after } });
    const body = (await res.json()) as {
      data?: { files: { nodes: VideoNode[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };
    };
    const files = body.data?.files;
    if (!files) break;
    for (const node of files.nodes) {
      if (node.fileStatus !== "READY" || !node.sources?.length) continue;
      const picked = pickSources(node.sources);
      const match = picked.allUrls.find((u) => pending.has(u));
      if (!match || !picked.url) continue;
      await save(pending.get(match)!, {
        playbackUrl: picked.url,
        previewUrl: picked.previewUrl ?? picked.url,
        hlsUrl: picked.hlsUrl,
      });
      pending.delete(match);
    }
    if (!files.pageInfo.hasNextPage) break;
    after = files.pageInfo.endCursor;
  }
  // Not a Shopify file we can find: use the one link everywhere.
  for (const [url, id] of pending) await save(id, { previewUrl: url, hlsUrl: null });
}
