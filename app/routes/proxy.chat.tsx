import type { ActionFunctionArgs } from "react-router";
import db from "../db.server";
import { clean, json, proxyShop, readBody } from "../lib/proxy.server";
import { chatOpen } from "../lib/shows.server";

const lastPost = new Map<string, number>();

// POST /apps/stagecart/chat  { showId, sid, name, body }
export const action = async ({ request }: ActionFunctionArgs) => {
  const shop = await proxyShop(request);
  const body = await readBody(request);
  const showId = clean(body.showId, 40);
  const sid = clean(body.sid, 64);
  const name = clean(body.name, 30) || "Guest";
  const text = clean(body.body, 300);
  if (!text || !sid) return json({ error: "Message is empty" }, 400);

  const show = await db.show.findFirst({ where: { id: showId, shop } });
  if (!show) return json({ error: "Not found" }, 404);
  if (!chatOpen(show.status)) return json({ error: "Chat is closed" }, 409);

  const now = Date.now();
  if (now - (lastPost.get(sid) ?? 0) < 2000) {
    return json({ error: "Slow down a little" }, 429);
  }
  lastPost.set(sid, now);
  if (lastPost.size > 10_000) lastPost.clear();

  const msg = await db.chatMessage.create({
    data: { showId: show.id, name, body: text },
  });
  return json({ id: msg.id });
};
