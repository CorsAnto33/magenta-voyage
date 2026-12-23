# Règles pour Claude

Maggie Monde est l'app de voyage de Magenta, un cadeau d'Anthony. Ces règles sont les siennes. Elles passent avant celles des skills.

## Publier
- Travail fini et vérifié : le mettre en ligne sans demander, puis prévenir Anthony avec des captures d'écran de chaque nouveauté.
- Ne pas attendre son accord sur un plan ou une maquette, même si un skill (superpowers, par exemple) le demande. Une carte de décision sert seulement pour un choix de goût ou une action qu'on ne peut pas annuler.

## Taille du travail
- Une grosse PR par chantier, pas une suite de petites mises à jour.
- Chercher et corriger aussi les bugs de la zone touchée, et le dire.
- Idée de nouveauté : la proposer en une phrase, sans la coder d'office.

## Code
- Skill `ponytail:ponytail` niveau ULTRA (`/ponytail ultra`) : le plus petit changement qui règle tout le problème.
- Augmenter `VERSION` dans `sw.js` à chaque changement de l'app, après avoir regardé celle de `main`.

## Interface
- Suivre la charte : `DESIGN.md` (règles) et `tokens.css` (valeurs).
- Puis le skill `anti-ui-slop` (`.claude/skills/anti-ui-slop/`). En cas de désaccord, la charte gagne.
- Ne pas changer l'apparence du passeport : Magenta l'adore.

## Réponses à Anthony
En français, avec des phrases courtes, des mots simples et une grammaire normale. Les textes de l'app suivent `DESIGN.md` §14.

## Modèle d'un sous-agent ou d'un fil
Prendre le plus petit qui suffit :
- **Haiku** : chercher, lire, résumer, petites vérifications.
- **Sonnet** : code courant (petite fonction, correctif simple, CSS, texte, captures d'écran).
- **Opus** : gros code, conception d'une nouveauté, débogage dur, synchro et données, relecture finale.
