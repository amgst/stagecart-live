import { useEffect, useState, type FormEvent } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import {
  redirect,
  useFetcher,
  useLoaderData,
  useNavigate,
  useRevalidator,
} from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import {
  activeProvider,
  completeStream,
  createStream,
  deleteStream,
  getStreamStatus,
} from "../lib/streaming.server";
import {
  liveViewerCount,
  productStats,
  statsForShows,
} from "../lib/shows.server";
import { LocalTime, StatusBadge } from "../components/LocalTime";

type PickedProduct = {
  id: string;
  handle: string;
  title: string;
  imageUrl: string | null;
  price: string | null;
};

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const provider = activeProvider();
  if (params.id === "new") return { isNew: true as const, provider };

  const show = await db.show.findFirst({
    where: { id: params.id, shop: session.shop },
    include: {
      products: { orderBy: { position: "asc" } },
      messages: { orderBy: { createdAt: "desc" }, take: 50 },
    },
  });
  if (!show) throw new Response("Show not found", { status: 404 });

  const [stats, perProduct, liveViewers] = await Promise.all([
    statsForShows([show.id]),
    productStats(show.id),
    show.status === "live" ? liveViewerCount(show.id) : Promise.resolve(0),
  ]);

  return {
    isNew: false as const,
    provider,
    show: {
      id: show.id,
      title: show.title,
      description: show.description,
      status: show.status,
      provider: show.provider,
      scheduledAt: show.scheduledAt?.toISOString() ?? null,
      startedAt: show.startedAt?.toISOString() ?? null,
      endedAt: show.endedAt?.toISOString() ?? null,
      ingestUrl: show.ingestUrl,
      streamKey: show.streamKey,
      playbackUrl: show.playbackUrl,
      replayUrl: show.replayUrl,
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
      createdAt: m.createdAt.toISOString(),
    })),
    stats: stats[show.id],
    liveViewers,
  };
};

