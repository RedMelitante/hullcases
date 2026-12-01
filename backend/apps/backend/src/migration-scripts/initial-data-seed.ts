import { MedusaContainer } from "@medusajs/framework"
import {
  ContainerRegistrationKeys,
  ModuleRegistrationName,
  Modules,
  ProductStatus,
} from "@medusajs/framework/utils"
import {
  createApiKeysWorkflow,
  createProductCategoriesWorkflow,
  createProductsWorkflow,
  createRegionsWorkflow,
  createSalesChannelsWorkflow,
  createShippingOptionsWorkflow,
  createStockLocationsWorkflow,
  createStoresWorkflow,
  createTaxRatesWorkflow,
  createTaxRegionsWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
  linkSalesChannelsToStockLocationWorkflow,
} from "@medusajs/medusa/core-flows"
import { CA_TAX_RATE, CATEGORIES, DELIVERY, STORE_DETAILS } from "../lib/store-config"
import catalog from "../data/catalog.json"

type CatalogProduct = (typeof catalog)[number]

/**
 * Hull Cases store setup: US region in USD, California-only sales tax, the
 * Mira Loma warehouse, "Ship to my address" (carrier rate quoted after the
 * order) and "Local pickup", and the 21 case models from the storefront's
 * src/data/catalog.json (copied to ../data/catalog.json; keep them in step).
 *
 * Runs once, as part of `medusa db:migrate`.
 */
