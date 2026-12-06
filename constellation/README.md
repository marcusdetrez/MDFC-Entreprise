# Constellation

Vue en constellation de mes activités : chaque bulle dit ce qu'il y a à faire et peut lancer son agent.

## Lancer

Double-clic sur `Constellation.command` (Mac). Il faut Node.js 18 ou plus.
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
