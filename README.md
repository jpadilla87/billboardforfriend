# Bulletin Board (Netlify)

A shared sticky-note job board. Posts, checkmarks and photos are stored in Netlify Blobs, and a small Netlify Function serves them.

- **Anyone with the link** can view the board, check items off and complete cards.
- **Only someone with the edit password** can add, edit or take down posts and upload photos. The password is checked on the server.

## Deploy (pick one)

Drag-and-drop deploys don't run Netlify Functions, so use one of these:

**GitHub (recommended)**
1. Create a new GitHub repo and push this folder to it.
2. In Netlify: Add new site → Import an existing project → pick the repo.
3. Leave build settings as they are (netlify.toml handles them) and deploy.

**Netlify CLI**
```
npm install
npx netlify-cli login
npx netlify-cli deploy --prod
```

## Edit password

The default edit password is the one you chose in chat. To change it, go to
Site configuration → Environment variables in Netlify, add `EDIT_PASSWORD`
with the new password, then redeploy.

## Files

- `index.html` – the board
- `netlify/functions/api.mjs` – the API (`/api/state`, `/api/progress`, `/api/login`, `/api/quests`, `/api/upload`, `/api/img/:id`)
- `netlify/functions/seed.json` – the starting posts. Bump SEED_VERSION in api.mjs after changing it to replace the board with the new set (this wipes checkmarks)
