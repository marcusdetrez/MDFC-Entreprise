# Constellation

Vue en constellation de mes activités : chaque bulle dit ce qu'il y a à faire et peut lancer son agent.

## Lancer

Double-clic sur `Constellation.command` (Mac) ou `Constellation.bat` (Windows). Il faut Node.js 18 ou plus.
Depuis VS Code : ouvrir le dossier `constellation`, puis dans le terminal `npm start` et aller sur http://localhost:4317.
Au premier lancement, macOS peut demander une confirmation : clic droit → Ouvrir.

## Ce que fait chaque fichier

- `constellation.json` — les bulles (titre, description, étapes, commande, mots-clés d'agenda, statut). Tout se modifie depuis la fenêtre.
- `server.js` — serveur local, accessible uniquement depuis ce Mac.
- `config.local.json` — créé par Réglages : adresse iCal de l'agenda, dossier de travail, lanceur. Jamais envoyé sur Git.

## Lancer un agent

Le bouton « Lancer l'agent » exécute `claude -p "<commande de la bulle>"` sur le Mac.
Les champs entre accolades, par exemple `{période}`, sont demandés avant le lancement.
Le lanceur se change dans Réglages (un argument par ligne).

## Agenda

Réglages → coller l'adresse secrète iCal de Google Agenda. Un événement s'accroche à la bulle
dont le titre ou un mot-clé apparaît dans son intitulé. « Planifier dans l'agenda » ouvre
Google Agenda avec le titre de la bulle déjà rempli.

## Brancher l'orchestrateur

La constellation peut se construire en direct depuis le classeur de l'orchestrateur
(onglets `TACHES_ORCHESTRE`, `LEAN_V2`, `REGISTRE_TACHES`, `LISTE_DU_JOUR`) :

1. Ouvrir le classeur → Extensions → Apps Script, coller `apps_script/ConstellationSource.gs`,
   remplacer le jeton par une longue phrase secrète.
2. Déployer → Nouveau déploiement → Application Web (exécuter en tant que : moi ; accès : tout le monde).
3. Coller l'adresse obtenue, suivie de `?token=LE_JETON`, dans Réglages.

Le script ne fait que lire. Les données du classeur ne sont jamais écrites dans ce dépôt :
elles restent en mémoire, et les commandes modifiées vont dans `overlay.local.json` (ignoré par Git).

Ce que la fenêtre en tire :

- groupes → projets → tâches, avec statut, priorité, échéance, blocage, prochaine action et historique ;
- l'ordre conseillé (numéros sur les bulles), calculé à partir de la priorité, de l'échéance,
  du statut, de l'ancienneté du dernier mouvement et des créneaux d'agenda du jour ;
- les routines : prochain passage, derniers passages, et alerte si un passage prévu manque ;
- les décisions en attente de la dernière liste du jour.
