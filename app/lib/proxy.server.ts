import { authenticate } from "../shopify.server";

/** Verifies the app proxy signature and returns the shop domain. */
export async function proxyShop(request: Request) {
  const { session } = await authenticate.public.appProxy(request);
  if (!session) throw json({ error: "App not installed" }, 401);
  return session.shop;
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

/** Reads a JSON or form body from a storefront POST. */
export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const type = request.headers.get("content-type") || "";
  if (type.includes("application/json")) {
    try {
      return (await request.json()) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  const form = await request.formData();
  return Object.fromEntries(form.entries());
}

export const clean = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
