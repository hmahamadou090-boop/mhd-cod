// Assemble l'application à partir des variables d'environnement.
import { loadConfig, configProblems } from "./config.js";
import { createShopifyClient } from "./shopify.js";
import { createSheetsClient } from "./sheets.js";
import { createApp } from "./app.js";

export function buildApp(env = process.env) {
  const cfg = loadConfig(env);
  const problems = configProblems(cfg);
  if (problems.length) console.warn("Configuration incomplète :", problems.join(" ; "));
  return { cfg, app: createApp({ cfg, shopify: createShopifyClient(cfg), sheets: createSheetsClient(cfg) }) };
}
