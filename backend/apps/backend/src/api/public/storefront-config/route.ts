import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

/**
 * GET /public/storefront-config: the storefront's publishable API key, read by the storefront build
 * (astro.config.mjs) when PUBLIC_MEDUSA_PUBLISHABLE_KEY isn't set. A publishable key is public by design
 * (it ships in the site's JavaScript and only scopes Store API requests to the sales channel), so
 * this route needs no auth. Outside /store, so it doesn't need the key itself.
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data: keys } = await query.graph({
    entity: "api_key",
    fields: ["token", "title", "revoked_at", "created_at"],
    filters: { type: "publishable" },
  })
  const active = keys
    .filter((k) => !k.revoked_at)
    .sort((a, b) => Number(b.title === "Storefront") - Number(a.title === "Storefront"))
  if (!active.length) {
    res.status(404).json({ message: "No publishable API key" })
    return
  }
  res.json({ publishable_key: active[0].token })
}
