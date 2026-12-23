// Script à coller dans Google Sheets : Extensions > Apps Script.
// Remplacez MOT_DE_PASSE par la même valeur que GOOGLE_SHEETS_WEBHOOK_TOKEN dans Vercel.
var MOT_DE_PASSE = 'MOT_DE_PASSE';
var ENTETES = ['Date', 'N° commande', 'Nom', 'Téléphone', 'Quartier / Repère', 'Produit / Variante', 'Quantité', 'Total FCFA', 'Statut'];

function doPost(e) {
  var data = JSON.parse(e.postData.contents);
  if (data.token !== MOT_DE_PASSE) return reponse({ ok: false, error: 'refusé' });
  var classeur = SpreadsheetApp.getActiveSpreadsheet();
  var feuille = classeur.getSheetByName('Commandes') || classeur.insertSheet('Commandes');
  if (feuille.getLastRow() === 0) {
    feuille.appendRow(ENTETES);
    feuille.getRange(1, 1, 1, ENTETES.length).setFontWeight('bold');
    feuille.setFrozenRows(1);
  }
  var valeurs = (data.values || []).slice(0, ENTETES.length).map(function (v) { return v == null ? '' : v; });
  feuille.appendRow(valeurs);
  return reponse({ ok: true });
}

function reponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
