import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { activeProvider, isMuxTestMode } from "../lib/streaming.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const apiKey = process.env.SHOPIFY_API_KEY || "";
  const editor = (template: string) =>
    `https://${session.shop}/admin/themes/current/editor?template=${template}&addAppBlockId=${apiKey}/live-show&target=newAppsSection`;
  return {
    provider: activeProvider(),
    testMode: isMuxTestMode(),
    homeLink: editor("index"),
    productLink: editor("product"),
  };
};

export default function Setup() {
  const { provider, testMode, homeLink, productLink } = useLoaderData<typeof loader>();
  return (
    <s-page heading="Setup" inlineSize="base">
      <s-section heading="1. Add the live player to your store">
        <s-stack gap="base">
          <s-paragraph>
            The Live show block plays your current show, the next scheduled
            one, or the latest replay, with a shoppable product row and chat.
            Add it to any page, then save in the theme editor.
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

      <s-section heading="2. Streaming">
        <s-stack gap="base">
          {provider === "mux" ? (
            <s-banner tone="success" heading="Mux connected">
              {testMode
                ? "Test mode: streams are free, watermarked and limited to a few minutes. Set MUX_TEST_MODE=false to go to production."
                : "Production mode: streams are billed to your Mux account."}
            </s-banner>
          ) : (
            <s-banner tone="info" heading="Demo mode">
              Shows play a sample video until Mux keys are added.
            </s-banner>
          )}
          <s-paragraph>To stream for real with Mux:</s-paragraph>
          <s-ordered-list>
            <s-list-item>Create a Mux account and an access token with Mux Video read and write permissions.</s-list-item>
            <s-list-item>Add MUX_TOKEN_ID and MUX_TOKEN_SECRET to the app's environment (the .env file during development) and restart the app.</s-list-item>
            <s-list-item>Open a show and use its server URL and stream key in OBS, Streamlabs, or a mobile RTMP app.</s-list-item>
          </s-ordered-list>
        </s-stack>
      </s-section>

      <s-section heading="3. Run a show">
        <s-ordered-list>
          <s-list-item>Create a show and attach the products you'll feature.</s-list-item>
          <s-list-item>Start streaming from your encoder, then press Go live.</s-list-item>
          <s-list-item>Pin products as you talk about them and answer chat as the host.</s-list-item>
          <s-list-item>Press End show. The recording becomes a shoppable replay.</s-list-item>
        </s-ordered-list>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
