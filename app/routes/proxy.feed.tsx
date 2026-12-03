import type { LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { publicShow } from "../lib/shows.server";
import { json, proxyShop } from "../lib/proxy.server";

// GET /apps/stagecart/feed?product=<numeric product id>&limit=12
// Published videos, newest first, for the video feed block. With `product`,
// only videos that feature that product (for product pages).
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const shop = await proxyShop(request);
  const params = new URL(request.url).searchParams;
  const product = (params.get("product") || "").replace(/\D/g, "");
  const limit = Math.min(Math.max(Number(params.get("limit")) || 12, 1), 30);

  const shows = await db.show.findMany({
    where: {
      shop,
      status: "published",
      playbackUrl: { not: null },
      ...(product
        ? { products: { some: { productId: `gid://shopify/Product/${product}` } } }
        : {}),
    },
    orderBy: { startedAt: "desc" },
    take: limit,
    include: { products: { orderBy: { position: "asc" } } },
  });

  return json({ videos: shows.map(publicShow) });
};
