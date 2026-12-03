import type {
  ActionFunctionArgs,
  LoaderFunctionArgs,
  MetaFunction,
} from "react-router";
import { redirect, Form, useActionData, useLoaderData } from "react-router";

import { login } from "../../shopify.server";
import { loginErrorMessage } from "./error.server";

import styles from "./styles.module.css";

export const meta: MetaFunction = () => [
  { title: "Stagecart — Live shopping for Shopify stores" },
  {
    name: "description",
    content:
      "Host live video shows inside your Shopify store. Pin products while you stream, chat with viewers, and turn every show into a shoppable replay.",
  },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { showForm: Boolean(login) };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const errors = loginErrorMessage(await login(request));

  return { errors };
};

const FEATURES = [
  {
    title: "Live video on your storefront",
    body: "A theme block plays your current show, the next scheduled one, or the latest replay. Add it to your home page or product pages from the theme editor.",
  },
  {
    title: "Pin products as you talk",
    body: "Attach products to a show, then pin the one you're showing. Viewers see it highlighted and add it to their cart without leaving the video.",
  },
  {
    title: "Live chat with a host badge",
    body: "Shoppers ask questions in real time. Reply as the host, and hide messages you don't want on screen.",
  },
  {
    title: "Every show becomes a replay",
    body: "When you end a show, the recording turns into a shoppable replay with the same product row, so it keeps selling after you go offline.",
  },
  {
    title: "Stream from tools you know",
    body: "Go live from OBS, Streamlabs, or any mobile RTMP app using the server URL and stream key each show gives you.",
  },
  {
    title: "See what each show sells",
    body: "Track viewers, product clicks, and add-to-carts for every show and replay, right in your Shopify admin.",
  },
];

const STEPS = [
  {
    title: "Schedule a show",
    body: "Pick a time and attach the products you'll feature.",
  },
  {
    title: "Go live",
    body: "Start your encoder, then press Go live in Stagecart.",
  },
  {
    title: "Sell in real time",
    body: "Pin products and answer chat while viewers shop.",
  },
  {
    title: "Keep selling",
    body: "End the show and it becomes a shoppable replay.",
  },
];

export default function Landing() {
  const { showForm } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const errors = actionData?.errors;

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
          {showForm && (
            <a href="#get-started" className={styles.navCta}>
              Get started
            </a>
          )}
        </nav>
      </header>

      <main>
        <section className={styles.hero}>
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}>
              <span className={styles.liveDot} aria-hidden="true" /> Live
              shopping for Shopify
            </p>
            <h1 className={styles.heroTitle}>
              Go live. Pin products. <span>Sell while you stream.</span>
            </h1>
            <p className={styles.heroText}>
              Stagecart puts live video shows inside your Shopify store.
              Shoppers watch, chat, and add to cart without leaving the page,
              and every show becomes a shoppable replay.
            </p>
            <div className={styles.heroActions}>
              {showForm && (
                <a href="#get-started" className={styles.buttonPrimary}>
                  Add to your store
                </a>
              )}
              <a href="#how-it-works" className={styles.buttonGhost}>
                See how it works
              </a>
            </div>
          </div>

          <PlayerMock />
        </section>

        <section id="features" className={styles.section}>
          <div className={styles.sectionHead}>
            <h2>Everything a live show needs, built into your store</h2>
            <p>
              No separate streaming site and no checkout detours. Your show,
              your products, and your cart stay in one place.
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
              <h2>From scheduled to sold in four steps</h2>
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

        {showForm && (
          <section id="get-started" className={styles.section}>
            <div className={styles.ctaCard}>
              <div>
                <h2>Add Stagecart to your store</h2>
                <p>
                  Enter your store's myshopify.com domain to install the app or
                  log in.
                </p>
              </div>
              <Form className={styles.form} method="post">
                <label className={styles.label} htmlFor="shop">
                  Shop domain
                </label>
                <div className={styles.formRow}>
                  <input
                    id="shop"
                    className={styles.input}
                    type="text"
                    name="shop"
                    placeholder="your-store.myshopify.com"
                    autoComplete="off"
                    aria-invalid={errors?.shop ? true : undefined}
                    aria-describedby="shop-help"
                  />
                  <button className={styles.buttonPrimary} type="submit">
                    Continue
                  </button>
                </div>
                <span
                  id="shop-help"
                  className={errors?.shop ? styles.error : styles.help}
                >
                  {errors?.shop ?? "For example: my-store.myshopify.com"}
                </span>
              </Form>
            </div>
          </section>
        )}
      </main>

      <footer className={styles.footer}>
        <span className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true" />
          Stagecart
        </span>
        <span>Live shopping for Shopify stores</span>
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
          <span className={styles.liveBadge}>
            <span className={styles.liveDot} /> LIVE
          </span>
          <span className={styles.viewerBadge}>248 watching</span>
        </div>

        <div className={styles.mockChat}>
          <p>
            <b>Maya</b> Does it come in sage?
          </p>
          <p className={styles.mockHost}>
            <b>Host</b> Yes! Pinning it now
          </p>
          <p>
            <b>Jordan</b> Just added two 🙌
          </p>
        </div>

        <div className={styles.mockPinned}>
          <span className={styles.mockThumb} />
          <span className={styles.mockPinnedText}>
            <small>Pinned</small>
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
