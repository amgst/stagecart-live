import type { LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { publicShow, publishedNow, storefrontOrder } from "../lib/shows.server";
import { json, proxyShop } from "../lib/proxy.server";

// GET /apps/stagecart/feed?product=<numeric id>&playlist=<handle>&limit=12
// Published videos in the merchant's order, for the feed, slider and strip
// blocks. With `product`, only videos that feature that product (for product
// pages); with `playlist`, only videos in that playlist.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const shop = await proxyShop(request);
  const params = new URL(request.url).searchParams;
  const product = (params.get("product") || "").replace(/\D/g, "");
  const playlist = (params.get("playlist") || "").trim().toLowerCase().slice(0, 80);
  const limit = Math.min(Math.max(Number(params.get("limit")) || 12, 1), 30);

  const shows = await db.show.findMany({
    where: {
      shop,
      ...publishedNow(),
      playbackUrl: { not: null },
      ...(product
        ? { products: { some: { productId: `gid://shopify/Product/${product}` } } }
        : {}),
      ...(playlist ? { playlists: { some: { playlist: { handle: playlist } } } } : {}),
    },
    orderBy: storefrontOrder,
    take: limit,
    include: { products: { orderBy: { position: "asc" } } },
  });

  return json({ videos: shows.map(publicShow) });
};
