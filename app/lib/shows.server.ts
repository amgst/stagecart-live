import db from "../db.server";
import { DEMO_PLAYBACK_URL } from "./streaming.server";

export type ShowStats = {
  views: number;
  replayViews: number;
  clicks: number;
  addToCarts: number;
};

export const emptyStats = (): ShowStats => ({
  views: 0,
  replayViews: 0,
  clicks: 0,
  addToCarts: 0,
});

/** Event counts per show, keyed by show id. */
export async function statsForShows(showIds: string[]) {
  const result: Record<string, ShowStats> = {};
  for (const id of showIds) result[id] = emptyStats();
  if (showIds.length === 0) return result;

  const rows = await db.showEvent.groupBy({
    by: ["showId", "type", "replay"],
    where: { showId: { in: showIds } },
    _count: { _all: true },
  });
  for (const row of rows) {
    const s = result[row.showId];
    if (!s) continue;
    const n = row._count._all;
    if (row.type === "view") {
      s.views += n;
      if (row.replay) s.replayViews += n;
    } else if (row.type === "product_click") s.clicks += n;
    else if (row.type === "add_to_cart") s.addToCarts += n;
  }
  return result;
}

/** Per-product clicks and add-to-carts for one show. */
export async function productStats(showId: string) {
  const rows = await db.showEvent.groupBy({
    by: ["productId", "type"],
    where: { showId, productId: { not: null } },
    _count: { _all: true },
  });
  const out: Record<string, { clicks: number; addToCarts: number }> = {};
  for (const row of rows) {
    if (!row.productId) continue;
    out[row.productId] ??= { clicks: 0, addToCarts: 0 };
    if (row.type === "product_click") out[row.productId].clicks += row._count._all;
    if (row.type === "add_to_cart") out[row.productId].addToCarts += row._count._all;
  }
  return out;
}

export const LIVE_VIEWER_WINDOW_MS = 30_000;

export async function liveViewerCount(showId: string) {
  return db.viewerPresence.count({
    where: {
      showId,
      lastSeen: { gt: new Date(Date.now() - LIVE_VIEWER_WINDOW_MS) },
    },
  });
}

/** Statuses shoppers can see. "draft" and "scheduled" with no video stay hidden. */
export const PUBLIC_STATUSES = ["published", "live", "ended"];

type Visibility = { status: string; publishAt: Date | null };

/** A video published for a later date stays hidden until then. */
export const isScheduled = (show: Visibility) =>
  show.status === "published" && show.publishAt !== null && show.publishAt > new Date();

/** Whether shoppers can see this show right now. */
export const isPublic = (show: Visibility) =>
  PUBLIC_STATUSES.includes(show.status) && !isScheduled(show);

/** Prisma filter: published, and either not scheduled or its time has come. */
export const publishedNow = () => ({
  status: "published",
  OR: [{ publishAt: null }, { publishAt: { lte: new Date() } }],
});

/** The status the admin shows: "scheduled" for published videos not live yet. */
export const displayStatus = (show: Visibility) =>
  isScheduled(show) ? "scheduled" : show.status;

/** Storefront order: the merchant's order first, then newest first. */
export const storefrontOrder = [
  { position: "asc" as const },
  { startedAt: "desc" as const },
  { createdAt: "desc" as const },
];

/** Comments are open on published videos (and live shows, later). */
export const chatOpen = (show: Visibility) =>
  show.status === "live" || (show.status === "published" && !isScheduled(show));

/**
 * Pick the show a storefront block should display when no show is chosen:
 * a live show if there is one, else the most recently published video,
 * else the latest replay.
 */
export async function featuredShow(shop: string) {
  const live = await db.show.findFirst({
    where: { shop, status: "live" },
    orderBy: { startedAt: "desc" },
  });
  if (live) return live;
  const published = await db.show.findFirst({
    where: { shop, ...publishedNow() },
    orderBy: storefrontOrder,
  });
  if (published) return published;
  return db.show.findFirst({
    where: { shop, status: "ended" },
    orderBy: { endedAt: "desc" },
  });
}

type ShowWithProducts = NonNullable<
  Awaited<ReturnType<typeof loadShowForStorefront>>
>;

export function loadShowForStorefront(shop: string, id: string) {
  return db.show.findFirst({
    where: { shop, id },
    include: { products: { orderBy: { position: "asc" } } },
  });
}

/** The public JSON the storefront block receives. Never includes stream keys. */
export function publicShow(show: ShowWithProducts) {
  const playbackUrl =
    show.status === "live" || (show.status === "published" && !isScheduled(show))
      ? show.playbackUrl
      : show.status === "ended"
        ? show.replayUrl ||
          (show.provider === "demo" ? DEMO_PLAYBACK_URL : null)
        : null;
  return {
    id: show.id,
    title: show.title,
    description: show.description,
    status: show.status,
    scheduledAt: show.scheduledAt?.toISOString() ?? null,
    startedAt: show.startedAt?.toISOString() ?? null,
    playbackUrl,
    // Only sent when the video itself is.
    previewUrl: playbackUrl ? show.previewUrl : null,
    hlsUrl: playbackUrl && show.provider === "video" ? show.hlsUrl : null,
    posterUrl: show.coverUrl || show.posterUrl,
    buttonText: show.buttonText || null,
    pinnedProductId: show.pinnedProductId,
    products: show.products.map((p) => ({
      id: p.productId,
      handle: p.handle,
      title: p.title,
      imageUrl: p.imageUrl,
      price: p.price,
      showAt: p.showAt,
    })),
  };
}

export const numericId = (gid: string) => gid.split("/").pop() ?? gid;
