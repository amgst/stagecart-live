import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const apiKey = process.env.SHOPIFY_API_KEY || "";
  // The block's handle stays "live-show" so stores that already added it keep it.
  const editor = (template: string) =>
    `https://${session.shop}/admin/themes/current/editor?template=${template}&addAppBlockId=${apiKey}/live-show&target=newAppsSection`;
  return {
    homeLink: editor("index"),
    productLink: editor("product"),
  };
};

export default function Setup() {
  const { homeLink, productLink } = useLoaderData<typeof loader>();
  return (
    <s-page heading="Setup" inlineSize="base">
      <s-section heading="1. Add the video block to your store">
        <s-stack gap="base">
          <s-paragraph>
            The Shoppable video block plays your most recently published video
            with its product row and comments. Add it to any page, then save in
            the theme editor.
          </s-paragraph>
          <s-stack direction="inline" gap="base">
            <s-button variant="primary" href={homeLink} target="_blank">
              Add to home page
            </s-button>
            <s-button href={productLink} target="_blank">
              Add to product pages
            </s-button>
          </s-stack>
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
          <s-list-item>Add a video and give it a title.</s-list-item>
          <s-list-item>Choose the video and attach the products it shows.</s-list-item>
          <s-list-item>Feature a product to show it on top of the video.</s-list-item>
          <s-list-item>Publish. Shoppers can watch, comment and add to cart.</s-list-item>
        </s-ordered-list>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
