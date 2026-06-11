# BFMTV Objectif Croissance Scraper

Petit site Node.js pour recuperer les emissions BFMTV Objectif Croissance, extraire dirigeant / entreprise, puis enrichir avec :

- telephone public d'entreprise
- enrichissement lemlist si `LEMLIST_API_KEY` est configuree

## Lancer en local

```powershell
npm start
```

Avec lemlist :

```powershell
$env:LEMLIST_API_KEY='TA_CLE_LEMLIST'
npm start
```

Puis ouvrir :

```text
http://localhost:4173
```

## Deployer sur Render

1. Creer un repository GitHub avec ce dossier.
2. Aller sur Render et creer un Web Service.
3. Connecter le repository GitHub.
4. Configurer :

```text
Runtime: Node
Build command: npm install
Start command: npm start
```

5. Ajouter la variable d'environnement :

```text
LEMLIST_API_KEY=ta_cle
```

Ne jamais mettre la cle lemlist dans GitHub.
