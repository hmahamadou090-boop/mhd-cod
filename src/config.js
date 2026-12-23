// Lecture et contrôle de la configuration (variables d'environnement uniquement : aucun secret dans le code).
function list(v) {
  return (v || "").split(",").map((s) => s.trim()).filter(Boolean);
}

export function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT || 3000),
    shopDomain: (env.SHOPIFY_STORE_DOMAIN || "").replace(/^https?:\/\//, "").replace(/\/$/, ""),
    apiVersion: env.SHOPIFY_API_VERSION || "2026-10",
    adminToken: env.SHOPIFY_ADMIN_TOKEN || "",
    clientId: env.SHOPIFY_CLIENT_ID || "",
    clientSecret: env.SHOPIFY_CLIENT_SECRET || "",
    allowedOrigins: list(env.ALLOWED_ORIGINS),
    allowShopifyPreview: env.ALLOW_SHOPIFY_PREVIEW === "true",
    orderTag: env.ORDER_TAG || "COD-MHD",
    deliveryFee: Number(env.DELIVERY_FEE || 0),
    deliveryCity: env.DELIVERY_CITY || "Niamey",
    duplicateWindowMin: Number(env.DUPLICATE_WINDOW_MINUTES || 10),
    maxQuantity: Number(env.MAX_QUANTITY || 10),
    rateLimitMax: Number(env.RATE_LIMIT_MAX || 8),
    rateLimitWindowMin: Number(env.RATE_LIMIT_WINDOW_MINUTES || 10),
    whatsappNumber: (env.WHATSAPP_NUMBER || "").replace(/\D/g, ""),
    sheetId: env.GOOGLE_SHEET_ID || "",
    sheetRange: env.GOOGLE_SHEET_RANGE || "Commandes!A:I",
    googleServiceAccount: env.GOOGLE_SERVICE_ACCOUNT_JSON || "",
    sheetsWebhookUrl: env.GOOGLE_SHEETS_WEBHOOK_URL || "",
    sheetsWebhookToken: env.GOOGLE_SHEETS_WEBHOOK_TOKEN || "",
    metaPixelId: env.META_PIXEL_ID || "",
    metaCapiToken: env.META_CAPI_TOKEN || "",
    metaTestEventCode: env.META_TEST_EVENT_CODE || "",
    testMode: env.COD_TEST_MODE === "true",
    trustProxy: env.TRUST_PROXY || "1",
  };
}

export function configProblems(cfg) {
  const p = [];
  if (!cfg.shopDomain) p.push("SHOPIFY_STORE_DOMAIN manquant");
  if (!cfg.adminToken && !(cfg.clientId && cfg.clientSecret))
    p.push("SHOPIFY_ADMIN_TOKEN ou SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET manquants");
  if (!cfg.allowedOrigins.length) p.push("ALLOWED_ORIGINS manquant");
  return p;
}
