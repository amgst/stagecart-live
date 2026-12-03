import type { LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import {
  liveViewerCount,
  loadShowForStorefront,
  PUBLIC_STATUSES,
  publicShow,
} from "../lib/shows.server";
import { clean, json, proxyShop } from "../lib/proxy.server";

// GET /apps/stagecart/sync?showId=..&sid=..  Polled by the player every few seconds.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const shop = await proxyShop(request);
  const params = new URL(request.url).searchParams;
  const showId = clean(params.get("showId"), 40);
  const sid = clean(params.get("sid"), 64);
  const show = await loadShowForStorefront(shop, showId);
  if (!show || !PUBLIC_STATUSES.includes(show.status)) {
    return json({ error: "Not found" }, 404);
  }

  if (show.status === "live" && sid) {
    await db.viewerPresence.upsert({
      where: { showId_sessionId: { showId: show.id, sessionId: sid } },
      create: { showId: show.id, sessionId: sid },
      update: { lastSeen: new Date() },
    });
  }

  const messages = await db.chatMessage.findMany({
    where: { showId: show.id, hidden: false },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const pub = publicShow(show);

  return json({
    status: pub.status,
    playbackUrl: pub.playbackUrl,
    pinnedProductId: pub.pinnedProductId,
    viewers: show.status === "live" ? await liveViewerCount(show.id) : 0,
    messages: messages.reverse().map((m) => ({
      id: m.id,
      name: m.name,
      body: m.body,
      host: m.fromHost,
      at: m.createdAt.toISOString(),
    })),
  });
};
