import type { LoaderFunctionArgs } from "react-router";
import {
  featuredShow,
  liveViewerCount,
  loadShowForStorefront,
  isPublic,
  publicShow,
} from "../lib/shows.server";
import { json, proxyShop } from "../lib/proxy.server";

// GET /apps/stagecart/show?id=<showId>  (no id: live show, else latest published video, else latest replay)
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const shop = await proxyShop(request);
  const id = new URL(request.url).searchParams.get("id")?.trim();
  const showId = id || (await featuredShow(shop))?.id;
  if (!showId) return json({ show: null });
  const show = await loadShowForStorefront(shop, showId);
  if (!show) return json({ show: null }, 404);
  // Drafts stay hidden, even when a block is pinned to one.
  if (!isPublic(show)) return json({ show: null });
  return json({
    show: publicShow(show),
    viewers: show.status === "live" ? await liveViewerCount(show.id) : 0,
  });
};
