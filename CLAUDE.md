# Règles pour Claude

## Quel modèle pour quelle tâche
Pour un sous-agent ou un fil, choisir le plus petit modèle qui suffit :
- **Haiku** : chercher, lire, résumer, lister des fichiers, petites vérifs.
- **Sonnet** : code courant (petite fonction, correctif simple, CSS, texte, captures d'écran).
- **Opus** : gros code, conception d'une nouveauté, débogage dur, synchro/données, relecture finale.

En cas de doute, prendre le modèle au-dessus.

## Règles permanentes
- Code : skill `ponytail:ponytail` niveau ULTRA (`/ponytail ultra`). Le plus petit changement qui règle tout le problème.
- Réponses : mode caveman (skill `caveman:caveman`), en français. Phrases courtes, petits mots.
- Charte graphique obligatoire : `tokens.css` et `DESIGN.md`.
- Tout travail d'interface : skill `anti-ui-slop` (`.claude/skills/anti-ui-slop/`). La charte du projet passe avant.
- Corriger aussi les bugs vus autour de la zone touchée, et le dire.
- Travail fini et vérifié : mettre en ligne sans demander, puis prévenir. Captures d'écran à chaque nouveauté.
