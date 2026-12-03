import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { listShopVideos } from "../lib/video.server";

// GET /app/library?after=<cursor>[&hidden=1]  Videos uploaded to Shopify Files,
// for the video picker. Videos the merchant hid are left out, unless hidden=1,
// which lists only those.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const params = new URL(request.url).searchParams;
  const showHidden = params.get("hidden") === "1";
  try {
    const [page, hidden] = await Promise.all([
      listShopVideos(admin.graphql, params.get("after")),
      db.hiddenFile.findMany({ where: { shop: session.shop }, select: { fileId: true } }),
    ]);
    const hiddenIds = new Set(hidden.map((h) => h.fileId));
    return {
      videos: page.videos.filter((v) => hiddenIds.has(v.id) === showHidden),
      nextCursor: page.nextCursor,
      hiddenCount: hiddenIds.size,
    };
  } catch (err) {
    console.error("Could not list Shopify videos", err);
    return {
      videos: [],
      nextCursor: null,
      hiddenCount: 0,
      error:
        "Couldn't load your Shopify videos. If you just updated the app, reopen it to approve file access.",
    };
  }
};

// POST /app/library  { intent: "hide" | "unhide", fileId }  Hides a video from the picker.
// The file itself stays in Shopify.
export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const fileId = String(form.get("fileId") ?? "");
  if (!fileId.startsWith("gid://shopify/")) return { error: "Unknown file" };
  const key = { shop_fileId: { shop: session.shop, fileId } };
  if (form.get("intent") === "unhide") {
    await db.hiddenFile.deleteMany({ where: { shop: session.shop, fileId } });
    return { ok: "Video shown again" };
  }
  await db.hiddenFile.upsert({ where: key, create: { shop: session.shop, fileId }, update: {} });
  return { ok: "Video hidden" };
};
