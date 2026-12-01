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

/** Creates the Medusa cart from the browser cart, sets address + delivery, and completes it into an order. */
export async function placeOrder(input: CheckoutInput): Promise<PlacedOrder> {
  const [region_id, ids] = await Promise.all([region(), variantIds()]);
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
  await api(`/store/carts/${cart.id}/shipping-methods`, { body: { option_id: option.id } });

  // Payment: the region's first provider. Until Stripe / PayPal keys are added in the backend this is Medusa's
  // system provider, so the order is placed and payment is collected by invoice.
  const { payment_providers } = await api<{ payment_providers: { id: string }[] }>(
    `/store/payment-providers?region_id=${encodeURIComponent(region_id)}`,
  );
  const provider = payment_providers.find((p) => p.id === 'pp_system_default')?.id ?? payment_providers[0]?.id;
  if (!provider) throw new MedusaError('No payment method is set up', 500);
  const { payment_collection } = await api<{ payment_collection: { id: string } }>('/store/payment-collections', {
    body: { cart_id: cart.id },
  });
  await api(`/store/payment-collections/${payment_collection.id}/payment-sessions`, { body: { provider_id: provider } });

  const done = await api<{ type: 'order' | 'cart'; order?: PlacedOrder; error?: { message?: string } }>(
    `/store/carts/${cart.id}/complete`,
    { method: 'POST' },
  );
  if (done.type !== 'order' || !done.order) throw new MedusaError(done.error?.message || 'The order couldn’t be completed', 400);
  return done.order;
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
