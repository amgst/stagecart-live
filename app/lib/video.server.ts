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
  url: string;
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
          sources { url mimeType format height }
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

/**
 * Picks the best URL to play: the sharpest MP4 up to 1080p (plays natively
 * everywhere), otherwise the HLS playlist.
 */
export function pickSource(sources: VideoSource[]): string | null {
  const mp4 = sources
    .filter((s) => s.mimeType === "video/mp4" || s.format === "mp4")
    .sort((a, b) => b.height - a.height);
  const best = mp4.find((s) => s.height <= 1080) ?? mp4[mp4.length - 1];
  if (best) return best.url;
  const hls = sources.find(
    (s) => s.format === "m3u8" || s.mimeType.toLowerCase().includes("mpegurl"),
  );
  return hls?.url ?? null;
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
    const url = pickSource(node.sources ?? []);
    if (!url) continue;
    videos.push({
      id: node.id,
      name: node.filename || node.alt || "Untitled video",
      url,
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
