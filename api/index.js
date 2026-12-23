// Point d'entrée Vercel (fonction serverless) : toutes les routes /api/* arrivent ici.
import { buildApp } from "../src/index.js";
const { app } = buildApp();
export default app;
