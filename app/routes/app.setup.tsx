import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const apiKey = process.env.SHOPIFY_API_KEY || "";
  // The single-video block's handle stays "live-show" so stores that already added it keep it.
  const editor = (template: string, block: string) =>
    `https://${session.shop}/admin/themes/current/editor?template=${template}&addAppBlockId=${apiKey}/${block}&target=newAppsSection`;
  return {
    feedHomeLink: editor("index", "video-feed"),
    feedProductLink: editor("product", "video-feed"),
    sliderLink: editor("index", "video-slider"),
    stripLink: editor("index", "video-strip"),
    homeLink: editor("index", "live-show"),
    productLink: editor("product", "live-show"),
  };
};

export default function Setup() {
  const {
    feedHomeLink,
    feedProductLink,
    sliderLink,
    stripLink,
    homeLink,
    productLink,
  } = useLoaderData<typeof loader>();
  return (
    <s-page heading="Setup" inlineSize="base">
      <s-section heading="1. Add videos to your store">
        <s-stack gap="large">
          <s-stack gap="base">
            <s-heading>Video feed (recommended)</s-heading>
            <s-paragraph>
              A row of video cards. Tapping one opens a full-screen player
              where shoppers swipe between videos and tap Buy on the products
              in each one. On product pages it only shows videos with that
              product.
            </s-paragraph>
            <s-stack direction="inline" gap="base">
              <s-button variant="primary" href={feedHomeLink} target="_blank">
                Add feed to home page
              </s-button>
              <s-button href={feedProductLink} target="_blank">
                Add feed to product pages
              </s-button>
            </s-stack>
          </s-stack>
          <s-divider />
          <s-stack gap="base">
            <s-heading>Video strip</s-heading>
            <s-paragraph>
              An edge-to-edge row of videos that all play silently and drift
              slowly across the page. Tapping one opens the full-screen player.
            </s-paragraph>
            <s-stack direction="inline" gap="base">
              <s-button href={stripLink} target="_blank">
                Add strip to home page
              </s-button>
            </s-stack>
          </s-stack>
          <s-divider />
          <s-stack gap="base">
            <s-heading>Video slider</s-heading>
            <s-paragraph>
              A smooth, full-width slider: one video at a time on phones, up to
              six across on desktop. Arrows, dots and auto-slide can be turned
              on or off in the theme editor. Tapping a slide opens the same
              full-screen player.
            </s-paragraph>
            <s-stack direction="inline" gap="base">
              <s-button href={sliderLink} target="_blank">
                Add slider to home page
              </s-button>
            </s-stack>
          </s-stack>
          <s-divider />
          <s-stack gap="base">
            <s-heading>Single video</s-heading>
            <s-paragraph>
              One video on the page with its product row and comments.
            </s-paragraph>
            <s-stack direction="inline" gap="base">
              <s-button href={homeLink} target="_blank">
                Add to home page
              </s-button>
              <s-button href={productLink} target="_blank">
                Add to product pages
              </s-button>
            </s-stack>
          </s-stack>
          <s-paragraph color="subdued">
            After adding a block, click Save in the theme editor.
          </s-paragraph>
        </s-stack>
      </s-section>

      <s-section heading="2. Upload your videos">
        <s-stack gap="base">
          <s-paragraph>
            Upload videos to Shopify in{" "}
            <s-link href="shopify://admin/content/files" target="_blank">
              Content › Files
            </s-link>
            . Shopify hosts them for free and they show up in Stagecart&apos;s video
            picker. You can also paste a direct link to an .mp4 or .m3u8 file
            hosted elsewhere.
          </s-paragraph>
        </s-stack>
      </s-section>

      <s-section heading="3. Publish a shoppable video">
        <s-ordered-list>
          <s-list-item>Click Add video and pick one of your videos.</s-list-item>
          <s-list-item>Add the products it shows. Rename it if you like.</s-list-item>
          <s-list-item>
            Optional: set when each product pops up, change the cover image or
            the button text.
          </s-list-item>
          <s-list-item>Publish now, or schedule it for later.</s-list-item>
        </s-ordered-list>
      </s-section>

      <s-section heading="4. Organize your videos (optional)">
        <s-unordered-list>
          <s-list-item>
            <s-text type="strong">Order:</s-text> on the Videos page, use a
            video&apos;s ⋯ menu to move it up or down. Your store shows videos in
            that order.
          </s-list-item>
          <s-list-item>
            <s-text type="strong">Playlists:</s-text> show different videos in
            different places. Create one in{" "}
            <s-link href="/app/playlists">Playlists</s-link>, add videos to it,
            then enter its handle in a block&apos;s Playlist setting.
          </s-list-item>
        </s-unordered-list>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
