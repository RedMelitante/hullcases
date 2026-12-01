/**
 * Hull Cases store rules. The storefront shows the same delivery choices and
 * contact details (src/data/site.ts, src/pages/checkout/index.astro), so
 * change both together.
 */

export const STORE_DETAILS = {
  name: "Hull Cases",
  storefront_url: "https://hullcases.com",
  support_phone: "(833) 236-0699",
  support_email: "info@hullcases.com",
  support_hours: "Mon–Fri, 9 AM–5 PM (PT)",
  address: "3827 Wacker Dr., Mira Loma CA 91752, United States",
  order_prefix: "#HC",
}

/**
 * California sales tax: the Mira Loma (Jurupa Valley) combined rate, the same
 * rule Photobooth City uses from this warehouse. Other states are 0%. For
 * destination-based rates, install a tax provider (e.g. Stripe Tax) on the
 * US tax region.
 */
export const CA_TAX_RATE = 8.75

/** Shipping-option codes the storefront's delivery radios map to. */
export const DELIVERY = {
  ship: "ship",
  pickup: "pickup",
} as const

/** Storefront category key → Medusa product category (the shop's category pages). */
export const CATEGORIES = [
  { key: "small", name: "Small Box", handle: "small-box" },
  { key: "medium", name: "Medium Sized Box", handle: "medium-sized-box" },
  { key: "large", name: "A Large Box", handle: "a-large-box" },
  // Cases with wheels and a pull handle (any size)
  { key: "wheels", name: "Pull Rod Box", handle: "pull-rod-box" },
] as const
