/**
 * Source de données de Constellation.
 * À coller dans le classeur de l'orchestrateur : Extensions > Apps Script.
 * Puis Déployer > Nouveau déploiement > Application Web
 *   - Exécuter en tant que : moi
 *   - Qui a accès : tout le monde
 * L'adresse obtenue, suivie de ?token=TON_JETON, se colle dans Réglages de Constellation.
 * Lecture seule : ce script ne modifie rien dans le classeur.
 */
const JETON = 'REMPLACE-MOI-PAR-UNE-LONGUE-PHRASE-SECRETE';
const ONGLETS = { TACHES_ORCHESTRE: 0, REGISTRE_TACHES: 0, LISTE_DU_JOUR: 300, LEAN_V2: 500 }; // 0 = tout, sinon dernières lignes

function doGet(e) {
  const sortie = ContentService.createTextOutput().setMimeType(ContentService.MimeType.JSON);
  if (JETON.indexOf('REMPLACE') === 0 || !e || e.parameter.token !== JETON) {
    return sortie.setContent(JSON.stringify({ error: 'jeton refusé' }));
  }
  const classeur = SpreadsheetApp.getActiveSpreadsheet();
  const donnees = {};
  Object.keys(ONGLETS).forEach(function (nom) {
    const feuille = classeur.getSheetByName(nom);
    if (!feuille) { donnees[nom] = []; return; }
    const lignes = feuille.getDataRange().getDisplayValues();
    const max = ONGLETS[nom];
    donnees[nom] = (max && lignes.length > max + 1) ? [lignes[0]].concat(lignes.slice(-max)) : lignes;
  });
  return sortie.setContent(JSON.stringify(donnees));
}
