# Charte graphique de Magenta Voyage

Une table de voyage : une carte punaisée, de la ficelle de couleur, des billets, un agenda, un album, des post-it.
Le papier est peint à l'aquarelle pastel et écrit à l'encre prune. C'est un cadeau pour Magenta : chaque écran doit avoir l'air
fait pour elle, jamais sorti d'un modèle.

**Le principe qui décide de tout** : on montre des **objets réels qu'on manipule comme en vrai** (on plante une punaise,
on composte un billet, on tourne une page, on froisse une feuille). On ne fait **pas** un look « dessiné à la main » ou
« gribouillé » : les objets ont du volume, une ombre, une matière (laiton, cuir, papier thermique), et réagissent au doigt.
Voir §12 et §13.

- **Toutes les valeurs** vivent dans [`tokens.css`](tokens.css). On change une couleur, une police ou une taille là, et toute l'app suit.
- **Les pictos** vivent dans `index.html`, dans le bloc `<svg>` caché du haut (`<symbol id="i-…">`).
- **L'aperçu visuel** de tout ce qui suit : [`design.html`](design.html) (à ouvrir dans le navigateur, en ligne : `/magenta-voyage/design.html`).

## 1. Ce qu'on fait, ce qu'on ne fait pas

| On fait | On ne fait pas |
|---|---|
| Arrondis irréguliers, chaque coin différent (`--radius-*`) | Ronds parfaits, pilules `border-radius: 999px`, pastilles derrière les onglets |
| Onglet ou mode choisi : souligné au pinceau (`--brush`) | Fond coloré plein, bouton « pilule » actif |
| Titres et chiffres clés à la main (Caveat) | Titres en gras sans-serif façon tableau de bord |
| Icônes au trait fin (1,6), couleur de l'encre | Emojis dans l'interface, icônes pleines ou colorées |
| Lavis doux en dégradé radial (`--wash-*`) | Gros boutons à dégradé vif, néons, ombres noires |
| Ombres teintées prune (`--shadow-*`) | `rgba(0,0,0,…)` |
| Textes en phrases naturelles (« Rien de prévu ce jour-là ») | Jargon technique, MAJUSCULES, points d'exclamation |
| Un rouge brique discret, souligné, pour supprimer | Bouton rouge vif |
| Des objets avec volume, matière et ombre prune, qu'on touche (punaise, billet, post-it) | Des dessins plats « faits main », des gribouillis, du clip-art |
| Une petite animation qui imite le geste réel (planter, composter, froisser, tamponner) | Des animations gratuites qui rebondissent ou clignotent |
| Les mots doux : « Ranger » une photo, « Rien de prévu ce jour-là » | « Supprimer » une photo, messages d'erreur techniques |

Les drapeaux de pays (emojis drapeaux) restent autorisés dans les listes de pays : c'est une donnée, pas une décoration.

## 2. Couleurs

### Palette de base

| Token | Valeur | Usage |
|---|---|---|
| `--paper` | `#fdfbf9` | Fond, feuilles, fenêtres |
| `--paper-2` | `#f8f3f2` | Fond de carte, cadre des photos |
| `--ink` | `#3e2a3f` | Texte principal, bouton principal (encre prune) |
| `--ink-soft` | `#7a6879` | Texte secondaire |
| `--ink-quiet` | `#9a8b98` | Onglet ou mode non choisi |
| `--ink-faint` | `#b8abb6` | Placeholder, pointillés, crédits photo |
| `--magenta` | `#c45a8c` | Accent : liens, « + ajouter », focus, trajet libre |
| `--magenta-brush` | `#e58fb4` | Trait du pinceau sous l'onglet actif |
| `--rose` `--lavender` `--sky` `--mint` `--peach` `--butter` | pastels | Lavis de fond (jamais pour du texte) |
| `--brick` | `#9b3a33` | Supprimer, erreur |
| `--line` | `#eadfe6` | Bord des champs |
| `--gps` | `#1e88e5` | Seulement le point « ma position » |

### Rôles

Dans le CSS des écrans, préférer les rôles aux couleurs brutes : `--c-text`, `--c-text-soft`, `--c-text-quiet`, `--c-text-faint`, `--c-accent`, `--c-danger`, `--c-field-border`, `--c-field-bg`, `--c-rule` (pointillés entre lignes), `--c-rule-strong` (contour bouton secondaire), `--c-backdrop`.

### Transparence

Chaque couleur principale a ses canaux : `--ink-rgb`, `--paper-rgb`, `--magenta-rgb`, `--rose-rgb`, `--sky-rgb`, `--mint-rgb`, `--peach-rgb`, `--butter-rgb`, `--lavender-rgb`.

```css
background: rgb(var(--rose-rgb) / .45);
/* pour n'importe quel token, y compris les teintes des jours : */
background: color-mix(in srgb, var(--day-3) 55%, transparent);
```

### Teintes des jours et punaises

Chaque jour du planning a sa couleur : tête des punaises sur la carte, goutte devant le lieu, liseré du jour, onglet de l'agenda, liseré du ticket de caisse.

**Punaises** (`pinIcon` dans app.js, copie dans voir.js) : tête ronde de la couleur du jour avec reflet, longue aiguille `--pin-needle`, ombre portée floue (`#pin-soft`). Un lieu pas encore placé dans un jour a une punaise **magenta pastel** `--pin-unplaced` ; la punaise temporaire « + » est `--pin-new`. Elles rapetissent quand on dézoome (`--pin-scale` : 1 dès le zoom 12, 0,4 au zoom 4, numéro caché sous 0,62) et se plantent avec une petite animation à l'ajout. Lieu visité : tête pâlie, numéro barré.
**Logement** (`stayIcon` dans prep.js) : petite maison lilas `--day-5`, ficelle nouée sous le toit. Comme une punaise, « Déplacer le point » dans sa bulle la soulève et on la fait glisser ; l'adresse est relue à l'endroit posé.
Les trajets sur la carte sont une **ficelle** tendue de punaise en punaise, **une laine par jour** : la teinte du jour (`--day-N`) en plus soutenu, saturation et clarté fixes `--yarn-day` (brins) et `--yarn-day-core` (âme), pour qu'elle se voie sur la carte pastel (`woolOf` dans app.js, copie dans voir.js et design.html). Un itinéraire libre de l'onglet Trajets, qui n'est d'aucun jour, garde la ficelle rouge `--yarn`. Elle est nouée sur l'aiguille, avec son ombre sur la carte (`drawYarn` dans app.js, styles dans objets.css).
`--day-1` à `--day-12` (rose, bleu, vert, pêche, lavande, turquoise, corail, ocre, pervenche, anis, mauve, ciel), puis on reboucle.
`--day-none` (gris rosé) pour un lieu pas encore placé. On peut en ajouter (`--day-13`…) : app.js les compte tout seul.

