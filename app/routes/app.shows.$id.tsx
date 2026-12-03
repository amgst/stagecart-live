import { useEffect, useState, type FormEvent } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { redirect, useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { deleteStream } from "../lib/streaming.server";
import { productStats, statsForShows } from "../lib/shows.server";
import { checkVideoUrl, titleFromName } from "../lib/video.server";
import { StatusBadge } from "../components/LocalTime";
import { VideoPicker, type PickedVideo } from "../components/VideoPicker";
import { DeleteVideoModal, DELETE_MODAL_ID } from "../components/DeleteVideoModal";

type PickedProduct = {
  id: string;
  handle: string;
  title: string;
  imageUrl: string | null;
  price: string | null;
};

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  if (params.id === "new") return { isNew: true as const };

  const show = await db.show.findFirst({
    where: { id: params.id, shop: session.shop },
    include: {
      products: { orderBy: { position: "asc" } },
      messages: { orderBy: { createdAt: "desc" }, take: 50 },
    },
  });
  if (!show) throw new Response("Video not found", { status: 404 });

  const [stats, perProduct] = await Promise.all([
    statsForShows([show.id]),
    productStats(show.id),
  ]);

  return {
    isNew: false as const,
    show: {
      id: show.id,
      title: show.title,
      description: show.description,
      status: show.status,
      provider: show.provider,
      videoUrl: show.playbackUrl,
      posterUrl: show.posterUrl,
      pinnedProductId: show.pinnedProductId,
    },
    products: show.products.map((p) => ({
      id: p.productId,
      handle: p.handle,
      title: p.title,
      imageUrl: p.imageUrl,
      price: p.price,
      clicks: perProduct[p.productId]?.clicks ?? 0,
      addToCarts: perProduct[p.productId]?.addToCarts ?? 0,
    })),
    messages: show.messages.map((m) => ({
      id: m.id,
      name: m.name,
      body: m.body,
      fromHost: m.fromHost,
      hidden: m.hidden,
    })),
    stats: stats[show.id],
  };
};

const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : "");

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = str(form.get("intent"));

  if (params.id === "new") {
    if (intent !== "create") throw new Response("Bad request", { status: 400 });
    const checked = checkVideoUrl(str(form.get("videoUrl")));
    if ("error" in checked) return { error: checked.error };
    const poster = str(form.get("posterUrl"));
    try {
      const show = await db.show.create({
        data: {
          shop: session.shop,
          title: titleFromName(str(form.get("name")) || checked.url),
          provider: "video",
          status: "draft",
          playbackUrl: checked.url,
          posterUrl: poster.startsWith("https://") ? poster : null,
        },
      });
      return redirect(`/app/shows/${show.id}`);
    } catch (err) {
      console.error("Could not save video", err);
      return { error: "Couldn't save the video. Please try again." };
    }
  }

  const show = await db.show.findFirst({
    where: { id: params.id, shop: session.shop },
  });
  if (!show) throw new Response("Video not found", { status: 404 });
  const where = { id: show.id };

  switch (intent) {
    case "save": {
      const title = str(form.get("title")).trim();
      if (!title) return { error: "Give the video a title." };
      await db.show.update({
        where,
        data: { title, description: str(form.get("description")).trim() },
      });
      return { ok: "Saved" };
    }
    case "video": {
      const checked = checkVideoUrl(str(form.get("videoUrl")));
      if ("error" in checked) return { error: checked.error };
      const poster = str(form.get("posterUrl"));
      await db.show.update({
        where,
        data: {
          provider: "video",
          playbackUrl: checked.url,
          posterUrl: poster.startsWith("https://") ? poster : null,
        },
      });
      return { ok: "Video updated" };
    }
    case "publish": {
      if (!show.playbackUrl) return { error: "Add a video before publishing." };
      await db.show.update({
        where,
        data: { status: "published", startedAt: show.startedAt ?? new Date() },
      });
      return { ok: "Published to your store" };
    }
    case "unpublish": {
      await db.show.update({ where, data: { status: "draft" } });
      return { ok: "Hidden from your store" };
    }
    case "products": {
      const picked = JSON.parse(str(form.get("products")) || "[]") as PickedProduct[];
      const ids = picked.map((p) => p.id);
      await db.$transaction([
        db.showProduct.deleteMany({
          where: { showId: show.id, productId: { notIn: ids } },
        }),
        ...picked.map((p, position) =>
          db.showProduct.upsert({
            where: { showId_productId: { showId: show.id, productId: p.id } },
            create: { showId: show.id, productId: p.id, handle: p.handle, title: p.title, imageUrl: p.imageUrl, price: p.price, position },
            update: { handle: p.handle, title: p.title, imageUrl: p.imageUrl, price: p.price, position },
          }),
        ),
      ]);
      if (show.pinnedProductId && !ids.includes(show.pinnedProductId)) {
        await db.show.update({ where, data: { pinnedProductId: null } });
      }
      return { ok: "Products updated" };
    }
    case "remove": {
      const productId = str(form.get("productId"));
      await db.showProduct.deleteMany({ where: { showId: show.id, productId } });
      if (show.pinnedProductId === productId) {
        await db.show.update({ where, data: { pinnedProductId: null } });
      }
      return { ok: "Product removed" };
    }
    case "pin": {
      const productId = str(form.get("productId")) || null;
      await db.show.update({ where, data: { pinnedProductId: productId } });
      return { ok: productId ? "Product featured on the video" : "Product unfeatured" };
    }
    case "hostMessage": {
      const body = str(form.get("body")).trim().slice(0, 300);
      if (body) {
        await db.chatMessage.create({
          data: { showId: show.id, name: "Host", body, fromHost: true },
        });
      }
      return { ok: "Comment posted" };
    }
    case "hide": {
      const id = str(form.get("messageId"));
      const msg = await db.chatMessage.findFirst({ where: { id, showId: show.id } });
      if (msg) {
        await db.chatMessage.update({ where: { id }, data: { hidden: !msg.hidden } });
      }
      return { ok: msg?.hidden ? "Comment restored" : "Comment hidden" };
    }
    case "delete": {
      await deleteStream(show.provider, show.providerStreamId);
      await db.show.delete({ where });
      return redirect("/app");
    }
  }
  throw new Response("Unknown intent", { status: 400 });
};

