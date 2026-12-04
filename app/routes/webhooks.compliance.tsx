import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

// Mandatory privacy webhooks: customers/data_request, customers/redact, shop/redact.
// authenticate.webhook verifies the HMAC and answers 401 if it doesn't match.
//
// Stagecart keeps no data tied to a Shopify customer: shopper comments carry only
// the display name typed into the chat, and events use a random browser id. So
// there is nothing to export or erase for one customer. shop/redact, sent 48 hours
// after uninstall, deletes everything the app stored for the shop.
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);

  if (topic === "SHOP_REDACT") {
    // Deleting shows cascades to products, comments, events, viewers and playlist links.
    await db.$transaction([
      db.show.deleteMany({ where: { shop } }),
      db.playlist.deleteMany({ where: { shop } }),
      db.hiddenFile.deleteMany({ where: { shop } }),
      db.session.deleteMany({ where: { shop } }),
    ]);
  }

  return new Response();
};
