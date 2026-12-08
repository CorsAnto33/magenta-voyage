# Charte graphique de Magenta Voyage

Un carnet de voyage peint à l'aquarelle : papier grain fin, lavis pastel, encre prune, écriture à la main.
C'est un cadeau, donc chaque écran doit avoir l'air fait à la main pour elle, jamais sorti d'un modèle.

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

### Teintes des jours

Chaque jour du planning a sa couleur : tête des punaises sur la carte (aiguille `--pin-needle`, dessin dans `pinIcon`), goutte devant le lieu, liseré du jour.
Les trajets sur la carte sont une **ficelle rouge** (`--yarn`) tendue de punaise en punaise, nouée sur l'aiguille, avec son ombre sur la carte (`drawYarn` dans app.js, styles dans objets.css).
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
Filtres SVG dans index.html : `#wc-edge` (bords baveux des gouttes) et `#wc-stroke` (trait de pinceau des itinéraires).

Les couleurs à l'intérieur des textures ne peuvent pas lire les variables : si on change `--magenta-brush`, remplacer aussi `%23e58fb4` dans `--brush`.

## 7. Pictos

Trait fin, sans remplissage, bouts arrondis, dessinés sur une grille de 24. Taille `--icon-size` (20 px, 15 px pour `--icon-size-sm`), épaisseur `--icon-stroke` (1,6), couleur = celle du texte.

Disponibles : `pencil` (modifier), `trash` (supprimer), `map` (voir sur la carte), `route` (ordre le plus court), `up`, `down`, `search`, `locate` (ma position), `fit` (tout voir), `swap` (inverser).

- Utiliser : `icon('pencil')` dans app.js, ou `<svg class="ic"><use href="#i-pencil"/></svg>` en HTML.
- Changer un picto : remplacer le `<path>` de son `<symbol>` dans index.html. Tous les écrans suivent.
- Ajouter un picto : nouveau `<symbol id="i-nom" viewBox="0 0 24 24">` dans le même style (trait seul, 1 ou 2 chemins).
- Un bouton-picto fait au moins `--tap-size` (36 px) et a toujours un `aria-label` en français.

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

Un nouvel écran réutilise ces classes avant d'en inventer. S'il faut un nouveau composant : ses couleurs, tailles et arrondis viennent des tokens, et on l'ajoute à ce tableau et à design.html.

## 9. Mouvement, plans, écrans

- Durées : `--dur-fast` (.25 s), `--dur-sheet` (.3 s), courbe `--ease-paper`. Appui : `scale(var(--press-scale))`. Tout est coupé si le téléphone demande moins d'animations.
- Superposition : `--z-map` < `--z-fab` < `--z-sheet` < `--z-topbar` < `--z-toast`.
- Téléphone d'abord. À partir de 900 px (ordinateur), la feuille devient un panneau de `--sheet-desktop-width` à gauche.

## 10. Valeurs qu'on ne peut pas mettre en variable

À changer à la main si on change la couleur correspondante :

- Couleur de la barre du téléphone `--theme` (`#f7d6e3`) : `<meta name="theme-color">` d'index.html et `theme_color` de manifest.webmanifest. Fond de démarrage `--paper` : `background_color` du manifeste.
- Icônes de l'app (`icons/*.png`).
- Couleurs dans les data-URI des textures (voir §6).

## 11. Checklist avant de pousser un écran

- [ ] Aucune couleur, police ou taille de texte écrite en dur (`grep -nE "#[0-9a-f]{3,6}|rgba\(|font-size: [0-9]"` sur le fichier).
- [ ] Toute nouvelle page HTML charge `tokens.css` avant ses autres feuilles de style.
- [ ] Nouveau fichier ajouté à `SHELL` dans sw.js, et `VERSION` incrémentée.
- [ ] Pas d'emoji, pas de pilule, pas de pastille derrière un onglet.
- [ ] Textes lisibles : encre ou encre douce sur papier, jamais de pastel pour du texte.

## Objets du bureau (objets.css, tokens section 14)

L'app ressemble à une vraie table de voyage : des objets qu'on manipule comme en vrai (punaises, post-it, ficelle…),
pas un simple dessin « fait main ». Chaque nouvel objet a ses valeurs dans tokens.css (section 14) et ses styles dans objets.css.
