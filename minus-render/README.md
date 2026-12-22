# Minus · pilotes jouables

Jeu d'aventure à deux : Bip et Bop, réduits à 2 cm.
`index.html` (ouvre l'écran titre), `buffet/` (le jeu, chapitres 1 et 2), `cave/` (pilote du chapitre 5).

## Jouer à deux
Chaque joueur ouvre le même chapitre sur son appareil, choisit **Jouer → À deux**,
entre le même code de salon (ou partage le lien avec `?salon=CODE`), prend Bip ou Bop, puis **Prêt !**.
L'appareil de Bip fait tourner le monde, celui de Bop envoie ses gestes.

## Render : Web Service (Node)
- Root Directory : `minus-render`
- Runtime : Node · Build command : `npm install` · Start command : `npm start`
- Health check path : `/healthz`

Ou **Blueprint** : le `render.yaml` à la racine du dépôt fait ces réglages.
Le serveur (`server.js`) sert les pages et relaie le jeu à deux par WebSocket (`/ws`).
En local : `npm install && npm start`, puis http://localhost:3000.

Le dossier marche aussi en Static Site (jeu seul uniquement : le mode à deux a besoin du serveur).