function DetailsForm({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  const fetcher = useFetcher<typeof action>();

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fetcher.submit(
      {
        intent: "save",
        title: str(fd.get("title")),
        description: str(fd.get("description")),
      },
      { method: "post" },
    );
  };

  const error = fetcher.data && "error" in fetcher.data ? fetcher.data.error : null;

  return (
    <form onSubmit={onSubmit}>
      <s-stack gap="base">
        {error && <s-banner tone="critical">{error}</s-banner>}
        <s-text-field label="Title" name="title" value={title} required />
        <s-text-area
          label="Description"
          name="description"
          value={description}
          rows={3}
          details="Shown to shoppers under the video."
        />
        <s-stack direction="inline" gap="base">
          <s-button
            type="submit"
            variant="primary"
            {...(fetcher.state !== "idle" ? { loading: true } : {})}
          >
            Save
          </s-button>
        </s-stack>
      </s-stack>
    </form>
  );
}

export default function ShowPage() {
  const data = useLoaderData<typeof loader>();
  return data.isNew ? <NewVideo /> : <ExistingShow />;
}

/** Step 1: pick the video. Stagecart names it from the file and opens it. */
function NewVideo() {
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const pending =
    fetcher.state !== "idle" ? str(fetcher.formData?.get("videoUrl") ?? null) : null;

  useEffect(() => {
    const d = fetcher.data;
    if (d && "error" in d && d.error) shopify.toast.show(d.error, { isError: true });
  }, [fetcher.data, shopify]);

  const pick = (video: PickedVideo) =>
    fetcher.submit(
      { intent: "create", videoUrl: video.url, posterUrl: video.posterUrl, name: video.name },
      { method: "post" },
    );

  return (
    <s-page heading="Add video" inlineSize="large">
      <s-link slot="breadcrumb-actions" href="/app">Videos</s-link>
      <s-section>
        <s-stack gap="large">
          <s-paragraph color="subdued">
            Choose a video to make shoppable. Next you&apos;ll add the products
            it shows and publish it. You can rename it any time.
          </s-paragraph>
          <VideoPicker onPick={pick} pendingUrl={pending || null} />
        </s-stack>
      </s-section>
    </s-page>
  );
}

function VideoSection({
  videoUrl,
  posterUrl,
  onPick,
  pendingUrl,
}: {
  videoUrl: string | null;
  posterUrl: string | null;
  onPick: (video: PickedVideo) => void;
  pendingUrl: string | null;
}) {
  const [changing, setChanging] = useState(false);

  // Close the picker once the new video is saved.
  useEffect(() => {
    setChanging(false);
  }, [videoUrl]);

  return (
    <s-section heading="Video">
      <s-stack gap="base">
        {changing || !videoUrl ? (
          <>
            <VideoPicker onPick={onPick} currentUrl={videoUrl} pendingUrl={pendingUrl} />
            {videoUrl && (
              <s-stack direction="inline">
                <s-button variant="tertiary" onClick={() => setChanging(false)}>
                  Cancel
                </s-button>
              </s-stack>
            )}
          </>
        ) : (
          <>
            {/* Merchant preview of their own upload; captions come from the file, if any. */}
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            <video
              key={videoUrl}
              src={videoUrl}
              poster={posterUrl ?? undefined}
              controls
              preload="metadata"
              playsInline
              style={{ width: "100%", maxHeight: 460, borderRadius: 8, background: "#000" }}
            />
            <s-stack direction="inline">
              <s-button onClick={() => setChanging(true)}>Change video</s-button>
            </s-stack>
          </>
        )}
      </s-stack>
    </s-section>
  );
}

