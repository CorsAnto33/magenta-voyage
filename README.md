# Maggie Monde (Magenta Voyage)

Application mobile (PWA) pour préparer ses voyages : carte des pays et lieux, temps de trajet (train, à pied, voiture, vélo, avion) et planning des visites jour par jour.

- 100 % gratuite, sans compte, sans serveur : les données restent sur le téléphone (sauvegarde par fichier dans « Plus »).
- Installation : ouvrir le lien dans Chrome (Android) ou Safari (iPhone) puis « Installer l'application » / « Sur l'écran d'accueil ».
- Fonctionne hors ligne une fois installée ; les zones de carte déjà consultées restent disponibles.

Services gratuits utilisés : carte © contributeurs OpenStreetMap (et CARTO), recherche Nominatim, itinéraires OSRM (routing.openstreetmap.de), horaires de train Transitous (https://transitous.org/sources/). Leaflet sous licence BSD-2.

## Charte graphique

Couleurs, polices, tailles et pictos : voir [DESIGN.md](DESIGN.md). Toutes les valeurs sont dans `tokens.css`, aperçu visuel dans `design.html`.

## Hébergement

- Adresse : https://maggiemonde.fr, hébergée gratuitement par Cloudflare (Workers, fichiers statiques) : `wrangler.jsonc`, `_headers`, `_redirects`, `.assetsignore`. Chaque fusion sur `main` est mise en ligne toute seule.
- L'ancienne adresse https://corsanto33.github.io/magenta-voyage/ (GitHub Pages) reste en ligne : elle propose de « déménager » (demenagement.js), c'est-à-dire de recopier voyages, réglages et photos gardées sur l'appareil vers la nouvelle adresse via un code.
