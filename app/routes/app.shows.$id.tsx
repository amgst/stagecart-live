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
import { displayStatus, productStats, statsForShows } from "../lib/shows.server";
import { checkVideoUrl, titleFromName } from "../lib/video.server";
import { LocalTime, StatusBadge } from "../components/LocalTime";
import { ImagePicker } from "../components/ImagePicker";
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
      playlists: { select: { playlistId: true } },
    },
  });
  if (!show) throw new Response("Video not found", { status: 404 });

  const [stats, perProduct, playlists] = await Promise.all([
    statsForShows([show.id]),
    productStats(show.id),
    db.playlist.findMany({
      where: { shop: session.shop },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  return {
    isNew: false as const,
    show: {
      id: show.id,
      title: show.title,
      description: show.description,
      status: displayStatus(show),
      publishAt: show.publishAt?.toISOString() ?? null,
      provider: show.provider,
      videoUrl: show.playbackUrl,
      posterUrl: show.posterUrl,
      coverUrl: show.coverUrl,
      buttonText: show.buttonText,
      pinnedProductId: show.pinnedProductId,
    },
    playlists,
    playlistIds: show.playlists.map((p) => p.playlistId),
    products: show.products.map((p) => ({
      id: p.productId,
      handle: p.handle,
      title: p.title,
      imageUrl: p.imageUrl,
      price: p.price,
      showAt: p.showAt,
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
const httpsOrNull = (v: FormDataEntryValue | null) => {
  const s = str(v);
  return s.startsWith("https://") ? s : null;
};

/** The preview and adaptive-stream links sent with a picked video. Pasted links have neither. */
const extraSources = (form: FormData, url: string) => ({
  previewUrl: httpsOrNull(form.get("previewUrl")) ?? url,
  hlsUrl: httpsOrNull(form.get("hlsUrl")),
});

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
      // New videos go first in the storefront order.
      const first = await db.show.aggregate({
        where: { shop: session.shop },
        _min: { position: true },
      });
      const show = await db.show.create({
        data: {
          shop: session.shop,
          title: titleFromName(str(form.get("name")) || checked.url),
          provider: "video",
          status: "draft",
          playbackUrl: checked.url,
          ...extraSources(form, checked.url),
          posterUrl: poster.startsWith("https://") ? poster : null,
          position: (first._min.position ?? 1) - 1,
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
        data: {
          title: title.slice(0, 120),
          description: str(form.get("description")).trim(),
          buttonText: str(form.get("buttonText")).trim().slice(0, 24),
        },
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
          ...extraSources(form, checked.url),
          posterUrl: poster.startsWith("https://") ? poster : null,
        },
      });
      return { ok: "Video updated" };
    }
    case "publish": {
      if (!show.playbackUrl) return { error: "Add a video before publishing." };
      await db.show.update({
        where,
        data: { status: "published", publishAt: null, startedAt: show.startedAt ?? new Date() },
      });
      return { ok: "Published to your store" };
    }
    case "schedule": {
      if (!show.playbackUrl) return { error: "Add a video before scheduling." };
      const at = new Date(str(form.get("publishAt")));
      if (Number.isNaN(at.getTime())) return { error: "Choose a date and time." };
      if (at.getTime() < Date.now() + 60_000) return { error: "Choose a time in the future." };
      await db.show.update({
        where,
        data: { status: "published", publishAt: at, startedAt: at },
      });
      return { ok: "Scheduled" };
    }
    case "unpublish": {
      await db.show.update({ where, data: { status: "draft", publishAt: null } });
      return { ok: show.publishAt && show.publishAt > new Date() ? "Schedule canceled" : "Hidden from your store" };
    }
    case "cover": {
      const url = str(form.get("coverUrl"));
      await db.show.update({
        where,
        data: { coverUrl: url.startsWith("https://") ? url : null },
      });
      return { ok: url ? "Cover updated" : "Using the video's own cover" };
    }
    case "timing": {
      const productId = str(form.get("productId"));
      const raw = str(form.get("showAt"));
      const seconds = raw === "" ? null : Number(raw);
      if (seconds !== null && (!Number.isInteger(seconds) || seconds < 0 || seconds > 86_400)) {
        return { error: "Enter a time like 0:12" };
      }
      await db.showProduct.updateMany({
        where: { showId: show.id, productId },
        data: { showAt: seconds },
      });
      return { ok: seconds === null ? "Product shows for the whole video" : "Timing saved" };
    }
    case "playlists": {
      let ids: string[] = [];
      try {
        ids = (JSON.parse(str(form.get("playlistIds"))) as unknown[]).filter(
          (v): v is string => typeof v === "string",
        );
      } catch {
        return { error: "Couldn't read the playlists" };
      }
      const owned = await db.playlist.findMany({
        where: { shop: session.shop, id: { in: ids } },
        select: { id: true },
      });
      await db.$transaction([
        db.playlistShow.deleteMany({ where: { showId: show.id } }),
        db.playlistShow.createMany({
          data: owned.map((p) => ({ playlistId: p.id, showId: show.id })),
        }),
      ]);
      return { ok: "Playlists updated" };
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
      return redirect("/app/videos");
    }
  }
  throw new Response("Unknown intent", { status: 400 });
};

function DetailsForm({
  title,
  description,
  buttonText,
}: {
  title: string;
  description: string;
  buttonText: string;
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
        buttonText: str(fd.get("buttonText")),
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
        <s-text-field
          label="Button text"
          name="buttonText"
          value={buttonText}
          placeholder="Buy"
          maxLength={24}
          details="The label on the buy buttons, like “Shop now” or “Get yours”. Leave blank for the default."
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
      {
        intent: "create",
        videoUrl: video.url,
        previewUrl: video.previewUrl,
        hlsUrl: video.hlsUrl,
        posterUrl: video.posterUrl,
        name: video.name,
      },
      { method: "post" },
    );

  return (
    <s-page heading="Add video" inlineSize="large">
      <s-link slot="breadcrumb-actions" href="/app/videos">Videos</s-link>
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
  coverUrl,
  onPick,
  onCover,
  pendingUrl,
  pendingCover,
}: {
  videoUrl: string | null;
  posterUrl: string | null;
  coverUrl: string | null;
  onPick: (video: PickedVideo) => void;
  onCover: (url: string) => void;
  pendingUrl: string | null;
  pendingCover: string | null;
}) {
  const [changing, setChanging] = useState(false);
  const [choosingCover, setChoosingCover] = useState(false);
  const cover = coverUrl || posterUrl;

  // Close the pickers once the change is saved.
  useEffect(() => {
    setChanging(false);
  }, [videoUrl]);
  useEffect(() => {
    setChoosingCover(false);
  }, [coverUrl]);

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
              poster={cover ?? undefined}
              controls
              preload="metadata"
              playsInline
              style={{ width: "100%", maxHeight: 460, borderRadius: 8, background: "#000" }}
            />
            <s-stack direction="inline">
              <s-button onClick={() => setChanging(true)}>Change video</s-button>
            </s-stack>

            <s-divider />
            {choosingCover ? (
              <s-stack gap="base">
                <ImagePicker
                  onPick={onCover}
                  currentUrl={coverUrl}
                  pendingUrl={pendingCover}
                />
                <s-stack direction="inline">
                  <s-button variant="tertiary" onClick={() => setChoosingCover(false)}>
                    Cancel
                  </s-button>
                </s-stack>
              </s-stack>
            ) : (
              <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
                <s-thumbnail src={cover ?? undefined} alt="Cover image" size="small" />
                <s-stack gap="small-300">
                  <s-text type="strong">Cover image</s-text>
                  <s-text color="subdued">
                    {coverUrl
                      ? "Your own image, shown before the video plays."
                      : "The video's first frame, shown before it plays."}
                  </s-text>
                </s-stack>
                <s-stack direction="inline" gap="small">
                  {coverUrl && (
                    <s-button
                      variant="tertiary"
                      onClick={() => onCover("")}
                      {...(pendingCover === "" ? { loading: true } : {})}
                    >
                      Use video frame
                    </s-button>
                  )}
                  <s-button onClick={() => setChoosingCover(true)} icon="image">
                    Choose cover
                  </s-button>
                </s-stack>
              </s-grid>
            )}
          </>
        )}
      </s-stack>
    </s-section>
  );
}

function ExistingShow() {
  const data = useLoaderData<typeof loader>();
  if (data.isNew) throw new Error("unreachable");
  const { show, products, messages, stats, playlists, playlistIds } = data;

  const shopify = useAppBridge();
  const fetcher = useFetcher<typeof action>();
  const [hostMessage, setHostMessage] = useState("");

  const busy = fetcher.state !== "idle";
  const busyIntent = busy ? str(fetcher.formData?.get("intent") ?? null) : "";
  const savingVideoUrl =
    busyIntent === "video" ? str(fetcher.formData?.get("videoUrl") ?? null) : null;
  const savingCover =
    busyIntent === "cover" ? str(fetcher.formData?.get("coverUrl") ?? null) : null;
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
  const scheduled = show.status === "scheduled";
  const isVideo = show.provider === "video";

  return (
    <s-page heading={show.title}>
      <s-link slot="breadcrumb-actions" href="/app/videos">Videos</s-link>
      {isVideo && !published && (
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={() => run("publish")}
          disabled={busy || !show.videoUrl}
        >
          {scheduled ? "Publish now" : "Publish"}
        </s-button>
      )}
      {isVideo && published && (
        <s-button slot="primary-action" onClick={() => run("unpublish")} disabled={busy}>
          Unpublish
        </s-button>
      )}
      {isVideo && !published && (
        <s-button
          slot="secondary-actions"
          icon="calendar-time"
          commandFor={SCHEDULE_MODAL_ID}
          command="--show"
          disabled={!show.videoUrl}
        >
          {scheduled ? "Reschedule" : "Schedule"}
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
      <DeleteVideoModal videos={[{ id: show.id, title: show.title }]} redirectTo="/app/videos" />
      <ScheduleModal
        current={show.publishAt}
        onSchedule={(iso) => run("schedule", { publishAt: iso })}
      />

      {scheduled && (
        <s-banner tone="info" heading="Scheduled">
          <s-stack gap="small">
            <s-text>
              This video goes live on your store on <LocalTime iso={show.publishAt} />.
              Until then shoppers can&apos;t see it.
            </s-text>
            <s-stack direction="inline" gap="small">
              <s-button onClick={() => run("unpublish")} disabled={busy}>
                Cancel schedule
              </s-button>
            </s-stack>
          </s-stack>
        </s-banner>
      )}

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
      ) : scheduled ? null : (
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
                <s-stack direction="inline" gap="small">
                  <s-button
                    commandFor={SCHEDULE_MODAL_ID}
                    command="--show"
                    disabled={!show.videoUrl}
                  >
                    Schedule
                  </s-button>
                  <s-button
                    variant="primary"
                    onClick={() => run("publish")}
                    disabled={busy || !show.videoUrl}
                  >
                    Publish
                  </s-button>
                </s-stack>
              }
            />
          </s-stack>
        </s-section>
      )}

      <VideoSection
        videoUrl={show.videoUrl}
        posterUrl={show.posterUrl}
        coverUrl={show.coverUrl}
        onPick={(video) =>
          run("video", {
            videoUrl: video.url,
            previewUrl: video.previewUrl,
            hlsUrl: video.hlsUrl,
            posterUrl: video.posterUrl,
          })
        }
        onCover={(url) => run("cover", { coverUrl: url })}
        pendingUrl={savingVideoUrl}
        pendingCover={savingCover}
      />

      <s-section heading="Products">
        <s-stack gap="base">
          <s-paragraph color="subdued">
            Shoppers see these under the video. Set &ldquo;Appears at&rdquo; to pop a product up at the moment it&apos;s on screen, or leave it blank to show it the whole time. Feature one to show it on top of the single-video player.
          </s-paragraph>
          {products.length === 0 ? (
            <s-box padding="base" background="subdued" borderRadius="base">
              <s-text>No products yet.</s-text>
            </s-box>
          ) : (
            <s-table>
              <s-table-header-row>
                <s-table-header listSlot="primary">Product</s-table-header>
                <s-table-header>Appears at</s-table-header>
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
                      <s-table-cell>
                        <TimingField
                          productTitle={p.title}
                          showAt={p.showAt}
                          onSave={(seconds) =>
                            run("timing", {
                              productId: p.id,
                              showAt: seconds === null ? "" : String(seconds),
                            })
                          }
                        />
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
          title={show.title}
          description={show.description}
          buttonText={show.buttonText}
        />
      </s-section>

      <s-section slot="aside" heading="Playlists">
        {playlists.length === 0 ? (
          <s-stack gap="small">
            <s-paragraph color="subdued">
              Group videos into playlists to show different videos in different
              places on your store.
            </s-paragraph>
            <s-link href="/app/playlists">Create a playlist</s-link>
          </s-stack>
        ) : (
          <s-stack gap="small">
            <s-choice-list
              label="Playlists"
              labelAccessibilityVisibility="exclusive"
              multiple
              values={playlistIds}
              onChange={(e: Event) =>
                run("playlists", {
                  playlistIds: JSON.stringify(
                    (e.currentTarget as HTMLElement & { values: string[] }).values,
                  ),
                })
              }
            >
              {playlists.map((p) => (
                <s-choice key={p.id} value={p.id} selected={playlistIds.includes(p.id)}>
                  {p.name}
                </s-choice>
              ))}
            </s-choice-list>
            <s-link href="/app/playlists">Manage playlists</s-link>
          </s-stack>
        )}
      </s-section>

      <s-section slot="aside" heading="Show on your store">
        <s-stack gap="base">
          <s-paragraph color="subdued">
            Published videos appear in the video feed, slider and strip blocks automatically, in the order on the Videos page. The single-video block shows the first one; to show this one instead, paste its ID into that block&apos;s Video ID setting.
          </s-paragraph>
          <s-text-field label="Video ID" value={show.id} readOnly />
          <s-button variant="tertiary" onClick={() => copy(show.id)}>Copy video ID</s-button>
        </s-stack>
      </s-section>
    </s-page>
  );
}

const SCHEDULE_MODAL_ID = "schedule-video-modal";

const pad = (n: number) => String(n).padStart(2, "0");
const TIMES = Array.from({ length: 48 }, (_, i) => `${pad(Math.floor(i / 2))}:${i % 2 ? "30" : "00"}`);

/** Pick a date and time (in the merchant's time zone) to publish the video. */
function ScheduleModal({
  current,
  onSchedule,
}: {
  current: string | null;
  onSchedule: (iso: string) => void;
}) {
  const [date, setDate] = useState("");
  const [time, setTime] = useState("09:00");
  const [today, setToday] = useState("");

  // Dates depend on the browser's time zone, so fill them in after hydration.
  useEffect(() => {
    const now = new Date();
    setToday(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`);
    if (current) {
      const d = new Date(current);
      setDate(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
      setTime(`${pad(d.getHours())}:${d.getMinutes() >= 30 ? "30" : "00"}`);
    }
  }, [current]);

  const when = date ? new Date(`${date}T${time}`) : null;
  const inPast = when !== null && when.getTime() < Date.now() + 60_000;

  const submit = () => {
    if (!when || inPast) return;
    onSchedule(when.toISOString());
    (document.getElementById(SCHEDULE_MODAL_ID) as (HTMLElement & { hideOverlay?: () => void }) | null)
      ?.hideOverlay?.();
  };

  return (
    <s-modal id={SCHEDULE_MODAL_ID} heading="Schedule publishing">
      <s-stack gap="base">
        <s-paragraph>
          The video goes live on your store at this time (your time zone).
          Until then it stays hidden.
        </s-paragraph>
        <s-grid gridTemplateColumns="1fr 1fr" gap="base">
          <s-date-field
            label="Date"
            value={date}
            allow={today ? `${today}--` : undefined}
            onChange={(e: Event) => setDate((e.currentTarget as HTMLInputElement).value)}
          />
          <s-select
            label="Time"
            value={time}
            onChange={(e: Event) => setTime((e.currentTarget as HTMLSelectElement).value)}
          >
            {TIMES.map((t) => (
              <s-option key={t} value={t}>
                {t}
              </s-option>
            ))}
          </s-select>
        </s-grid>
        {inPast && <s-text tone="critical">Choose a time in the future.</s-text>}
      </s-stack>
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={submit}
        disabled={!when || inPast}
      >
        Schedule
      </s-button>
      <s-button slot="secondary-actions" commandFor={SCHEDULE_MODAL_ID} command="--hide">
        Cancel
      </s-button>
    </s-modal>
  );
}

/** "1:05" for 65 seconds; "" for none. */
function formatTime(seconds: number | null) {
  if (seconds === null) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Reads "1:05", "65" or "1:02:03". Blank is null; anything else is undefined. */
function parseTime(text: string): number | null | undefined {
  const v = text.trim();
  if (!v) return null;
  if (!/^\d+(:\d{1,2}){0,2}$/.test(v)) return undefined;
  return v.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

/** When a product pops up during the video. Saves when the field loses focus. */
function TimingField({
  productTitle,
  showAt,
  onSave,
}: {
  productTitle: string;
  showAt: number | null;
  onSave: (seconds: number | null) => void;
}) {
  const [value, setValue] = useState(formatTime(showAt));
  const [error, setError] = useState("");

  useEffect(() => {
    setValue(formatTime(showAt));
  }, [showAt]);

  const commit = () => {
    const parsed = parseTime(value);
    if (parsed === undefined) {
      setError("Use minutes:seconds, like 0:12");
      return;
    }
    setError("");
    if (parsed !== showAt) onSave(parsed);
  };

  return (
    <s-text-field
      label={`When ${productTitle} appears`}
      labelAccessibilityVisibility="exclusive"
      placeholder="Whole video"
      value={value}
      error={error || undefined}
      onInput={(e: Event) => setValue((e.currentTarget as HTMLInputElement).value)}
      onChange={commit}
    />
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