function ExistingShow() {
  const data = useLoaderData<typeof loader>();
  if (data.isNew) throw new Error("unreachable");
  const { show, products, messages, stats } = data;

  const shopify = useAppBridge();
  const fetcher = useFetcher<typeof action>();
  const [hostMessage, setHostMessage] = useState("");

  const busy = fetcher.state !== "idle";
  const savingVideoUrl =
    busy && fetcher.formData?.get("intent") === "video"
      ? str(fetcher.formData.get("videoUrl"))
      : null;
  const run = (intent: string, extra: Record<string, string> = {}) =>
    fetcher.submit({ intent, ...extra }, { method: "post" });

  useEffect(() => {
    const d = fetcher.data;
    if (d && "ok" in d && d.ok) shopify.toast.show(d.ok);
    if (d && "error" in d && d.error) shopify.toast.show(d.error, { isError: true });
  }, [fetcher.data, shopify]);

  const pickProducts = async () => {
    const selection = await shopify.resourcePicker({
      type: "product",
      multiple: true,
      action: "select",
      selectionIds: products.map((p) => ({ id: p.id })),
    });
    if (!selection) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const picked: PickedProduct[] = (selection as any[]).map((p) => ({
      id: p.id,
      handle: p.handle,
      title: p.title,
      imageUrl: p.images?.[0]?.originalSrc ?? p.images?.[0]?.url ?? null,
      price: p.variants?.[0]?.price ?? null,
    }));
    fetcher.submit(
      { intent: "products", products: JSON.stringify(picked) },
      { method: "post" },
    );
  };

  const copy = async (value: string | null) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      shopify.toast.show("Copied");
    } catch {
      shopify.toast.show("Copy failed; select the text instead", { isError: true });
    }
  };

  const published = show.status === "published";
  const isVideo = show.provider === "video";

  return (
    <s-page heading={show.title}>
      <s-link slot="breadcrumb-actions" href="/app">Videos</s-link>
      {isVideo && !published && (
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={() => run("publish")}
          disabled={busy || !show.videoUrl}
        >
          Publish
        </s-button>
      )}
      {isVideo && published && (
        <s-button slot="primary-action" onClick={() => run("unpublish")} disabled={busy}>
          Unpublish
        </s-button>
      )}
      <s-button
        slot="secondary-actions"
        tone="critical"
        commandFor={DELETE_MODAL_ID}
        command="--show"
      >
        Delete video
      </s-button>
      <DeleteVideoModal video={{ id: show.id, title: show.title }} />

      {!isVideo && (
        <s-banner tone="warning" heading="Live show">
          This was created as a live stream, which isn&apos;t available in this
          version. Choose a video below to turn it into a shoppable video.
        </s-banner>
      )}

      {published ? (
        <s-section heading="Results">
          <s-stack gap="base">
            <s-text color="subdued">
              <StatusBadge status={show.status} /> Shoppers can watch and shop
              this video on your store.
            </s-text>
            <s-grid gridTemplateColumns="1fr 1fr 1fr" gap="base">
              <Metric label="Viewers" value={stats.views} />
              <Metric label="Product clicks" value={stats.clicks} />
              <Metric label="Add to carts" value={stats.addToCarts} />
            </s-grid>
          </s-stack>
        </s-section>
      ) : (
        <s-section heading="Get it ready to sell">
          <s-stack gap="small">
            <Step done={Boolean(show.videoUrl)} label="Choose the video" />
            <Step
              done={products.length > 0}
              label="Add the products shoppers can buy"
              action={
                products.length === 0 ? (
                  <s-button onClick={pickProducts} icon="product">Add products</s-button>
                ) : undefined
              }
            />
            <Step
              done={false}
              label="Publish it to your store"
              action={
                <s-button
                  variant="primary"
                  onClick={() => run("publish")}
                  disabled={busy || !show.videoUrl}
                >
                  Publish
                </s-button>
              }
            />
          </s-stack>
        </s-section>
      )}

      <VideoSection
        videoUrl={show.videoUrl}
        posterUrl={show.posterUrl}
        onPick={(video) => run("video", { videoUrl: video.url, posterUrl: video.posterUrl })}
        pendingUrl={savingVideoUrl}
      />

      <s-section heading="Products">
        <s-stack gap="base">
          <s-paragraph color="subdued">
            Shoppers see these under the video. Feature one to show it on top of the video with an Add to cart button.
          </s-paragraph>
          {products.length === 0 ? (
            <s-box padding="base" background="subdued" borderRadius="base">
              <s-text>No products yet.</s-text>
            </s-box>
          ) : (
            <s-table>
              <s-table-header-row>
                <s-table-header listSlot="primary">Product</s-table-header>
                <s-table-header format="numeric">Clicks</s-table-header>
                <s-table-header format="numeric">Add to carts</s-table-header>
                <s-table-header>Actions</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {products.map((p) => {
                  const pinned = show.pinnedProductId === p.id;
                  return (
                    <s-table-row key={p.id}>
                      <s-table-cell>
                        <s-stack direction="inline" gap="small" alignItems="center">
                          <s-thumbnail src={p.imageUrl ?? undefined} alt={p.title} size="small" />
                          <s-text>{p.title}</s-text>
                          {pinned && <s-badge tone="success">Featured</s-badge>}
                        </s-stack>
                      </s-table-cell>
                      <s-table-cell>{p.clicks}</s-table-cell>
                      <s-table-cell>{p.addToCarts}</s-table-cell>
                      <s-table-cell>
                        <s-stack direction="inline" gap="small">
                          <s-button
                            variant="secondary"
                            onClick={() => run("pin", { productId: pinned ? "" : p.id })}
                          >
                            {pinned ? "Unfeature" : "Feature"}
                          </s-button>
                          <s-button
                            variant="tertiary"
                            tone="critical"
                            onClick={() => run("remove", { productId: p.id })}
                          >
                            Remove
                          </s-button>
                        </s-stack>
                      </s-table-cell>
                    </s-table-row>
                  );
                })}
              </s-table-body>
            </s-table>
          )}
          <s-stack direction="inline">
            <s-button onClick={pickProducts} icon="product">
              {products.length ? "Add or remove products" : "Add products"}
            </s-button>
          </s-stack>
        </s-stack>
      </s-section>

      <s-section heading="Comments">
        <s-stack gap="base">
          <s-paragraph color="subdued">
            Shoppers can comment while the video is published. Hide any comment you don&apos;t want shown.
          </s-paragraph>
          <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="end">
            <s-text-field
              label="Reply as the store"
              name="body"
              value={hostMessage}
              maxLength={300}
              onInput={(e: Event) => setHostMessage((e.currentTarget as HTMLInputElement).value)}
            />
            <s-button
              onClick={() => {
                run("hostMessage", { body: hostMessage });
                setHostMessage("");
              }}
              disabled={!hostMessage.trim()}
            >
              Post
            </s-button>
          </s-grid>
          {messages.length === 0 ? (
            <s-text color="subdued">No comments yet.</s-text>
          ) : (
            <s-stack gap="small-200">
              {messages.map((m) => (
                <s-box key={m.id} padding="small" background={m.fromHost ? "subdued" : "transparent"} borderRadius="base">
                  <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="center">
                    <s-text color={m.hidden ? "subdued" : "base"}>
                      <s-text type="strong">{m.name}</s-text>: {m.hidden ? "(hidden) " : ""}
                      {m.body}
                    </s-text>
                    <s-button variant="tertiary" onClick={() => run("hide", { messageId: m.id })}>
                      {m.hidden ? "Show" : "Hide"}
                    </s-button>
                  </s-grid>
                </s-box>
              ))}
            </s-stack>
          )}
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Details">
        <DetailsForm title={show.title} description={show.description} />
      </s-section>

      <s-section slot="aside" heading="Show on your store">
        <s-stack gap="base">
          <s-paragraph color="subdued">
            Published videos appear in the Shoppable video feed block automatically. The single-video block shows the newest one; to show this one instead, paste its ID into that block&apos;s Video ID setting.
          </s-paragraph>
          <s-text-field label="Video ID" value={show.id} readOnly />
          <s-button variant="tertiary" onClick={() => copy(show.id)}>Copy video ID</s-button>
        </s-stack>
      </s-section>
    </s-page>
  );
}

function Step({
  done,
  label,
  action,
}: {
  done: boolean;
  label: string;
  action?: JSX.Element;
}) {
  return (
    <s-grid gridTemplateColumns="auto 1fr auto" gap="small" alignItems="center">
      <s-icon type={done ? "check-circle-filled" : "circle"} tone={done ? "success" : "neutral"} />
      <s-text color={done ? "subdued" : "base"}>{label}</s-text>
      {action ?? <span />}
    </s-grid>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <s-box padding="base" background="subdued" borderRadius="base">
      <s-stack gap="small-200">
        <s-text color="subdued">{label}</s-text>
        <s-heading>{value.toLocaleString()}</s-heading>
      </s-stack>
    </s-box>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
