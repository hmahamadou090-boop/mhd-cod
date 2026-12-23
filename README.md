# MHD COD – Commande avec paiement à la livraison (Niamey)

Ce dossier remplace EasySell. Il contient deux parties :

- **Le serveur** (ce dossier) : il reçoit le formulaire, recalcule le prix depuis Shopify, crée la commande Shopify, ajoute une ligne dans Google Sheets et renvoie le lien WhatsApp.
- **Le formulaire** (`theme/`) : il est déjà installé dans le thème non publié « MHD COD - copie de travail ». Les fichiers sont ici seulement comme copie de sauvegarde.

## Ce que fait `POST /api/cod-order`

1. Vérifie les champs : nom, téléphone du Niger (8 chiffres, +227 facultatif), quartier / repère, variante, quantité.
2. Lit le prix de la variante dans Shopify. Le prix envoyé par le navigateur est ignoré.
   - Prix de pack facultatif : metafield produit `mhd.cod_packs` (type JSON), par exemple
     `[{"qty":2,"price":27000,"label":"Pack duo"},{"qty":3,"price":38000,"label":"Pack famille"}]`.
     Sans ce metafield : total = quantité × prix.
3. Bloque les doublons : même téléphone + même produit dans les 10 dernières minutes (en mémoire, plus une vérification dans Shopify).
4. Crée la commande Shopify :
   - paiement « En attente » ;
   - étiquettes `COD-MHD` et `A-confirmer` ;
   - téléphone et quartier / repère dans la note et l'adresse (Niamey, Niger).
5. Ajoute une ligne Google Sheets : Date, N° commande, Nom, Téléphone, Quartier/Repère, Produit/Variante, Quantité, Total FCFA, Statut « À confirmer ».
   Si Google Sheets ne répond pas, la commande reste créée.
6. Répond en JSON avec le numéro de commande, le total, l'`eventId` du Pixel et le lien WhatsApp pré-rempli.

**Protections :**
- seuls les domaines de `ALLOWED_ORIGINS` sont acceptés (CORS) ;
- 8 commandes maximum par IP toutes les 10 minutes ;
- un champ piège bloque les robots ;
- une clé anti double clic empêche les envois en double.

## Installation (une seule fois)

### 1. Accès Shopify pour le serveur

1. Ouvrez le Dev Dashboard Shopify (https://dev.shopify.com/dashboard) avec le compte de la boutique.
2. Créez une application « MHD COD ».
3. Donnez-lui les autorisations `write_orders`, `read_orders` et `read_products`, publiez la version, puis installez-la sur MHD COLLECTION 2.
4. Dans les paramètres de l'application, copiez le **Client ID** et le **Client secret**.

Ces deux valeurs vont **uniquement** dans les variables du serveur (Vercel), jamais dans le thème ni dans ce dépôt.

### 2. Google Sheets

1. Créez une feuille Google et nommez un onglet `Commandes`. Ligne 1 : Date | N° commande | Nom | Téléphone | Quartier/Repère | Produit | Quantité | Total FCFA | Statut.
2. Dans Google Cloud :
   - créez un compte de service ;
   - activez l'API Google Sheets ;
   - téléchargez la clé JSON.
3. Partagez la feuille avec l'adresse e-mail du compte de service, en tant qu'éditeur.
4. Mettez l'identifiant de la feuille dans `GOOGLE_SHEET_ID` (c'est la partie de l'URL entre `/d/` et `/edit`). Mettez le contenu du JSON dans `GOOGLE_SERVICE_ACCOUNT_JSON`.

### 3. Mise en ligne du serveur

- **Vercel** : importez ce dossier, ajoutez les variables de `.env.example`, puis déployez. L'adresse sera `https://VOTRE-PROJET.vercel.app/api/cod-order`.
- **Railway / Render** : commande de démarrage `npm start`, mêmes variables.

Vérification : `https://.../api/health` doit répondre `{"ok":true,...}`.

### 4. Relier le thème

1. Ouvrez l'éditeur du thème « MHD COD - copie de travail ».
2. Allez sur la page Produit, puis le bloc « Formulaire COD MHD ».
3. Collez l'adresse du serveur dans le champ « Adresse du serveur de commande ».
4. Faites une commande de test depuis l'aperçu. Gardez `ALLOW_SHOPIFY_PREVIEW=true` pendant les tests.
5. Publiez le thème quand tout est bon.

### Meta Pixel

L'achat (`Purchase`, XOF, `content_ids`, `eventID` unique) est envoyé **seulement** après une commande réellement créée. Il n'est jamais envoyé deux fois pour la même commande.
- Si le Pixel est déjà installé sur la boutique, rien à faire.
- Sinon, mettez son ID dans le bloc.
- Facultatif : `META_PIXEL_ID` et `META_CAPI_TOKEN` envoient le même achat côté serveur, avec le même eventID, que Meta dédoublonne.

## Tests

```
npm install
npm test
```