const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : "");

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = str(form.get("intent"));

  const parseSchedule = () => {
    const iso = str(form.get("scheduledAt"));
    const d = iso ? new Date(iso) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  };

  if (params.id === "new") {
    if (intent !== "create") throw new Response("Bad request", { status: 400 });
    const title = str(form.get("title")).trim();
    if (!title) return { error: "Give the show a title." };
    let stream;
    try {
      stream = await createStream();
    } catch (err) {
      console.error("Could not create stream", err);
      return {
        error: `Couldn't create the live stream: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    let showId: string;
    try {
      const show = await db.show.create({
        data: {
          shop: session.shop,
          title,
          description: str(form.get("description")).trim(),
          scheduledAt: parseSchedule(),
          ...stream,
        },
      });
      showId = show.id;
    } catch (err) {
      console.error("Could not save show", err);
      return { error: "Couldn't save the show. Check the database connection." };
    }
    return redirect(`/app/shows/${showId}`);
  }

  const show = await db.show.findFirst({
    where: { id: params.id, shop: session.shop },
  });
  if (!show) throw new Response("Show not found", { status: 404 });
  const where = { id: show.id };

  switch (intent) {
    case "save": {
      const title = str(form.get("title")).trim();
      if (!title) return { error: "Give the show a title." };
      await db.show.update({
        where,
        data: {
          title,
          description: str(form.get("description")).trim(),
          scheduledAt: parseSchedule(),
        },
      });
      return { ok: "Show saved" };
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
      return { ok: productId ? "Product pinned for viewers" : "Product unpinned" };
    }
    case "golive": {
      await db.show.update({
        where,
        data: { status: "live", startedAt: new Date(), endedAt: null },
      });
      return { ok: "You're live on the storefront" };
    }
    case "end": {
      try {
        await completeStream(show.provider, show.providerStreamId);
      } catch (err) {
        console.warn("Could not complete stream", err);
      }
      let replayUrl = show.replayUrl;
      try {
        replayUrl = (await getStreamStatus(show.provider, show.providerStreamId)).replayUrl ?? replayUrl;
      } catch (err) {
        console.warn("Could not read stream status", err);
      }
      await db.show.update({
        where,
        data: { status: "ended", endedAt: new Date(), replayUrl },
      });
      return { ok: "Show ended. The replay stays shoppable." };
    }
    case "sync": {
      const status = await getStreamStatus(show.provider, show.providerStreamId);
      if (status.replayUrl) {
        await db.show.update({ where, data: { replayUrl: status.replayUrl } });
      }
      return {
        ok: status.replayUrl
          ? "Replay is ready"
          : `Stream is ${status.state}; no recording yet`,
      };
    }
    case "newStream": {
      await deleteStream(show.provider, show.providerStreamId);
      const stream = await createStream();
      await db.show.update({ where, data: { ...stream, replayUrl: null } });
      return { ok: "New stream key created" };
    }
    case "hostMessage": {
      const body = str(form.get("body")).trim().slice(0, 300);
      if (body) {
        await db.chatMessage.create({
          data: { showId: show.id, name: "Host", body, fromHost: true },
        });
      }
      return { ok: "Message sent" };
    }
    case "hide": {
      const id = str(form.get("messageId"));
      const msg = await db.chatMessage.findFirst({ where: { id, showId: show.id } });
      if (msg) {
        await db.chatMessage.update({ where: { id }, data: { hidden: !msg.hidden } });
      }
      return { ok: msg?.hidden ? "Message restored" : "Message hidden" };
    }
    case "delete": {
      await deleteStream(show.provider, show.providerStreamId);
      await db.show.delete({ where });
      return redirect("/app");
    }
  }
  throw new Response("Unknown intent", { status: 400 });
};

/** Converts the date and time fields to an ISO string in the browser's time zone. */
function scheduleFromForm(fd: FormData) {
  const date = str(fd.get("date"));
  if (!date) return "";
  const time = str(fd.get("time")) || "00:00";
  const d = new Date(`${date}T${time.padStart(5, "0")}`);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

function DetailsForm({
  intent,
  title,
  description,
  scheduledAt,
  submitLabel,
}: {
  intent: "create" | "save";
  title: string;
  description: string;
  scheduledAt: string | null;
  submitLabel: string;
}) {
  const fetcher = useFetcher<typeof action>();
  const [local, setLocal] = useState<{ date: string; time: string } | null>(null);

  useEffect(() => {
    if (!scheduledAt) return setLocal({ date: "", time: "" });
    const d = new Date(scheduledAt);
    const pad = (n: number) => String(n).padStart(2, "0");
    setLocal({
      date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
    });
  }, [scheduledAt]);

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fetcher.submit(
      {
        intent,
        title: str(fd.get("title")),
        description: str(fd.get("description")),
        scheduledAt: scheduleFromForm(fd),
      },
      { method: "post" },
    );
  };

  const error = fetcher.data && "error" in fetcher.data ? fetcher.data.error : null;
  if (!local) return <s-spinner accessibilityLabel="Loading" />;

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
          details="Shown to shoppers under the player."
        />
        <s-grid gridTemplateColumns="1fr 1fr" gap="base">
          <s-date-field label="Date" name="date" value={local.date} />
          <s-text-field
            label="Start time"
            name="time"
            value={local.time}
            placeholder="19:00"
            details="24-hour time, your time zone"
          />
        </s-grid>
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
      <s-page heading="Create show" inlineSize="small">
        <s-link slot="breadcrumb-actions" href="/app">Shows</s-link>
        <s-section>
          <DetailsForm
            intent="create"
            title=""
            description=""
            scheduledAt={null}
            submitLabel="Create show"
          />
        </s-section>
        <s-section heading="What happens next">
          <s-paragraph>
            Stagecart creates a stream key for the show. Attach products, then
            stream from OBS or any RTMP app and press Go live.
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

function ExistingShow() {
  const data = useLoaderData<typeof loader>();
  if (data.isNew) throw new Error("unreachable");
  const { show, products, messages, stats, liveViewers, provider } = data;

  const shopify = useAppBridge();
  const fetcher = useFetcher<typeof action>();
  const revalidator = useRevalidator();
  const [hostMessage, setHostMessage] = useState("");

  const busy = fetcher.state !== "idle";
  const run = (intent: string, extra: Record<string, string> = {}) =>
    fetcher.submit({ intent, ...extra }, { method: "post" });

  useEffect(() => {
    const d = fetcher.data;
    if (d && "ok" in d && d.ok) shopify.toast.show(d.ok);
    if (d && "error" in d && d.error) shopify.toast.show(d.error, { isError: true });
  }, [fetcher.data, shopify]);

  // Keep viewer count and chat fresh while the show is live.
  useEffect(() => {
    if (show.status !== "live") return;
    const t = setInterval(() => {
      if (revalidator.state === "idle") revalidator.revalidate();
    }, 8000);
    return () => clearInterval(t);
  }, [show.status, revalidator]);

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
    if (window.confirm("Delete this show, its chat and its stats? This can't be undone.")) {
      run("delete");
    }
  };

  return (
    <s-page heading={show.title}>
      <s-link slot="breadcrumb-actions" href="/app">Shows</s-link>
      {show.status === "scheduled" && (
        <s-button slot="primary-action" variant="primary" onClick={() => run("golive")} disabled={busy}>
          Go live
        </s-button>
      )}
      {show.status === "live" && (
        <s-button slot="primary-action" tone="critical" onClick={() => run("end")} disabled={busy}>
          End show
        </s-button>
      )}
      {show.status === "ended" && (
        <s-button slot="primary-action" onClick={() => run("sync")} disabled={busy}>
          Check replay
        </s-button>
      )}
      <s-button slot="secondary-actions" tone="critical" onClick={confirmDelete}>
        Delete show
      </s-button>

      {show.provider !== provider && (
        <s-banner tone="warning" heading="Stream key is out of date">
          This show was created in {show.provider} mode, but the app now uses {provider}.
          <s-button slot="secondary-actions" onClick={() => run("newStream")}>
            Create a new stream key
          </s-button>
        </s-banner>
      )}

      <s-section heading="Status">
        <s-stack gap="base">
          <s-stack direction="inline" gap="base" alignItems="center">
            <StatusBadge status={show.status} />
            {show.status === "live" && (
              <s-text>{liveViewers} watching now</s-text>
            )}
            {show.status === "scheduled" && (
              <s-text color="subdued">
                Starts <LocalTime iso={show.scheduledAt} fallback="(no time set)" />
              </s-text>
            )}
            {show.status === "ended" && (
              <s-text color="subdued">
                Ended <LocalTime iso={show.endedAt} />
                {show.replayUrl ? " · replay ready" : " · replay processing"}
              </s-text>
            )}
          </s-stack>
          <s-grid gridTemplateColumns="1fr 1fr 1fr 1fr" gap="base">
            <Metric label="Viewers" value={stats.views} />
            <Metric label="Replay viewers" value={stats.replayViews} />
            <Metric label="Product clicks" value={stats.clicks} />
            <Metric label="Add to carts" value={stats.addToCarts} />
          </s-grid>
        </s-stack>
      </s-section>

      <s-section heading="Featured products">
        <s-stack gap="base">
          <s-paragraph color="subdued">
            Shoppers see these under the player. Pin one to spotlight it while you talk about it.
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
                          {pinned && <s-badge tone="success">Pinned</s-badge>}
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
                            {pinned ? "Unpin" : "Pin"}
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

      <s-section heading="Chat">
        <s-stack gap="base">
          <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="end">
            <s-text-field
              label="Message as host"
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
              Send
            </s-button>
          </s-grid>
          {messages.length === 0 ? (
            <s-text color="subdued">No messages yet.</s-text>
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
          scheduledAt={show.scheduledAt}
          submitLabel="Save"
        />
      </s-section>

      <s-section slot="aside" heading="Show on your store">
        <s-stack gap="base">
          <s-paragraph color="subdued">
            The Live show block plays this show automatically while it's live or next up. To pin the block to this show, paste its ID into the block's Show ID setting.
          </s-paragraph>
          <s-text-field label="Show ID" value={show.id} readOnly />
          <s-button variant="tertiary" onClick={() => copy(show.id)}>Copy show ID</s-button>
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Stream setup">
        <s-stack gap="base">
          {show.provider === "demo" ? (
            <s-paragraph color="subdued">
              Demo mode: shoppers see a sample video. Add Mux keys on the Setup page to broadcast for real.
            </s-paragraph>
          ) : (
            <s-paragraph color="subdued">
              In OBS, open Settings › Stream, choose Custom, and paste these values.
            </s-paragraph>
          )}
          <s-text-field label="Server URL" value={show.ingestUrl ?? ""} readOnly />
          <s-button variant="tertiary" onClick={() => copy(show.ingestUrl)}>Copy server URL</s-button>
          <s-password-field label="Stream key" value={show.streamKey ?? ""} readOnly />
          <s-button variant="tertiary" onClick={() => copy(show.streamKey)}>Copy stream key</s-button>
          {show.status === "scheduled" && show.provider !== "demo" && (
            <s-button variant="tertiary" onClick={() => run("newStream")}>Reset stream key</s-button>
          )}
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
