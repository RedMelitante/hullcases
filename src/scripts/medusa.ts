// Medusa Store API client: checkout, customer accounts and order history.
// Active when PUBLIC_MEDUSA_BACKEND_URL and PUBLIC_MEDUSA_PUBLISHABLE_KEY are set at build time; otherwise the site
// keeps its standalone behaviour (browser cart, orders sent by email / PUBLIC_FORMS_ENDPOINT).
// The cart itself stays in the browser (src/scripts/cart.ts) so the drawer is instant; it becomes a Medusa cart at checkout.
import type { Line } from './cart';

const BACKEND = String(import.meta.env.PUBLIC_MEDUSA_BACKEND_URL ?? '').replace(/\/$/, '');
const KEY = String(import.meta.env.PUBLIC_MEDUSA_PUBLISHABLE_KEY ?? '');
const TOKEN_KEY = 'hc-customer-token';

export const medusaEnabled = Boolean(BACKEND && KEY);

export class MedusaError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function token(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function setToken(t: string | null): void {
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage blocked: signed in for this page only */
  }
}

async function api<T = any>(path: string, init: { method?: string; body?: unknown; auth?: string | null } = {}): Promise<T> {
  const headers: Record<string, string> = { 'x-publishable-api-key': KEY, Accept: 'application/json' };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  const bearer = init.auth === undefined ? token() : init.auth;
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  const res = await fetch(`${BACKEND}${path}`, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new MedusaError(data?.message || `Request failed (${res.status})`, res.status);
  return data as T;
}

/* ---------- Catalog lookups ---------- */

let regionId: Promise<string> | null = null;
function region(): Promise<string> {
  regionId ??= api<{ regions: { id: string }[] }>('/store/regions').then((d) => {
    if (!d.regions?.length) throw new MedusaError('No store region is set up', 500);
    return d.regions[0].id;
  });
  return regionId;
}

let variants: Promise<Record<string, string>> | null = null;
/** Case model (e.g. "D2812") → Medusa variant id. Products are seeded with the model as SKU. */
function variantIds(): Promise<Record<string, string>> {
  variants ??= api<{ products: { variants: { id: string; sku: string | null }[] }[] }>(
    '/store/products?limit=200&fields=id,handle,variants.id,variants.sku',
  ).then((d) =>
    Object.fromEntries(d.products.flatMap((p) => p.variants.filter((v) => v.sku).map((v) => [v.sku!, v.id]))),
  );
  return variants;
}

/* ---------- Checkout ---------- */

const STATE_CODES: Record<string, string> = {
  Alabama: 'al', Alaska: 'ak', Arizona: 'az', Arkansas: 'ar', California: 'ca', Colorado: 'co', Connecticut: 'ct',
  Delaware: 'de', 'District of Columbia': 'dc', Florida: 'fl', Georgia: 'ga', Hawaii: 'hi', Idaho: 'id', Illinois: 'il',
  Indiana: 'in', Iowa: 'ia', Kansas: 'ks', Kentucky: 'ky', Louisiana: 'la', Maine: 'me', Maryland: 'md',
  Massachusetts: 'ma', Michigan: 'mi', Minnesota: 'mn', Mississippi: 'ms', Missouri: 'mo', Montana: 'mt',
  Nebraska: 'ne', Nevada: 'nv', 'New Hampshire': 'nh', 'New Jersey': 'nj', 'New Mexico': 'nm', 'New York': 'ny',
  'North Carolina': 'nc', 'North Dakota': 'nd', Ohio: 'oh', Oklahoma: 'ok', Oregon: 'or', Pennsylvania: 'pa',
  'Rhode Island': 'ri', 'South Carolina': 'sc', 'South Dakota': 'sd', Tennessee: 'tn', Texas: 'tx', Utah: 'ut',
  Vermont: 'vt', Virginia: 'va', Washington: 'wa', 'West Virginia': 'wv', Wisconsin: 'wi', Wyoming: 'wy',
};

export interface CheckoutInput {
  lines: Line[];
  email: string;
  delivery: 'ship' | 'pickup';
  marketing: boolean;
  address: {
    first_name: string;
    last_name: string;
    company: string;
    address_1: string;
    address_2: string;
    city: string;
    state: string;
    postal_code: string;
    phone: string;
  };
}

export interface PlacedOrder {
  id: string;
  display_id: number;
  created_at: string;
  email: string;
  item_subtotal: number;
  shipping_total: number;
  tax_total: number;
  total: number;
}

const PICKUP_ADDRESS = { address_1: '3827 Wacker Dr.', address_2: '', city: 'Mira Loma', province: 'us-ca', postal_code: '91752' };

export const BRAINTREE_PROVIDER = 'pp_braintree_braintree';
const INVOICE_PROVIDER = 'pp_system_default';

let providers: Promise<string[]> | null = null;
function regionProviders(): Promise<string[]> {
  providers ??= region().then((region_id) =>
    api<{ payment_providers: { id: string }[] }>(`/store/payment-providers?region_id=${encodeURIComponent(region_id)}`).then((d) =>
      d.payment_providers.map((p) => p.id),
    ),
  );
  return providers;
}

/**
 * How checkout takes payment: "card" when the backend has Braintree (BRAINTREE_* keys set, see
 * backend/apps/backend/src/scripts/enable-stripe.ts), otherwise "invoice" (Medusa's system provider).
 */
export async function paymentMode(): Promise<'card' | 'invoice'> {
  const ids = await regionProviders();
  return ids.includes(BRAINTREE_PROVIDER) ? 'card' : 'invoice';
}

export interface PreparedCheckout {
  cartId: string;
  paymentCollectionId: string;
  provider: string;
  /** Braintree Drop-in client token (card mode only) */
  clientToken: string | null;
  /** dollars, from Medusa */
  totals: { subtotal: number; shipping: number; tax: number; total: number };
}

/** Creates the Medusa cart from the browser cart, sets address + delivery and opens a payment session. */
export async function prepareCheckout(input: CheckoutInput): Promise<PreparedCheckout> {
  const [region_id, ids, available] = await Promise.all([region(), variantIds(), regionProviders()]);
  const items = input.lines.map((l) => {
    const variant_id = ids[l.m];
    if (!variant_id) throw new MedusaError(`${l.m} isn't available to order online right now`, 400);
    return { variant_id, quantity: l.qty };
  });

  const a = input.address;
  const where =
    input.delivery === 'pickup'
      ? PICKUP_ADDRESS
      : { address_1: a.address_1, address_2: a.address_2, city: a.city, province: `us-${STATE_CODES[a.state] ?? ''}`, postal_code: a.postal_code };
  const address = { first_name: a.first_name, last_name: a.last_name, company: a.company, phone: a.phone, country_code: 'us', ...where };

  const { cart } = await api<{ cart: { id: string } }>('/store/carts', {
    body: {
      region_id,
      email: input.email,
      items,
      shipping_address: address,
      billing_address: address,
      metadata: { delivery: input.delivery, marketing_opt_in: input.marketing },
    },
  });

  const { shipping_options } = await api<{ shipping_options: { id: string; type?: { code?: string } | null; name: string }[] }>(
    `/store/shipping-options?cart_id=${encodeURIComponent(cart.id)}`,
  );
  const option =
    shipping_options.find((o) => o.type?.code === input.delivery) ??
    shipping_options.find((o) => (input.delivery === 'pickup' ? /pickup/i : /ship/i).test(o.name));
  if (!option) throw new MedusaError('That delivery option isn’t available for this address', 400);
  const { cart: priced } = await api<{ cart: { item_subtotal: number; shipping_total: number; tax_total: number; total: number } }>(
    `/store/carts/${cart.id}/shipping-methods`,
    { body: { option_id: option.id } },
  );

  // Braintree when the backend has it; otherwise the system provider (pay by invoice).
  const provider = available.includes(BRAINTREE_PROVIDER)
    ? BRAINTREE_PROVIDER
    : available.includes(INVOICE_PROVIDER)
      ? INVOICE_PROVIDER
      : available[0];
  if (!provider) throw new MedusaError('No payment method is set up', 500);
  const { payment_collection } = await api<{ payment_collection: { id: string } }>('/store/payment-collections', {
    body: { cart_id: cart.id },
  });
  const session = await api<{ payment_collection: { payment_sessions: { provider_id: string; data?: { client_token?: string } }[] } }>(
    `/store/payment-collections/${payment_collection.id}/payment-sessions`,
    { body: { provider_id: provider } },
  );
  const s = session.payment_collection.payment_sessions.find((x) => x.provider_id === provider);

  return {
    cartId: cart.id,
    paymentCollectionId: payment_collection.id,
    provider,
    clientToken: s?.data?.client_token ?? null,
    totals: {
      subtotal: Number(priced.item_subtotal ?? 0),
      shipping: Number(priced.shipping_total ?? 0),
      tax: Number(priced.tax_total ?? 0),
      total: Number(priced.total ?? 0),
    },
  };
}

/**
 * Completes a prepared checkout into an order. Card mode passes the Drop-in's one-time nonce, which is handed to the
 * backend by re-creating the Braintree session with it; completing the cart then authorizes the payment.
 */
export async function completeCheckout(prepared: PreparedCheckout, nonce?: string, deviceData?: string): Promise<PlacedOrder> {
  if (prepared.provider === BRAINTREE_PROVIDER) {
    if (!nonce) throw new MedusaError('Enter your card details', 400);
    await api(`/store/payment-collections/${prepared.paymentCollectionId}/payment-sessions`, {
      body: { provider_id: BRAINTREE_PROVIDER, data: { payment_method_nonce: nonce, ...(deviceData ? { device_data: deviceData } : {}) } },
    });
  }
  const done = await api<{ type: 'order' | 'cart'; order?: PlacedOrder; error?: { message?: string } }>(
    `/store/carts/${prepared.cartId}/complete`,
    { method: 'POST' },
  );
  if (done.type !== 'order' || !done.order) {
    const m = done.error?.message || '';
    throw new MedusaError(/declin|denied|insufficient|authoriz/i.test(m) ? 'Your card was declined. Please check the details or try another card.' : m || 'The order couldn’t be completed', 400);
  }
  return done.order;
}

/** Invoice mode in one step: prepare + complete. */
export async function placeOrder(input: CheckoutInput): Promise<PlacedOrder> {
  return completeCheckout(await prepareCheckout(input));
}

/* ---------- Braintree Drop-in ---------- */

export interface DropinInstance {
  requestPaymentMethod: () => Promise<{ nonce: string; type: string; details?: Record<string, unknown>; deviceData?: string }>;
  clearSelectedPaymentMethod: () => void;
  teardown: () => Promise<void>;
}
interface DropinNamespace {
  create: (opts: Record<string, unknown>) => Promise<DropinInstance>;
}

const DROPIN_SRC = 'https://js.braintreegateway.com/web/dropin/1.44.1/js/dropin.min.js';
let dropinSdk: Promise<DropinNamespace> | null = null;

/** Braintree's hosted Drop-in (card fields live in Braintree iframes; card data never touches this site). */
export function loadDropin(): Promise<DropinNamespace> {
  dropinSdk ??= new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = DROPIN_SRC;
    el.async = true;
    el.onload = () => {
      const ns = (window as unknown as { braintree?: { dropin?: DropinNamespace } }).braintree?.dropin;
      if (ns) resolve(ns);
      else reject(new Error('Braintree did not load'));
    };
    el.onerror = () => {
      dropinSdk = null;
      reject(new Error('Braintree could not load'));
    };
    document.head.appendChild(el);
  });
  return dropinSdk;
}

