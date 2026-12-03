import { useEffect, useState, type FormEvent } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { redirect, useFetcher, useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { deleteStream } from "../lib/streaming.server";
import { productStats, statsForShows } from "../lib/shows.server";
import { checkVideoUrl, type ShopVideo } from "../lib/video.server";
import { StatusBadge } from "../components/LocalTime";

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
    const title = str(form.get("title")).trim();
    if (!title) return { error: "Give the video a title." };
    try {
      const show = await db.show.create({
        data: {
          shop: session.shop,
          title,
          description: str(form.get("description")).trim(),
          provider: "video",
          status: "draft",
        },
      });
      return redirect(`/app/shows/${show.id}`);
    } catch (err) {
      console.error("Could not save video", err);
      return { error: "Couldn't save. Check the database connection." };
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
  intent,
  title,
  description,
  submitLabel,
}: {
  intent: "create" | "save";
  title: string;
  description: string;
  submitLabel: string;
}) {
  const fetcher = useFetcher<typeof action>();

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fetcher.submit(
      {
        intent,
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
            {submitLabel}
          </s-button>
        </s-stack>
      </s-stack>
    </form>
  );
}

export default function ShowPage() {
  const data = useLoaderData<typeof loader>();
  const navigate = useNavigate();

  if (data.isNew) {
    return (
      <s-page heading="New shoppable video" inlineSize="small">
        <s-link slot="breadcrumb-actions" href="/app">Videos</s-link>
        <s-section>
          <DetailsForm
            intent="create"
            title=""
            description=""
            submitLabel="Continue"
          />
        </s-section>
        <s-section heading="What happens next">
          <s-paragraph>
            Choose the video, attach the products shoppers can buy, then
            publish it to your store.
          </s-paragraph>
          <s-button variant="tertiary" onClick={() => navigate("/app")}>
            Cancel
          </s-button>
        </s-section>
      </s-page>
    );
  }

  return <ExistingShow />;
}

type VideosResponse = {
  videos: ShopVideo[];
  nextCursor: string | null;
  error?: string;
};

function VideoSection({
  videoUrl,
  posterUrl,
  run,
  busy,
}: {
  videoUrl: string | null;
  posterUrl: string | null;
  run: (intent: string, extra?: Record<string, string>) => void;
  busy: boolean;
}) {
  const library = useFetcher<VideosResponse>();
  const [browsing, setBrowsing] = useState(!videoUrl);
  const [link, setLink] = useState("");
  const [videos, setVideos] = useState<ShopVideo[]>([]);

  useEffect(() => {
    if (browsing && library.state === "idle" && !library.data) {
      library.load("/app/videos");
    }
  }, [browsing, library]);

  useEffect(() => {
    if (!library.data) return;
    const page = library.data.videos;
    setVideos((prev) => {
      const seen = new Set(prev.map((v) => v.id));
      return [...prev, ...page.filter((v) => !seen.has(v.id))];
    });
  }, [library.data]);

  const loadingLibrary = library.state !== "idle";

  return (
    <s-section heading="Video">
      <s-stack gap="base">
        {videoUrl ? (
          // Merchant preview of their own upload; captions come from the file, if any.
          // eslint-disable-next-line jsx-a11y/media-has-caption
          <video
            key={videoUrl}
            src={videoUrl}
            poster={posterUrl ?? undefined}
            controls
            preload="metadata"
            playsInline
            style={{
              width: "100%",
              maxHeight: 420,
              borderRadius: 8,
              background: "#000",
            }}
          />
        ) : (
          <s-box padding="base" background="subdued" borderRadius="base">
            <s-text>No video yet. Choose one below.</s-text>
          </s-box>
        )}

        {videoUrl && !browsing && (
          <s-stack direction="inline">
            <s-button onClick={() => setBrowsing(true)}>Change video</s-button>
          </s-stack>
        )}

        {browsing && (
          <s-stack gap="base">
            <s-stack gap="small-200">
              <s-heading>From your Shopify files</s-heading>
              <s-paragraph color="subdued">
                Upload videos in <s-link href="shopify://admin/content/files" target="_blank">Content › Files</s-link>, then pick one here.
              </s-paragraph>
            </s-stack>

            {library.data?.error && (
              <s-banner tone="warning">{library.data.error}</s-banner>
            )}

            {videos.length > 0 ? (
              <s-grid gridTemplateColumns="repeat(auto-fill, minmax(160px, 1fr))" gap="base">
                {videos.map((v) => (
                  <s-box key={v.id} border="base" borderRadius="base" padding="small-200">
                    <s-stack gap="small-200">
                      {v.posterUrl ? (
                        <img
                          src={v.posterUrl}
                          alt=""
                          style={{ width: "100%", aspectRatio: "16 / 9", objectFit: "cover", borderRadius: 6, background: "#eee" }}
                        />
                      ) : (
                        <s-box background="subdued" borderRadius="base" minBlockSize="80px" />
                      )}
                      <s-text>{v.name}</s-text>
                      {v.durationSeconds !== null && (
                        <s-text color="subdued">{formatDuration(v.durationSeconds)}</s-text>
                      )}
                      <s-button
                        variant={v.url === videoUrl ? "secondary" : "primary"}
                        disabled={busy || v.url === videoUrl}
                        onClick={() => {
                          run("video", { videoUrl: v.url, posterUrl: v.posterUrl ?? "" });
                          setBrowsing(false);
                        }}
                      >
                        {v.url === videoUrl ? "Selected" : "Use this video"}
                      </s-button>
                    </s-stack>
                  </s-box>
                ))}
              </s-grid>
            ) : loadingLibrary ? (
              <s-spinner accessibilityLabel="Loading videos" />
            ) : (
              !library.data?.error && (
                <s-box padding="base" background="subdued" borderRadius="base">
                  <s-text>No videos in your Shopify files yet.</s-text>
                </s-box>
              )
            )}

            {library.data?.nextCursor && (
              <s-stack direction="inline">
                <s-button
                  onClick={() =>
                    library.load(`/app/videos?after=${encodeURIComponent(library.data!.nextCursor!)}`)
                  }
                  {...(loadingLibrary ? { loading: true } : {})}
                >
                  Load more
                </s-button>
              </s-stack>
            )}

            <s-divider />

            <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="end">
              <s-url-field
                label="Or paste a video link"
                name="videoUrl"
                value={link}
                placeholder="https://…/video.mp4"
                details="A direct link to an .mp4 or .m3u8 file. YouTube and Vimeo page links won't play."
                onInput={(e: Event) => setLink((e.currentTarget as HTMLInputElement).value)}
              />
              <s-button
                disabled={!link.trim() || busy}
                onClick={() => {
                  run("video", { videoUrl: link.trim(), posterUrl: "" });
                  setLink("");
                  setBrowsing(false);
                }}
              >
                Use link
              </s-button>
            </s-grid>

            {videoUrl && (
              <s-stack direction="inline">
                <s-button variant="tertiary" onClick={() => setBrowsing(false)}>
                  Cancel
                </s-button>
              </s-stack>
            )}
          </s-stack>
        )}
      </s-stack>
    </s-section>
  );
}

function formatDuration(total: number) {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function ExistingShow() {
  const data = useLoaderData<typeof loader>();
  if (data.isNew) throw new Error("unreachable");
  const { show, products, messages, stats } = data;

  const shopify = useAppBridge();
  const fetcher = useFetcher<typeof action>();
  const [hostMessage, setHostMessage] = useState("");

  const busy = fetcher.state !== "idle";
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

  const confirmDelete = () => {
    if (window.confirm("Delete this video, its comments and its stats? This can't be undone.")) {
      run("delete");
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
      <s-button slot="secondary-actions" tone="critical" onClick={confirmDelete}>
        Delete video
      </s-button>

      {!isVideo && (
        <s-banner tone="warning" heading="Live show">
          This was created as a live stream, which isn&apos;t available in this
          version. Choose a video below to turn it into a shoppable video.
        </s-banner>
      )}

      <s-section heading="Status">
        <s-stack gap="base">
          <s-stack direction="inline" gap="base" alignItems="center">
            <StatusBadge status={show.status} />
            <s-text color="subdued">
              {published
                ? "Shoppers can watch and shop this video on your store."
                : show.videoUrl
                  ? "Only you can see this. Publish it to show it on your store."
                  : "Choose a video, then publish."}
            </s-text>
          </s-stack>
          <s-grid gridTemplateColumns="1fr 1fr 1fr" gap="base">
            <Metric label="Viewers" value={stats.views} />
            <Metric label="Product clicks" value={stats.clicks} />
            <Metric label="Add to carts" value={stats.addToCarts} />
          </s-grid>
        </s-stack>
      </s-section>

      <VideoSection
        videoUrl={show.videoUrl}
        posterUrl={show.posterUrl}
        run={run}
        busy={busy}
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
        <DetailsForm
          intent="save"
          title={show.title}
          description={show.description}
          submitLabel="Save"
        />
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
