import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { listShopImages } from "../lib/video.server";

// GET /app/images?after=<cursor>  Images in Shopify Files, for choosing a cover.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const after = new URL(request.url).searchParams.get("after");
  try {
    return await listShopImages(admin.graphql, after);
  } catch (err) {
    console.error("Could not list Shopify images", err);
    return { images: [], nextCursor: null, error: "Couldn't load your Shopify images." };
  }
};
