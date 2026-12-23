// Démarrage classique (Railway, Render, VPS) : node server.js
import { buildApp } from "./src/index.js";
const { cfg, app } = buildApp();
app.listen(cfg.port, () => console.log(`API COD MHD prête sur le port ${cfg.port}`));