En JavaScript, ne jamais écrire de couleur : `tok('day-3')`, `tok('ink')`, `tok('magenta')` (fonction en haut de app.js) lit la valeur dans tokens.css.

### Lavis (fonds peints)

| Token | Où |
|---|---|
| `--wash-tape` | Ruban adhésif jaune → pêche → rose (titre du voyage) |
| `--wash-label` | Étiquette jaune → rose posée sur une photo |
| `--wash-tape-mint` | Ruban vert → bleu (conseil d'installation) |
| `--wash-sky` | Carte de résultat (durée d'un trajet) |
| `--wash-mint` | Encadré d'information positive |
| `--wash-butter` | Message flottant (toast) |
| `--wash-current` | Élément sélectionné dans une liste |
| `--wash-note` | Note manuscrite d'un lieu |
| `--wash-card` | Carte blanche translucide dans une liste |
| `--wash-sheet`, `--wash-dialog` | Taches rose et bleue dans les coins de la feuille et des fenêtres |

## 3. Typographie

Deux voix seulement, toutes deux dans `fonts/` (aucune requête à Google Fonts) :

- **La main** `--font-hand` (Caveat 600/700) : titres, onglets, noms de jour, heures, chiffres clés, liens « + ajouter ».
- **Le texte** `--font-text` (Nunito 400/600/700/800) : tout ce qui se lit en phrases, boutons, champs.
- **Une seule exception** : `--font-receipt` (monospace du système), uniquement pour ce qui est *imprimé par une machine* : tickets de caisse du budget, bande lisible par machine du passeport.

La liste « Avant de partir » est écrite à la main (Caveat `--hand-sm`) comme sur un vrai bout de papier.

| Main | Taille | Exemple | | Texte | Taille | Exemple |
|---|---|---|---|---|---|---|
| `--hand-xs` | 18 | numéro d'étape | | `--text-2xs` | 11 | crédits |
| `--hand-sm` | 20 | numéro des punaises, heure | | `--text-xs` | 12 | sous-ligne |
| `--hand-md` | 23 | onglets | | `--text-sm` | 13 | texte discret |
| `--hand-lg` | 26 | titre de section, jour | | `--text-md` | 14 | popup, note |
| `--hand-xl` | 30 | titre de fenêtre | | `--text-base` | 15 | corps |
| `--hand-display` | 40 | grosse durée | | `--text-lg` | 16 | champs (évite le zoom iPhone) |

Graisses : `--weight-regular` 400, `--weight-semi` 600, `--weight-bold` 700. Caveat toujours en 600 ou 700.
Interlignes : `--leading-tight` 1.05 (titres main), `--leading-snug` 1.2, `--leading-body` 1.45, `--leading-loose` 1.6.

**Changer de police** : déposer les .woff2 dans `fonts/`, modifier les `@font-face` et `--font-hand` / `--font-text` dans tokens.css, puis la liste `SHELL` de sw.js et les `<link rel="preload">` d'index.html.

## 4. Espacements

`--space-1` 2 · `--space-2` 4 · `--space-3` 6 · `--space-4` 8 · `--space-5` 10 · `--space-6` 12 · `--space-7` 14 · `--space-8` 16 · `--space-9` 18 · `--space-10` 22 · `--space-11` 28 (px).
Marge intérieure d'une feuille : `--space-8`. Entre deux éléments d'une ligne : `--space-4`. Les décalages optiques de 1 à 3 px (positionnement d'un picto, d'un trait) peuvent rester en dur.

## 5. Formes

| Token | Pour |
|---|---|
| `--radius-blob` | Cartes, popups, recherche, toast |
| `--radius-dialog` | Fenêtres |
| `--radius-field` | Champs de saisie |
| `--radius-btn` | Boutons |
| `--radius-photo`, `--radius-photo-sm`, `--radius-thumb` | Photos, de la plus grande à la vignette |
| `--radius-stroke` | Liseré coloré vertical (jour, catégorie) |
| `--radius-pebble` | Boutons flottants de la carte (galet) |
| `--radius-drop` | Goutte de couleur devant un lieu |

Contours : `--border` (1,5 px). Pointillés entre lignes : `--border-dashed`.

## 6. Ombres et textures

Ombres : `--shadow-sm` (bouton flottant), `--shadow-md` (popup, résultat, toast), `--shadow-lg` (fenêtre), `--shadow-sheet` et `--shadow-tape` (à mettre dans `filter:`).

Textures : `--grain` (papier, à superposer : `background: var(--paper) var(--grain)`), `--deckle` (bord déchiré du haut de la feuille), `--brush` (coup de pinceau sous l'élément choisi), `--tape-edge` (bords dentelés du ruban, dans `clip-path`), `--map-tiles-filter` (carte OSM passée à l'aquarelle).
Fonds de carte (sélecteur en haut à droite) : **Normal** (OSM adoucie à l'aquarelle par `--map-tiles-filter`, par défaut ; s'appelait « Aquarelle ») et **Satellite** (photos Esri, sans filtre, noms de rues et quartiers par-dessus ; classe `.map-sat` sur la carte). Pas d'autre fond : la carte OSM brute « Détaillée » a été retirée le 9/12.
Filtres SVG dans index.html : `#wc-edge` (bords baveux des gouttes) et `#wc-stroke` (trait de pinceau des itinéraires).

Les couleurs à l'intérieur des textures ne peuvent pas lire les variables : si on change `--magenta-brush`, remplacer aussi `%23e58fb4` dans `--brush`.

## 7. Pictos

Trait fin, sans remplissage, bouts arrondis, dessinés sur une grille de 24. Taille `--icon-size` (20 px, 15 px pour `--icon-size-sm`), épaisseur `--icon-stroke` (1,6), couleur = celle du texte.

Disponibles : `pencil` (modifier), `trash` (supprimer), `map` (voir sur la carte), `route` (ordre le plus court), `up`, `down`, `search`, `locate` (ma position), `fit` (tout voir), `swap` (inverser), `camera` (photo), `widen` (agrandir la feuille), `close` (fermer).

- Utiliser : `icon('pencil')` dans app.js, ou `<svg class="ic"><use href="#i-pencil"/></svg>` en HTML.
- Changer un picto : remplacer le `<path>` de son `<symbol>` dans index.html. Tous les écrans suivent.
- Ajouter un picto : nouveau `<symbol id="i-nom" viewBox="0 0 24 24">` dans le même style (trait seul, 1 ou 2 chemins).
- Un bouton-picto fait au moins `--tap-size` (36 px) et a toujours un `aria-label` en français.
- Zone touchable d'au moins `--tap-min` (44 px) : les petits boutons gardent leur dessin, un `::before` invisible agrandit la zone (style.css). Une punaise choisie se soulève du papier (ombre plus loin), jamais de halo lumineux.
- Petit texte (≤ 16 px) en `--ink-soft` au plus clair ; `--ink-quiet` seulement pour les grands titres à la main, `--ink-faint` jamais pour du texte à lire.

## 8. Composants

| Classe | Rôle | Règles |
|---|---|---|
| `.btn` | Action principale | Fond encre, texte papier. Un seul par zone. |
| `.btn.ghost` / `.btn.light` | Action secondaire | Contour fin encre |
| `.btn.small` | Bouton dans une ligne | |
| `.btn.danger` | Supprimer | Texte brique souligné, pas de fond |
| `.text-link` | Petite action dans un texte | Magenta souligné |
| `.add-link` | « + ajouter un jour » | Main, magenta |
| `.icon-btn` | Picto seul | Encre douce, `aria-label` obligatoire |
| `.fab` | Bouton flottant sur la carte | Galet de papier |
| `.tabs button` / `.mode` | Onglet / choix | Actif = encre + pinceau ; inactif = `--ink-quiet` |
| `.place` | Ligne de lieu | Goutte `.dot` à la couleur du jour, nom, sous-ligne |
| `.day` | Page de jour du planning | Liseré `--day` à gauche, titre à la main |
| `.leg` | Trajet entre deux lieux | Pointillés verticaux, durée en gras |
| `.result-card`, `.install-card` | Encadré peint | `--radius-blob` + un lavis |
| `.trip-btn`, `.install-hint`, `.street-main span` | Ruban adhésif / étiquette | Légèrement de travers (rotation ±1,5°) |
| `.toast` | Message passager | Lavis beurre, de travers |
| `dialog` | Fenêtre | `--radius-dialog`, tache rose, grain |
| `.empty-state` | Écran vide | Une phrase à la main + une explication simple |
| `.muted` | Texte secondaire | |
| `.can-copy` | Texte qu'on peut sélectionner et copier | Tout le reste de l'interface ne se sélectionne pas (`user-select: none` sur `body`, comme une vraie app). Champs de saisie toujours sélectionnables ; `.can-copy` seulement pour adresse, notes, journal, nom local. |

Un nouvel écran réutilise ces classes avant d'en inventer. S'il faut un nouveau composant : ses couleurs, tailles et arrondis viennent des tokens, et on l'ajoute à ce tableau et à design.html.

## 9. Mouvement, plans, écrans

- Durées : `--dur-fast` (.25 s), `--dur-sheet` (.3 s), courbe `--ease-paper`. Appui : `scale(var(--press-scale))`. Tout est coupé si le téléphone demande moins d'animations.
- Superposition : `--z-map` < `--z-fab` < `--z-sheet` < `--z-topbar` < `--z-toast`.
- Téléphone d'abord : la feuille monte du bas. Baissée au plus bas, il ne reste que la poignée et les onglets (`--sheet-min` mesuré en JS), plus rien ne dépasse dessous.
- Toucher à côté d'une fenêtre ou d'une feuille la ferme.
- À partir de 900 px (ordinateur) : soit le « petit bureau » (§12), soit le carnet à gauche, de largeur `--panel-w` réglable à la souris.
- À partir de 1024 px avec une souris, les textes et pictos montent d'un cran (tokens §12).

## 10. Valeurs qu'on ne peut pas mettre en variable

À changer à la main si on change la couleur correspondante :

- Couleur de la barre du téléphone `--theme` (`#f7d6e3`) : `<meta name="theme-color">` d'index.html et `theme_color` de manifest.webmanifest. Fond de démarrage `--paper` : `background_color` du manifeste.
- Icônes de l'app (`icons/*.png`) : la **même punaise** que sur la carte (dessin de `pinIcon` agrandi, tête `--magenta-brush`), plantée dans une carte pastel avec un bout de ficelle rouge. Source : `icons/source/icone-punaise.svg`, PNG rendus à partir de ce SVG. Sur iPhone, il faut supprimer puis réinstaller l'app pour voir une nouvelle icône.
- Couleurs dans les data-URI des textures (voir §6).

## 11. Checklist avant de pousser un écran

- [ ] Aucune couleur, police ou taille de texte écrite en dur (`grep -nE "#[0-9a-f]{3,6}|rgba\(|font-size: [0-9]"` sur le fichier).
- [ ] Toute nouvelle page HTML charge `tokens.css` avant ses autres feuilles de style.
- [ ] Nouveau fichier ajouté à `SHELL` dans sw.js, et `VERSION` incrémentée.
- [ ] Pas d'emoji, pas de pilule, pas de pastille derrière un onglet.
- [ ] Textes lisibles : encre ou encre douce sur papier, jamais de pastel pour du texte.
- [ ] Un nouvel objet : vrai volume et vraie matière, pas un dessin « fait main » ; ses valeurs dans tokens §14, ses styles dans objets.css, une ligne dans le tableau du §13 et une démo dans design.html.
- [ ] Titres, onglets et boutons ne se sélectionnent pas (rien à faire, c'est hérité) ; un texte à copier reçoit `.can-copy`.
- [ ] Le passeport ne se touche pas (Magenta l'adore).
- [ ] Après la fusion de deux branches : vérifier que tokens.css a autant de `{` que de `}`.

## 12. Le petit bureau (desktop.js, desktop.css, tokens §13)

Sur ordinateur, chaque partie de l'app est une **feuille posée sur la carte**, comme des post-it sur une table :
on la prend par son ruban adhésif pour la déplacer, par le coin corné (`--desk-fold`) pour la redimensionner.
Les feuilles du dessous penchent un peu (`--desk-tilt`), celle qu'on soulève a une ombre plus grande (`--desk-shadow-lift`).

| Feuille | Papier |
|---|---|
| Lieux | `--desk-paper-places` (tache rose) |
| Planning | `--desk-paper-plan` (tache bleue) |
| Trajets | `--desk-paper-times` (bleu et lavande) |
| Préparer | `--desk-paper-prep` : un vrai post-it jaune, sans ruban |
| Carnet | `--desk-paper-carnet` (pêche et rose) |
| Plus | `--desk-paper-more` (vert d'eau) |

- **Le texte suit la taille de la feuille** : réduire une feuille rapetisse tout son contenu (texte, pictos), entre `--desk-zoom-min` (0,5) et `--desk-zoom-max` (1,7). Plus petite taille : `--desk-min-w` × `--desk-min-h`.
- **Téléphone** : « Vue bureau » s'active dans Plus (désactivée au départ). Feuilles de départ petites : `--desk-phone-w` (78 % de la largeur) × `--desk-phone-h` (42 % de la hauteur).
- Positions et tailles retenues dans `localStorage` « mv.desk.v1 ».

## 13. Les objets réels (objets.js, objets.css, tokens §14)

Chaque objet a été choisi par Anthony. Ses couleurs et tailles sont dans tokens.css §14, ses styles dans objets.css.

| Objet | Où dans l'app | Comme en vrai | Tokens |
|---|---|---|---|
| **Punaises** | Lieux sur la carte | Tête ronde couleur du jour, longue aiguille, ombre ; magenta pastel si pas encore placée ; rapetissent au dézoom | `--pin-needle`, `--pin-unplaced`, `--pin-new`, `--day-*` |
| **Ficelle** | Trajets sur la carte | Une laine par jour, de la teinte du jour (rouge pour un itinéraire libre). Fil de laine torsadé à deux brins, nouée sur l'aiguille, qui s'affaisse un peu entre deux punaises, avec son ombre floue sur la carte | `--yarn-day`, `--yarn-day-core`, `--yarn`, `--yarn-dark`, `--yarn-weight`, `--yarn-knot-*`, `--yarn-shadow-*` |
| **Billets à composter** | Trajets en train ou en avion du planning | Billet guilloché, talon perforé ; on le composte une fois le trajet fait (trou + date imprimée) | `--ticket-train`, `--ticket-avion`, `--ticket-guilloche`, `--ticket-stub`, `--ticket-notch` |
| **Carte d'embarquement** | Trajets en avion du planning | Même billet, lavande et rose, titré « avion » ; vol, heure de décollage, porte et siège recopiés du vrai billet, imprimés à la machine (`--font-receipt`) ; talon « embarquer », puis « embarqué » + date | `--ticket-avion`, `--ticket-field`, `--font-receipt` |
| **Avion en papier** | Ficelle d'un trajet en avion | La ficelle d'un vol est bien tendue et un avion en papier plié y est accroché au milieu, tourné dans le sens du vol, avec son ombre (lampe en haut à gauche) | `--plane-paper`, `--plane-fold`, `--plane-keel`, `--plane-crease`, `--plane-drop` |
| **Petit train en bois** | Ficelle d'un trajet en train (« Pied + train » dès 1,5 km, ou train choisi) | Une locomotive jouet en bois laqué magenta, roues posées sur la ficelle au milieu, roulant vers la punaise suivante, même ombre que l'avion. Seulement si le fil fait plus de 90 px à l'écran | `--train-paint`, `--train-wood`, `--train-wheel`, `--train-glass`, `--train-edge` |
| **Agenda à spirale** | Planning | Une page par jour, on feuillette ; onglets intercalaires aux couleurs des jours ; lignes et spirale de métal | `--agenda-spiral`, `--agenda-line`, `--agenda-step`, `--agenda-paper` |
| **Signet** | Planning | Ruban de satin cousu dans la reliure sur la page d'aujourd'hui, un bout dépasse de son onglet ; pendant le voyage l'agenda s'ouvre sur cette page (10/12) | `--signet`, `--signet-w`, `--signet-h`, `--signet-notch` |
| **Fiche du jour** | Planning | Fiche bristol tenue par un trombone en haut du planning, le jour même et la veille : départ, prochain lieu, prochain billet pas encore composté (voie, voiture, place), météo, hôtel du soir. Rien à saisir en plus (10/12) | `--bristol`, `--bristol-rule`, `--clip-w`, `--clip-h` |
| **Pochette à billets** | Préparer › Billets, fiche du jour | Pochette en papier kraft, les billets (captures d'écran) dépassent du haut aux couleurs de leur jour ; toucher = billet en plein écran sur fond blanc, écran allumé, glisser pour le suivant. Image sur l'appareil seulement (10/12) | `--kraft`, `--kraft-dark`, `--kraft-ink` |
| **Fiche « En cas de souci »** | Préparer › Billets, sous la pochette | Bristol (`--bristol`) avec un filet brique à gauche : numéros d'urgence et ambassade des pays du voyage, la France en dernier, opposition carte bancaire. Numéros en `--font-receipt`, touchables (appel). Vérifiés le 11/12/2026 : les revoir s'ils changent (table `SOS` de pochette.js) | `--bristol`, `--bristol-rule`, `--brick` |
| **Post-it** | Agenda (jour de pluie), note « hors ligne » scotchée | Papier jaune collé de travers, bande de colle en haut | `--postit`, `--postit-glue`, `--postit-tilt`, `--note-tape` |
| **Album photo** | Carnet | Couverture en toile, pages crème, coins photo collés ; on tourne les pages au doigt ou à la souris (double page dès 900 px) | `--album-cloth`, `--album-cloth-weave`, `--album-page`, `--album-corner`, `--album-mat`, `--album-turn`, `--album-ratio` |
| **Passeport à tampons** | Carnet (pays visités) | Cuir prune doré à chaud, page d'identité au nom de Magenta, un tampon par pays qui s'abat sur la page, à la date d'arrivée notée sur la carte du monde (toucher un tampon = changer sa date ; toucher la photo d'identité = en choisir une, photo ou avatar, gardée dans la synchro). **Ne pas changer son apparence** : Magenta l'adore | `--passport-*`, `--stamp-ink-1…5`, `--stamp-wood*` |
| **Enveloppe scellée** | Partage du voyage | La carte glisse dans l'enveloppe, cachet de cire, elle s'envole | `--env-paper`, `--env-inside`, `--env-seal`, `--env-w` |
| **Corbeille** | Tout ce qu'on supprime (lieu, jour, ligne de liste…) | La feuille est froissée en boule et jetée dans une corbeille (`crumple` dans app.js) | `--day-8` (osier), ombres prune |
| **Coche au stylo bleu** | « Avant de partir » | Liste simple écrite à la main ; la case est imprimée, la coche est un vrai trait de stylo bille qui déborde un peu | `--pen-ink` |
| **« Visité le » au stylo** | Fiche d'un lieu, bloc « Mon carnet » | Comme un formulaire papier : « Visité le » imprimé, la date écrite à la main au stylo bille bleu sur une ligne pointillée, un peu penchée. Cocher écrit la date du jour ; toucher la date ouvre le calendrier du téléphone pour en mettre une autre (visite notée après coup). Aussi dans « Modifier » (« Déjà visité, le … ») | `--pen-ink`, `--ink-quiet`, `--font-hand` |
| **Tickets de caisse agrafés** | Budget, jour par jour | Papier thermique, bas déchiré en dents de scie, plusieurs tickets agrafés en liasse, code-barres au liseré du jour | `--font-receipt`, `--receipt-paper`, `--receipt-ink`, `--staple` |
| **Bloc-notes ligné** | « Coller un programme » | Lignes bleues et marge rose ; on y colle la liste, puis on la relit sur la même feuille, coche au stylo bleu, petite punaise à la couleur du jour (§17) | `--notepad-line`, `--notepad-margin`, `--notepad-step`, `--pen-ink` |
| **Notes au crayon** | Agenda : repas, trajets, lignes sans lieu | Écrites à la mine de crayon entre deux lieux, sans punaise ; heure prévue non tenue soulignée en brique | `--pencil`, `--late` |

Essayés puis **retirés** : étiquettes de bagage sur la checklist (bizarre sur une feuille déjà post-it), volet entièrement caché sur téléphone.

## 14. Les mots

- Une photo, on la **range** (« Ranger », « Vraiment la ranger ? »), on ne la supprime jamais dans le texte, et pas de corbeille pour les photos. Les photos d'un lieu retiré du voyage restent dans l'album.
- Pour le reste, « Supprimer » en brique soulignée, puis la feuille part à la corbeille.
- Le prénom de la voyageuse est **Magenta** (titulaire du passeport, textes personnels).
- Catégories de dépense, dans cet ordre : Transport, **Logement**, Entrée, Repas, Achats, Autre. Dans les barres du budget : « Trains et transports », « Logement », « Entrées et visites »… Les hôtels de l'onglet Hôtels comptent en Logement (même lavis `--day-5`) ; quand on choisit Logement dans une dépense, une phrase rappelle lesquels sont déjà comptés, pour ne pas les noter deux fois.
- « Qui doit quoi » : chaque dette a un lien « C'est remboursé » (montant prérempli, modifiable pour un remboursement partiel). Les remboursements faits s'écrivent dessous, cochés au stylo bleu (`--pen-ink`, même coche que « Avant de partir »), avec leur date ; ils ne changent pas le total du voyage. Quand tout est réglé : « Tout le monde est quitte. »
- Phrases naturelles, à la deuxième personne de politesse ou sans sujet : « Rien de prévu ce jour-là », « Tout est prêt. ».

## 15. La lumière (tokens §7, objets.css « LUMIÈRE »)
Une seule lampe, en haut à gauche, pour toute l'app. Toute nouvelle ombre tombe donc vers le bas et un peu à droite, en deux couches (contact net + ombre douce) : utiliser --shadow-sm/md/lg ou --desk-drop, jamais `0 Ypx` centré.
- --edge-light : tranche éclairée des papiers (dialogues, popups, résultats, toast, feuilles du bureau).
- --pebble-light : boutons ronds bombés comme des galets (enfoncés au toucher).
- --lamp : lumière chaude sur la carte, coins éloignés un peu dans l'ombre (#map::after, sous les punaises).
- --gloss : reflet en diagonale sur les tirages de l'album ; la toile de la couverture prend aussi la lumière.

## 16. Se déplacer avec l'app (nav.js, nav.css, tokens §15)
Demandé par Anthony le 9/12 : que Magenta puisse se déplacer directement avec l'app. Elle utilise Google Maps, on reprend donc ses codes, en version papier.
- **Où démarrer** : « Y aller » dans la popup d'une punaise et dans la fiche d'un lieu ; flèche « Démarrer la journée » dans l'en-tête d'un jour de l'agenda (1er lieu pas encore visité).
- **Pendant le trajet** il ne reste que la carte : fiche d'indication scotchée en haut (grosse flèche au trait, distance en Caveat magenta, « Ensuite » si deux indications se suivent), temps restant en bas (gros chiffres magenta, distance, heure d'arrivée, « vers … »), « À pied / Transports » soulignés au pinceau, voix, « Arrêter » en brique. Toucher le bas déplie la liste des étapes, « nord en haut », la limite écran éteint et « Ouvrir ce trajet dans Google Maps ».
- **Codes Google Maps gardés** : point bleu `--nav-route` avec faisceau `--nav-cone`, trajet à pied en points bleus, métro/bus à la couleur de sa ligne (donnée par Transitous) bordée d'encre, carte qui tourne dans le sens de la marche avec le point bleu aux 2/3 de l'écran (`--nav-follow-y`), « Recentrer » dès qu'on fait glisser la carte (elle se remet alors nord en haut).
- **Métro, train, bus** (demande du 17/12 : Magenta n'utilisait pas le guidage à Londres, on ne voyait pas assez les lignes) : chaque ligne a son **étiquette à sa couleur** (`.nav-tag`, couleur Transitous ; métro de Londres = couleurs des plans, table `TUBE` de nav.js), texte encre ou blanc selon le fond. En bas, le trajet d'un coup d'œil (`.nav-legs`) : « 4 min à pied › Jubilee › 2 min à pied › Elizabeth line ». La fiche du haut prend un liseré à la couleur de la ligne pour monter et descendre : « Prenez le métro [Jubilee] direction Stanmore », « à Westminster, quai A, départ à 20 h 34 · 2 arrêts, descendre à Bond Street », puis dans la rame « Encore 2 arrêts · prochain arrêt : Green Park ». Sur la carte, les arrêts sont des ronds blancs bordés de la couleur de la ligne (gros là où l'on monte et descend). Noms sans « Underground Station ». Les « tout droit » répétés dans les gares sont retirés de la liste.
- **Gestes de Google Maps** (demande du 18/12) : deux doigts qui tournent = la carte tourne ; deux doigts qui glissent vers le haut = la carte s'incline (jusqu'à 45°) ; toucher deux fois = zoom, toucher deux fois et glisser vers le bas = zoom progressif ; un doigt glisse la carte tout de suite (elle garde son angle, « Recentrer » revient au suivi). Sur PC : Ctrl + glisser ou clic droit glissé (gauche-droite tourne, haut-bas incline), molette et double-clic zooment. La **boussole** (galet en bas à droite, aiguille nord brique) remet le nord en haut et la carte à plat ; touchée encore, la carte retourne dans le sens de la marche. Les punaises et la maison restent debout quand la carte tourne.
- **Arrivée** : « Vous y êtes », « C'est visité » (coche le carnet), « La suite : … » (lieu suivant de la journée), « Terminer ».
- **Mots** : « Y aller », « Démarrer la journée », « Recentrer », « Arrêter », « Vous y êtes ». Indications à l'impératif poli : « Tournez à droite sur … », « Prenez le métro District direction Upminster », « Descendez à Tower Hill ».
- **Limite** : un site installé ne guide pas écran éteint. L'écran reste allumé (Wake Lock) ; pour un long trajet, Google Maps (bloqué en Chine).

## 17. Coller un programme (importer.js, importer.css, tokens §16)
Demandé par Anthony le 9/12 : coller une liste en vrac (« 7 h 30 Arrivée à Gatwick », « 8 h – 9 h 15 | Train vers… », plusieurs heures sur une ligne, « Mardi 15 décembre ») et que tout s'ajoute seul.
- **Où** : « + coller un programme » à côté de « + ajouter un jour », sous l'agenda.
- **Lecture** : heures « 7 h 30 », « 7h30 », « 07:30 », créneaux « 8 h – 9 h 15 » ; `|`, tabulations, puces et espaces ignorés ; « (à confirmer) » devient une précision. Un titre de jour (« Mardi 15 décembre », « Jour 3 : Greenwich », « 15/12 ») ouvre un jour ; les lignes avant le premier titre vont au jour d'avant. Un jour déjà dans le voyage à la même date reçoit les lignes à la suite.
- **Relecture** : feuille de bloc-notes (`--notepad-*`), coche au stylo bleu (`--pen-ink`), petite punaise à la couleur du jour ou « note dans l'agenda » au crayon. Toucher un lieu = chercher un autre endroit ou « Pas de punaise ». Rien n'est ajouté avant « Ajouter au voyage ».
- **Notes au crayon** (`.slot`, `day.slots`) : repas, trajets et lignes introuvables, écrits à la mine `--pencil` entre deux lieux, sans punaise ; on les touche pour les modifier.
- **Heure prévue** (`p.at`) : l'agenda n'affiche jamais un lieu plus tôt ; si le trajet fait arriver plus tard, l'heure est soulignée d'une vague `--late`. Monter/descendre un lieu efface les heures prévues de la journée ; on en remet une dans « Modifier ».
- **Mots** : « Coller un programme », « Lire la liste », « Vérifier avant d'ajouter », « Ajouter au voyage », « pas trouvé sur la carte : ce sera une note ».
- **La bonne ville** (correctif du 9/12, punaises de Londres tombées près de Paris) : la ville n'est jamais prise sur la carte, la position du téléphone ou les lieux déjà là. Les premiers lieux de la liste sont cherchés dans le monde entier et la ville est là où ils se regroupent ; rien n'est accepté à plus de 120 km. Si une journée importée a des punaises loin de cette ville, un **post-it** propose « Les remettre au bon endroit » (les notes restées faute de lieu sont aussi retentées) ou « C'est voulu ».

## 18. Changer l'adresse d'un lieu (app.js editPlace, style.css « changer l'adresse »)
Demandé par Anthony le 9/12 : pouvoir modifier une adresse après coup.
- **Où** : dans « Modifier » d'un lieu, champ « Adresse » (prérempli) + « Chercher ». Les hôtels se changent déjà par la recherche « Hôtel ou adresse » de leur fiche.
- **Recherche** : IGN + Nominatim (`geocodeAll(q, près de)`), les résultats proches du lieu passent devant.
- **Choisir** un résultat : « La punaise sera replantée ici en enregistrant » (+ la distance si plus d'1 km). En enregistrant, la punaise est replantée (animation `.plant`), la carte va dessus, toast « Punaise replantée à la nouvelle adresse ». Ville, pays, infos et horaires suivent la nouvelle place.
- **Sans choisir** : enregistrer avec une adresse changée lance la recherche (« Où est cette adresse ? ») ; lien pointillé « Garder ce texte, sans déplacer la punaise » pour juste corriger le texte (n° d'appartement, code…).
- Liste de résultats = même dessin que celle des hôtels : lignes en pointillés `--c-field-border`, nom en gras, adresse en `--ink-soft`.

## 19. L'avion (app.js legsFor / editLeg / legTicket, tokens §14)

- Chaque trajet entre deux lieux a son propre moyen de transport (demande d'Anthony : « de tel lieu à tel lieu avion, de tel à tel train, à pied »). Dans l'agenda et dans Trajets, le mot du trajet se touche (« à pied ▾ » souligné en pointillé, ou « TRAIN ▾ » / « AVION ▾ » sur le billet) et ouvre la liste du téléphone : À pied, Train, Avion, Voiture, Vélo. Les boutons du haut ne règlent plus que le moyen « Par défaut » (sans l'avion).
- Le crayon d'un trajet ouvre « Ce trajet » : Comment, durée, et pour l'avion les cases du billet. Le choix est rangé dans `trip.legModes["idA>idB"]`, les cases du billet dans `trip.flights["idA>idB"]` (synchronisés avec le voyage).
- En « Pied + train », l'app prend d'elle-même l'avion au-delà de 1 000 km (`AUTO_PLANE_M`). Durée estimée : vol à 750 km/h + 2 h d'aéroport, modifiable.
- « Coller un programme » : une ligne « vol / avion » entre deux lieux, ou deux aéroports qui se suivent, met l'avion sur ce trajet.
- Le mot « avion » reste simple dans l'interface : « Avion », « en avion », « carte d'embarquement », « embarquer ». Pas de picto d'avion générique : l'avion est un objet (en papier), sur la ficelle.
- Décalage horaire (`tzShift` dans app.js) : les heures de l'agenda sont toujours l'heure locale du lieu. Fuseau d'après le pays du lieu (table `TZ_OF`, heure d'été comprise), sinon d'après la longitude ; sans pays connu, on ne décale pas. Si l'heure de décollage est recopiée, le vol part à cette heure-là. Le billet d'un trajet qui change de fuseau (avion ou Eurostar) porte « Décalage −1 h : reculez votre montre ».
- Billet de train aussi (demande d'Anthony, 10/12) : « Ce trajet » montre « Recopié du billet de train » (train, départ, voie, voiture, place, réservation, note). Même rangement que l'avion : `trip.flights["idA>idB"]` = {no, dep, gate, car, seat, ref, note}. Sur le billet : valeurs imprimées en `--font-receipt`, la note écrite au stylo bleu (`--pen-ink`). L'heure de départ recopiée fait partir le train à cette heure-là dans l'agenda.

## 20. La carte de mes pays (carnet.js openWorldMap, data/pays.json, tokens §17)

- Demande d'Anthony (10/12) : colorier la France ne doit pas colorier la Corse ni la Guyane ; les dates des tampons étaient fausses (c'était le jour du clic).
- Carte : Natural Earth 1:10m « map units », simplifiée (data/LISEZMOI.txt). Un morceau = un pays, un territoire d'outre-mer (Guyane, Martinique, La Réunion, Hong Kong…) ou une grande île / région qu'on visite à part (Corse, Sicile, Sardaigne, Baléares, Canaries, Hokkaidō, Shikoku, Kyūshū, Okinawa, Hainan, Jeju, Crète, Alaska, Hawaï…). Le Royaume-Uni est en 4 nations : un voyage à Londres colorie l'Angleterre.
- Chaque morceau : `id`, `n` (nom), `s` (le pays du tampon : la Corse tamponne « France », la Martinique a son propre tampon), `p` (le pays dont dépend un territoire, écrit sous son nom), `c` (centre des tout petits : un rond `--world-dot`, comme dans un atlas).
- Un lieu coché « visité » colorie le morceau où il se trouve (point dans le polygone, `placeRegion`), pas tout le pays.
- Toucher un morceau = la fiche « quand ? » scotchée en bas (`.world-slip`, papier `--slip-paper`, scotch `--slip-tape`, un peu de travers `--slip-tilt`) : « Arrivée le » et « Départ le » (facultatif) au stylo bleu sur ligne pointillée (même dessin que « Visité le »), ou « Je ne me souviens que de l'année » (liste d'années). Boutons « Colorier » / « Enregistrer », « Annuler », et « Effacer la couleur » en brique. Sans date, le tampon n'en porte pas : jamais de date inventée.
- Rangement : `state.countries[id] = {v, at, d, d2}` (d = '2024-08-02' ou '2024'). Les anciennes clés « pays » valent pour le morceau principal (`stamps[pays].m`).
- Date d'un tampon = la plus ancienne arrivée parmi les morceaux du pays (date écrite à la main, sinon jour du premier lieu visité). Toucher un tampon dans le passeport ouvre la même fiche (sans départ).

## 21. Petits gestes du 11/12 (Chine, taxi, corbeille, soirée)

- « Montrer au taxi » (Hôtels, et le nom de l'hôtel sur la fiche du jour) : l'hôtel en très grand, dans l'écriture du pays si on la trouve (même écran que « Montrer en grand »). Un nom latin long passe en `.long` pour ne pas couper les mots.
- Après « Supprimer » ou « Retirer » : le message « Jeté à la corbeille » porte « Remettre » (souligné magenta, pas de bouton plein) pendant 7 s ; tout redevient comme avant. Les images (billet, ticket) ne sont effacées de l'appareil qu'après 10 s.
- « Partager », sous chaque jour du journal : l'enveloppe se ferme, puis la journée (lieux visités et ce qu'on en a écrit) part par message (partage du téléphone, sinon copiée).
- En Chine, « Y aller » ouvre Amap au lieu de Google Maps (Google y est bloqué), avec les coordonnées converties en GCJ-02 (sinon ~300 m d'écart). La liste « Avant de partir » de la Chine rappelle le VPN.

## 22. Le dictaphone du journal (carnet.js dictate / recordSound / drawTapes, tokens §18)

- Sous chaque jour du « Journal de ce voyage » : un petit dictaphone à mini-cassette années 60 en bakélite crème (haut-parleur rond rose cerclé de chrome, fenêtre magenta autour des bobines, mini-cassettes des sons du même rose que le haut-parleur, touches piano, « son / écrire » à la main), posé un peu de travers, et le champ « ma journée » (d.journal, synchronisé, repris par « Partager »).
- Dans la poche : sur la carte, un bouton rond crème à grille rose (#dictaBtn, .fab-dicta, au-dessus de « voir tous les lieux ») ouvre le même dictaphone n'importe quand, rangé au jour d'aujourd'hui (sinon le jour daté le plus proche ; nowDay). Le Journal montre aussi les jours sans lieu visité qui ont un mot, un son, ou qui sont aujourd'hui. Fermer la fenêtre arrête ce qui tourne (le son est gardé).
- En haut de cette fenêtre, le titre est le choix « Où suis-je ? » (écrit à la main, souligné en pointillés) : « Journal du jour » ou un lieu du voyage (ceux du jour d'abord) ; dessous en petit, « Rangé dans le journal : Jour 1 – …, aujourd'hui ». Lieu choisi : le bloc-notes devient celui du lieu (p.journal) et le son porte son nom sur la cassette (spot, s dans d.photos pour le Drive). GPS déjà autorisé : le lieu à moins d'un kilomètre est choisi tout seul, sans jamais demander l'autorisation.
- « Ma position » (dans « Où suis-je ? ») : pour un endroit hors planning, le son garde les coordonnées GPS et le nom de la rue (here, h dans d.photos pour le Drive) ; le texte va au journal du jour.
- Chaque son est une vraie mini-cassette, sans aucun symbole de lecture : coque translucide qui alterne rose du haut-parleur, crème du dictaphone et violet de la fenêtre (choix d'Anthony), quatre vis, étiquette papier (heure à la main, durée, lieu), fenêtre où l'on voit la bande marron enroulée sur deux bobines à moyeux dentés, trapèze en bas avec les trous de guidage et la bande. Toucher = la trappe fumée du dictaphone s'ouvre, la cassette monte en arc et entre dans la fenêtre, la trappe se ferme (Web Animations, sauf mouvement réduit). Sa place reste en creux pointillé. Fin du son, touche lecture ou autre cassette : celle en place ressort d'abord et retourne à sa place (animation inversée), puis la nouvelle entre.
- « Ça joue » se voit comme sur un vrai appareil : bande marron dans la fenêtre, bobines qui tournent, touche lecture enfoncée, petit voyant rouge allumé. Toucher la touche arrête.
- La boîte à cassettes (Carnet, sous l'album) : tous les sons du voyage rangés par jour, un petit dictaphone en haut (voyant, fenêtre, touche lecture).
- Retour visible : entre les bobines, un vumètre de cinq barres suit le vrai son du micro en mode « son » (plat dans le silence, plus haut quand on parle fort). En « écrire », pas de vumètre : Android ne partage pas le micro avec la dictée ; les bobines tournent quand une voix est entendue. « écrire » s'arrête tout seul 3,5 s après la dernière parole ; sous le dictaphone, la phrase en cours s'écrit en direct (« Blablabla… » tant que rien n'est compris), ou « Ça enregistre 0:05 ». Une seule touche à la fois. Le texte va sur un bloc-notes ligné (classe .paste-pad du collage de programme).
- Deux touches : la rouge « son » enregistre le bruit pour de vrai (train, mouettes) ; le stylo « écrire » dicte et le texte s'écrit (Web Speech fr-FR). Pendant l'un ou l'autre, les bobines tournent et la touche luit.
- Sans dictée possible (iPhone en app installée, micro refusé) : le champ s'ouvre et un mot propose le micro du clavier.
- Chaque son = une mini-cassette, l'heure écrite à la main sur l'étiquette, la durée à côté ; toucher = écouter, poubelle = effacer en deux appuis. Les sons vivent avec les photos (PhotoDB, audio: true) et partent sur le Drive ; ils suivent aussi la synchro entre appareils sans Drive (morceaux Firestore à clé secrète, fiche k/f dans d.photos) ; jamais dans l'album ni le compte des photos.

## 23. Métro et bus à Londres (prep.js tflCard, prep.css « métro et bus »)

- Visible dans Budget seulement si le voyage est en livres. Lavis ciel (`--wash-sky`), titre à la main, zones en onglets soulignés (pas de pastilles).
- « + un métro » / « + un bus » = liens magenta avec le prix estimé en petit. Chaque trajet devient une dépense Transport (champ `tfl`, prix plein `fare`, prix payé `amount` après plafond).
- Jauge = barre de lavis des catégories (`.cat-bar`). Mots : « Encore X £ et le reste de la journée est gratuit », « Plafond atteint ».

## 24. Agir sur un lieu en peu de gestes (app.js popupHtml / showPlace / deletePlace, style.css « day-pick »)

- Le jour d'un lieu se change sur place, dans la bulle de la punaise et en tête de la fiche : un `select.day-pick` qui a l'air d'une ligne de texte soulignée en pointillé, pas d'une case de formulaire.
- « Visité » se coche dans la bulle (même case au stylo bleu que « Mon carnet »).
- La fiche met « Mon carnet » en haut (case visité + texte + photos), puis la note, puis les infos et photos du lieu.
- Supprimer un lieu ne demande plus « Êtes-vous sûr ? » : la feuille part à la corbeille et « Remettre » la rend pendant 7 s (`binIt`). Supprimer se fait par un geste, le petit menu ou « Modifier ».
- « Modifier » ouvert depuis la fiche y revient après « Enregistrer ».
- Gestes sur une ligne de lieu (`rowGestures`) : glisser à droite = visité (ou plus), à gauche = corbeille ; le mot de l'action s'écrit à la main dans la marge découverte (stylo bleu ou brique), plein quand on a assez glissé (35 % de la ligne). Pas dans l'agenda du planning : là, glisser tourne les pages.
- Appui long (ou clic droit) sur une ligne ou une punaise = petit menu du lieu (`placeMenu`) : jour, visité, Supprimer, Voir la fiche, Modifier, Y aller.
- Les 3 premiers lancements, la 1re ligne de l'onglet Lieux se pousse d'elle-même (« Visité » dans la marge) pour montrer qu'elle se glisse (`mv.swipe.tip`).
- Bulle de la punaise épurée : photo, nom, jour, case visité, « Y aller » et « Voir la fiche », rien d'autre. Fiche : croix en haut à droite, en bas seulement « Temps depuis ici », « Modifier », « Y aller » ; « Déplacer la punaise » est dans « Modifier », sous l'adresse. Crédits photo en une seule ligne.
- « Mon carnet » de la fiche = post-it jaune scotché et penché (`.journal`, carnet.css) : on écrit au stylo bleu (Caveat, --pen-ink), « + Mes photos » dessous. Plus de case visité dedans (choix d'Anthony 18/12) : elle est dans la bulle, le glisser et l'appui long ; la date de visite se change dans « Modifier ». Ligne du jour courte : « lun. 14 déc. · Jour 1 · 1 h de visite ».
- Les lignes du ticket de caisse (dépenses) se glissent vers la droite = « Rayer », dans le sens du trait (`swipeRow`) : un trait de stylo bleu se tire sur la ligne (`.rc-line.struck`, objets.css), le texte pâlit puis la ligne s'en va. Pas de boule froissée pour un ticket (choix d'Anthony). Un toucher la modifie ; « Remettre » la rend.
