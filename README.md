# Hull Cases — hullcases.com storefront

Production build of the Hull Cases storefront from the Claude Design handoff bundle
(`design/`), built as a static [Astro](https://astro.build) site. Styles, layout and copy follow the design files;
`src/styles/hull.css` is the design's token + component stylesheet, copied unchanged.

## Commands

Requires Node 22.23.4+ (see `.nvmrc`).

| Command           | What it does                                              |
| ----------------- | --------------------------------------------------------- |
| `npm install`     | Install dependencies                                      |
| `npm run dev`     | Dev server at http://localhost:4321                       |
| `npm run build`   | Type-check (`astro check`) and build static site to `dist/` |
| `npm run preview` | Serve the built `dist/` locally                           |

Deploy `dist/` to any static host (Netlify, Cloudflare Pages, Vercel, S3/CloudFront, nginx).
`public/_redirects` gives real 301s on Netlify / Cloudflare Pages; other hosts get Astro's meta-refresh redirect pages.

### Environment

Copy `.env.example` to `.env` (or set it in your host's build settings):

- `PUBLIC_FORMS_ENDPOINT` (optional): URL that the contact, custom-quote, newsletter and checkout forms POST to as
  `multipart/form-data` (Formspree, Basin, or your own API). When unset, each form opens the visitor's email app with a
  pre-filled message to info@hullcases.com, so no enquiry is lost.

## Project structure

```
design/                 Claude Design handoff: source boards (*.dc.html), hull.css, canvas.json, Handoff.png
public/images/          All design images, readable names (map: design/source/image-map.json)
public/                 favicon, robots.txt, _redirects
src/styles/hull.css     Design tokens + components (verbatim from the design)
src/styles/site.css     Production-only additions (overlays, skip link, utilities)
src/data/               Product catalog (21 models), routes & shop filters, blog posts, policies, FAQ
src/components/         SiteHeader (+ mega menu, mobile drawer), SiteFooter, ProductCard, ShopView, CartDrawer, Acc, Icon
src/layouts/            BaseLayout: SEO meta, Open Graph, JSON-LD, fonts, header/footer/cart drawer
src/pages/              One file per route (below)
src/scripts/            Cart store, overlays, header/cart UI, forms, shop filtering
```

## Routes

Every live hullcases.com URL is kept (handoff build notes).

| Page | URL |
| --- | --- |
| Home | `/` |
| Shop (all cases) | `/shop/` — filter views `/shop/?length=under-12\|12-16\|16-20\|over-20`, `/shop/?use=travel`, search `/shop/?q=` (canonical `/shop/`) |
| Categories | `/product-category/small-box/`, `/medium-sized-box/`, `/a-large-box/`, `/pull-rod-box/` |
| Products (21) | `/product/d2812/` … `/product/d6530/` |
| Custom cases | `/custom-products/` |
| About | `/waterproof-hard-cases-with-wheel/` |
| Contact + FAQ | `/contact-us/` |
| FAQ | `/faq/` |
| Blog | `/blogs/`, `/blogs/hard-case-for-camera-equipment/`, `/blogs/tacical-equipment-cases/`, `/blogs/hard-utility-case-in-u-s/` |
| Policies | `/return-and-refund-policy/`, `/terms-and-conditions/`, `/privacy-policy/`, `/disclaimer/` |
| Cart / checkout / order / account (noindex) | `/cart/`, `/checkout/`, `/order/confirmed/`, `/account/`, `/account/orders/` |

Redirects: `/privacy`, `/terms`, the `-2` duplicate product URLs (`/product/d5524-2/` etc.) and the Medusa theme's
`/us/...` routes. SEO titles and meta descriptions come from the handoff table (section 01). A sitemap
(`/sitemap-index.xml`) and `robots.txt` exclude cart, checkout, order and account pages. Product pages carry
`Product` + `BreadcrumbList` JSON-LD, blog posts `BlogPosting`, home and contact `Store`.

## How commerce works

The storefront runs in two modes:

| Mode | When | Cart | Checkout and accounts |
| --- | --- | --- | --- |
| **Medusa** | `PUBLIC_MEDUSA_BACKEND_URL` + `PUBLIC_MEDUSA_PUBLISHABLE_KEY` set at build time | Browser cart (`src/scripts/cart.ts`), turned into a Medusa cart at checkout | Real Medusa orders (`#HC<number>`), customer sign-in/registration and order history (`src/scripts/medusa.ts`) |
| **Standalone** | env unset | Browser cart | Order sent to `PUBLIC_FORMS_ENDPOINT` or by email; account pages show orders placed in this browser |

- **Payment:** with Medusa, checkout asks the backend which providers the region has. With Braintree (the
  `BRAINTREE_*` keys set on the backend, same setup as Photobooth City) it's two steps: details → "Continue to payment"
  creates the Medusa cart and loads Braintree's Drop-in for the exact total (card fields in Braintree's iframes) →
  "Pay" authorizes the card and places the order; capture it from the Medusa admin. Without Braintree, orders are
  **pay by invoice** (Medusa's system provider, no card fields). A sandbox client token shows a test-card note.
- **Delivery:** "Ship to my address" is placed at $0 and the UPS / FedEx / freight rate is quoted by email, as the site
  promises; "Local pickup" (Mira Loma) is free. A carrier-rate provider (ShipStation, EasyPost, Shippo) can price it live.
- **Tax:** California orders 8.75% (the Mira Loma rate), other states 0%, shipping not taxed.
- **Prices** come from `src/data/catalog.json` on the site and from Medusa at checkout. The backend seed copies the same
  file (`backend/apps/backend/src/data/catalog.json`); after launch, change prices in the Medusa admin **and** the
  catalog file, or the site and checkout will disagree.

## Backend (`backend/`)

Medusa v2 (the same setup as Photobooth City): a Turborepo workspace; the app is `backend/apps/backend`. Read
`backend/AGENTS.md` before changing it.

`src/migration-scripts/initial-data-seed.ts` runs once with `db:migrate` and creates the sales channel and publishable
key (printed in the log), the United States region (USD), California tax, the Mira Loma warehouse, the two delivery
options, the four categories and the 21 case models (SKU = model, stock not tracked).

Order emails (`src/subscribers/order-placed.ts`): a confirmation to the customer and a "new order" alert to
`ORDER_ALERT_EMAIL` (default info@hullcases.com), sent through Resend when `RESEND_API_KEY` is set; otherwise they are
rendered to `<tmp>/hc-emails/` and logged.

Run it locally (Node 22+, PostgreSQL 15+, Redis):

```bash
cd backend && npm install
cp apps/backend/.env.template apps/backend/.env      # set DATABASE_URL, secrets
cd apps/backend && npx medusa db:migrate               # migrations + seed (prints the publishable key)
npx medusa user -e you@hullcases.com -p <password>     # admin login
npx medusa develop                                      # API http://localhost:9000, admin http://localhost:9000/app
```

Then set `PUBLIC_MEDUSA_BACKEND_URL=http://localhost:9000` in the site's `.env` (the publishable key is read from the
backend) and run `npm run dev`.

## Deploying (Railway)

Railway project **hullcases**: four services, Postgres, Redis, `backend` and `storefront`, both deployed from this repo.

| Service | Root directory | Build | Pre-deploy | Start |
| --- | --- | --- | --- | --- |
| backend | `backend` | `cd apps/backend && npx medusa build` | `cd apps/backend/.medusa/server && npx medusa db:migrate && npx medusa exec ./src/scripts/enable-stripe.js` | `cd apps/backend/.medusa/server && npx medusa start` |
| storefront | `/` | `npm run build` | none | `npm start` (`serve` with `public/serve.json`: the same 301s as `public/_redirects`) |

Backend variables: `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `REDIS_URL=${{Redis.REDIS_URL}}`, `NODE_ENV=production`,
`STORE_CORS` (storefront URL), `ADMIN_CORS` (backend URL), `AUTH_CORS` (both), `STOREFRONT_URL`, `MEDUSA_BACKEND_URL`;
optional `JWT_SECRET` / `COOKIE_SECRET` (derived from `DATABASE_URL` when unset), `MEDUSA_ADMIN_EMAIL` +
`MEDUSA_ADMIN_PASSWORD` (creates the admin login on deploy), `RESEND_API_KEY`, `EMAIL_FROM`, `ORDER_ALERT_EMAIL`, and
Stripe / PayPal keys (`backend/apps/backend/.env.template`).

Storefront variables: `PUBLIC_MEDUSA_BACKEND_URL` only. The build reads the publishable key from the backend's
`/public/storefront-config` (set `PUBLIC_MEDUSA_PUBLISHABLE_KEY` to override). The site is static, so redeploy the
storefront after changing products, prices or variables.

Cloudflare (`wrangler.jsonc`) still works for the standalone site: `backend/` isn't part of the Astro build.
