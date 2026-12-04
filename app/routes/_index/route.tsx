import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { redirect } from "react-router";

import styles from "./styles.module.css";

export const meta: MetaFunction = () => [
  { title: "Stagecart — Shoppable video for Shopify stores" },
  {
    name: "description",
    content:
      "Turn your product videos into a storefront shopping experience. Attach products, feature one on the video, and let shoppers add to cart without leaving the page.",
  },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  // No shop-domain form: App Store apps are installed from Shopify only.
  return null;
};

const FEATURES = [
  {
    title: "Video right on your storefront",
    body: "A theme block plays your latest shoppable video. Add it to your home page or product pages from the theme editor, no code needed.",
  },
  {
    title: "Products next to the video",
    body: "Attach the products a video shows. Shoppers pick a variant and add to cart without leaving the page.",
  },
  {
    title: "Feature a product on the video",
    body: "Spotlight one product on top of the video with its price and an Add to cart button.",
  },
  {
    title: "Comments from shoppers",
    body: "Shoppers ask questions under the video. Reply as your store, and hide comments you don't want shown.",
  },
  {
    title: "Hosted by Shopify",
    body: "Upload videos to your Shopify files and pick them in Stagecart. No separate video hosting to pay for.",
  },
  {
    title: "See what each video sells",
    body: "Track viewers, product clicks, and add-to-carts for every video, right in your Shopify admin.",
  },
];

const STEPS = [
  {
    title: "Upload a video",
    body: "Add it to your Shopify files, or paste a video link.",
  },
  {
    title: "Attach products",
    body: "Pick the products the video shows and feature one.",
  },
  {
    title: "Publish",
    body: "It appears in the video block on your store.",
  },
  {
    title: "Watch it sell",
    body: "Shoppers watch, comment, and add to cart.",
  },
];

export default function Landing() {
  return (
    <div className={styles.page}>
      <header className={styles.nav}>
        <a href="/" className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true" />
          Stagecart
        </a>
        <nav className={styles.navLinks} aria-label="Main">
          <a href="#features">Features</a>
          <a href="#how-it-works">How it works</a>
        </nav>
      </header>

      <main>
        <section className={styles.hero}>
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}>
              <span className={styles.liveDot} aria-hidden="true" /> Shoppable
              video for Shopify
            </p>
            <h1 className={styles.heroTitle}>
              Your videos, <span>now with an Add to cart button.</span>
            </h1>
            <p className={styles.heroText}>
              Stagecart puts shoppable videos on your Shopify store. Shoppers
              watch, see the products in the video, and add them to their cart
              without leaving the page.
            </p>
            <div className={styles.heroActions}>
              <a href="#how-it-works" className={styles.buttonGhost}>
                See how it works
              </a>
            </div>
          </div>

          <PlayerMock />
        </section>

        <section id="features" className={styles.section}>
          <div className={styles.sectionHead}>
            <h2>Everything a shoppable video needs, built into your store</h2>
            <p>
              No separate video site and no checkout detours. Your video, your
              products, and your cart stay in one place.
            </p>
          </div>
          <ul className={styles.featureGrid}>
            {FEATURES.map((feature) => (
              <li key={feature.title} className={styles.featureCard}>
                <h3>{feature.title}</h3>
                <p>{feature.body}</p>
              </li>
            ))}
          </ul>
        </section>

        <section id="how-it-works" className={styles.sectionAlt}>
          <div className={styles.sectionInner}>
            <div className={styles.sectionHead}>
              <h2>From upload to sold in four steps</h2>
            </div>
            <ol className={styles.steps}>
              {STEPS.map((step, i) => (
                <li key={step.title} className={styles.step}>
                  <span className={styles.stepNum}>{i + 1}</span>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

      </main>

      <footer className={styles.footer}>
        <span className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true" />
          Stagecart
        </span>
        <span>Shoppable video for Shopify stores</span>
      </footer>
    </div>
  );
}

/** Illustration of the storefront player. Decorative; not real data. */
function PlayerMock() {
  return (
    <div className={styles.mock} aria-hidden="true">
      <div className={styles.mockVideo}>
        <div className={styles.mockTop}>
          <span className={styles.liveBadge}>Shop the video</span>
          <span className={styles.viewerBadge}>1:24 / 2:40</span>
        </div>

        <div className={styles.mockChat}>
          <p>
            <b>Maya</b> Does it come in sage?
          </p>
          <p className={styles.mockHost}>
            <b>Store</b> Yes! Link is right below
          </p>
          <p>
            <b>Jordan</b> Just added two 🙌
          </p>
        </div>

        <div className={styles.mockPinned}>
          <span className={styles.mockThumb} />
          <span className={styles.mockPinnedText}>
            <small>Featured</small>
            <strong>Linen overshirt</strong>
            <span>$68.00</span>
          </span>
          <span className={styles.mockAdd}>Add to cart</span>
        </div>
      </div>

      <div className={styles.mockRow}>
        <span className={styles.mockProduct} />
        <span className={styles.mockProduct} />
        <span className={styles.mockProduct} />
        <span className={styles.mockProduct} />
      </div>
    </div>
  );
}