export default async function initialDataSeed({
  container,
}: {
  container: MedusaContainer
}) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const link = container.resolve(ContainerRegistrationKeys.LINK)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const fulfillmentModuleService = container.resolve(
    ModuleRegistrationName.FULFILLMENT
  )
  const storefront = (process.env.STOREFRONT_URL ?? STORE_DETAILS.storefront_url).replace(/\/$/, "")

  logger.info("Seeding Hull Cases store...")

  // Sales channel + publishable key ---------------------------------------
  const {
    result: [salesChannel],
  } = await createSalesChannelsWorkflow(container).run({
    input: {
      salesChannelsData: [{ name: "Online Store", description: "hullcases.com" }],
    },
  })

  const {
    result: [publishableApiKey],
  } = await createApiKeysWorkflow(container).run({
    input: {
      api_keys: [{ title: "Storefront", type: "publishable", created_by: "" }],
    },
  })

  await linkSalesChannelsToApiKeyWorkflow(container).run({
    input: { id: publishableApiKey.id, add: [salesChannel.id] },
  })

  await createStoresWorkflow(container).run({
    input: {
      stores: [
        {
          name: STORE_DETAILS.name,
          supported_currencies: [{ currency_code: "usd", is_default: true }],
          default_sales_channel_id: salesChannel.id,
          metadata: { ...STORE_DETAILS },
        },
      ],
    },
  })

  // Region: United States ---------------------------------------------------
  // The system provider is "pay by invoice" until Stripe/PayPal/Braintree keys
  // are set (src/scripts/enable-stripe.ts adds those on deploy).
  const {
    result: [region],
  } = await createRegionsWorkflow(container).run({
    input: {
      regions: [
        {
          name: "United States",
          currency_code: "usd",
          countries: ["us"],
          payment_providers: ["pp_system_default"],
          automatic_taxes: true,
        },
      ],
    },
  })

  // Tax: collected in California only ---------------------------------------
  const {
    result: [usTaxRegion],
  } = await createTaxRegionsWorkflow(container).run({
    input: [{ country_code: "us", provider_id: "tp_system" }],
  })
  const {
    result: [caTaxRegion],
  } = await createTaxRegionsWorkflow(container).run({
    input: [
      {
        country_code: "us",
        province_code: "us-ca",
        parent_id: usTaxRegion.id,
        default_tax_rate: { rate: CA_TAX_RATE, code: "CA", name: "California sales tax" },
      },
    ],
  })

  // Warehouse ----------------------------------------------------------------
  const {
    result: [stockLocation],
  } = await createStockLocationsWorkflow(container).run({
    input: {
      locations: [
        {
          name: "Mira Loma",
          address: {
            address_1: "3827 Wacker Dr.",
            city: "Mira Loma",
            province: "us-ca",
            postal_code: "91752",
            country_code: "US",
          },
        },
      ],
    },
  })

  await link.create({
    [Modules.STOCK_LOCATION]: { stock_location_id: stockLocation.id },
    [Modules.FULFILLMENT]: { fulfillment_provider_id: "manual_manual" },
  })
  await linkSalesChannelsToStockLocationWorkflow(container).run({
    input: { id: stockLocation.id, add: [salesChannel.id] },
  })

  // Shipping -------------------------------------------------------------------
  const { data: shippingProfiles } = await query.graph({
    entity: "shipping_profile",
    fields: ["id"],
  })
  const shippingProfile = shippingProfiles[0]

  const fulfillmentSet = await fulfillmentModuleService.createFulfillmentSets({
    name: "Mira Loma",
    type: "shipping",
    service_zones: [
      { name: "United States", geo_zones: [{ type: "country" as const, country_code: "us" }] },
    ],
  })
  await link.create({
    [Modules.STOCK_LOCATION]: { stock_location_id: stockLocation.id },
    [Modules.FULFILLMENT]: { fulfillment_set_id: fulfillmentSet.id },
  })
  const zone = fulfillmentSet.service_zones[0]
  const storeRules = [
    { attribute: "enabled_in_store", value: "true", operator: "eq" as const },
    { attribute: "is_return", value: "false", operator: "eq" as const },
  ]

  const { result: shippingOptions } = await createShippingOptionsWorkflow(container).run({
    input: [
      {
        // The storefront says "rate calculated by carrier": the order is placed
        // at $0 shipping and the UPS / FedEx / freight rate is quoted after.
        // Switch to a carrier-rate provider (ShipStation, EasyPost, Shippo) to
        // charge it at checkout.
        name: "Ship to my address",
        price_type: "flat",
        provider_id: "manual_manual",
        service_zone_id: zone.id,
        shipping_profile_id: shippingProfile.id,
        type: {
          label: "Ship to my address",
          description: "UPS, FedEx or freight, depending on size · rate quoted by email",
          code: DELIVERY.ship,
        },
        prices: [{ currency_code: "usd", amount: 0 }],
        rules: storeRules,
      },
      {
        name: "Local pickup",
        price_type: "flat",
        provider_id: "manual_manual",
        service_zone_id: zone.id,
        shipping_profile_id: shippingProfile.id,
        type: {
          label: "Local pickup",
          description: "3827 Wacker Dr., Mira Loma, CA 91752",
          code: DELIVERY.pickup,
        },
        prices: [{ currency_code: "usd", amount: 0 }],
        rules: storeRules,
      },
    ],
  })

  // California doesn't tax separately stated shipping.
  await createTaxRatesWorkflow(container).run({
    input: [
      {
        tax_region_id: caTaxRegion.id,
        name: "California shipping (not taxable)",
        code: "CA-SHIPPING",
        rate: 0,
        rules: shippingOptions.map((o) => ({ reference: "shipping_option", reference_id: o.id })),
      },
    ],
  })

  // Categories (the shop's category pages) ----------------------------------
  const { result: categories } = await createProductCategoriesWorkflow(container).run({
    input: {
      product_categories: CATEGORIES.map((c, i) => ({
        name: c.name,
        handle: c.handle,
        is_active: true,
        is_internal: false,
        rank: i,
      })),
    },
  })
  const categoryId = (key: string) => categories.find((x) => x.handle === CATEGORIES.find((c) => c.key === key)!.handle)!.id
  const categoryIdsFor = (p: CatalogProduct) => [categoryId(p.cat), ...(p.wheels ? [categoryId("wheels")] : [])]

  // Products -------------------------------------------------------------------
  const dollars = (price: string) => Math.round(parseFloat(price.replace(/[^0-9.]/g, "")) * 100) / 100

  await createProductsWorkflow(container).run({
    input: {
      products: catalog.map((p) => ({
        title: `${p.m} Waterproof Hard Case`,
        handle: p.m.toLowerCase(),
        subtitle: `Internal ${p.inside}`,
        description: `IP67 waterproof hard case. Internal size ${p.inside} (${p.insidemm}); overall ${p.overall} (${p.overallmm}); weight ${p.lb} lb.${p.wheels ? " Wheels and pull handle." : ""}`,
        status: ProductStatus.PUBLISHED,
        shipping_profile_id: shippingProfile.id,
        thumbnail: `${storefront}${p.img}`,
        images: [{ url: `${storefront}${p.img}` }],
        category_ids: categoryIdsFor(p),
        weight: Math.round(parseFloat(p.kg) * 1000),
        options: [{ title: "Model", values: [p.m] }],
        variants: [
          {
            title: p.m,
            sku: p.m,
            options: { Model: p.m },
            // Stock isn't tracked yet: every case can be ordered.
            manage_inventory: false,
            prices: [{ currency_code: "usd", amount: dollars(p.price) }],
          },
        ],
        sales_channels: [{ id: salesChannel.id }],
        metadata: { model: p.m, img: p.img, inside: p.inside, wheels: p.wheels },
      })),
    },
  })

  logger.info(`Hull Cases seeded: region ${region.id}, ${catalog.length} products, ${categories.length} categories.`)
  logger.info(`Publishable API key: ${publishableApiKey.token}`)
}