/** The client token says which Braintree environment it belongs to. */
export function isSandboxToken(token: string): boolean {
  try {
    return JSON.parse(atob(token)).environment === 'sandbox';
  } catch {
    return false;
  }
}

/* ---------- Customer accounts ---------- */

export const signedIn = () => medusaEnabled && Boolean(token());

export async function signIn(email: string, password: string): Promise<void> {
  const { token: t } = await api<{ token: string }>('/auth/customer/emailpass', { body: { email, password }, auth: null });
  setToken(t);
}

export async function register(p: { first_name: string; last_name: string; email: string; password: string }): Promise<void> {
  const { token: regToken } = await api<{ token: string }>('/auth/customer/emailpass/register', {
    body: { email: p.email, password: p.password },
    auth: null,
  });
  await api('/store/customers', { body: { email: p.email, first_name: p.first_name, last_name: p.last_name }, auth: regToken });
  await signIn(p.email, p.password);
}

export function signOut(): void {
  setToken(null);
}

export interface CustomerOrder {
  id: string;
  display_id: number;
  created_at: string;
  status: string;
  fulfillment_status: string;
  total: number;
  items: { title: string; product_title?: string; quantity: number; unit_price: number; thumbnail: string | null; variant_sku?: string | null }[];
}

export async function customerOrders(): Promise<CustomerOrder[]> {
  try {
    const { orders } = await api<{ orders: CustomerOrder[] }>(
      '/store/orders?limit=50&order=-created_at&fields=id,display_id,created_at,status,fulfillment_status,total,*items',
    );
    return orders;
  } catch (e) {
    if (e instanceof MedusaError && e.status === 401) signOut();
    throw e;
  }
}

export async function customer(): Promise<{ email: string; first_name: string | null } | null> {
  if (!token()) return null;
  try {
    const { customer: c } = await api<{ customer: { email: string; first_name: string | null } }>('/store/customers/me');
    return c;
  } catch {
    signOut();
    return null;
  }
}
