import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { listShopVideos } from "../lib/video.server";

// GET /app/videos?after=<cursor>  Videos uploaded to Shopify Files, for the video picker.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const after = new URL(request.url).searchParams.get("after");
  try {
    return await listShopVideos(admin.graphql, after);
  } catch (err) {
    console.error("Could not list Shopify videos", err);
    return {
      videos: [],
      nextCursor: null,
      error:
        "Couldn't load your Shopify videos. If you just updated the app, reopen it to approve file access.",
    };
  }
};
