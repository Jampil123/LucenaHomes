# Phase 3 — Web hosting on Cloudflare Pages

Moves the two web front-ends from Vercel to Cloudflare Pages (free plan). The API already runs on Supabase (see [phase2-setup.md](phase2-setup.md)). The Vercel setup (`vercel.json` in each app) is left in place until Cloudflare is confirmed working.

Two Pages projects, both connected to the same GitHub repository (`Jampil123/LucenaHomes`, branch `master`):

| | Admin dashboard | Mobile app — web version (iPhone users) |
|---|---|---|
| Workspace folder | `apps/admin` | `apps/mobile` |
| npm package name | `admin` | `KapitPondo` |
| Suggested Pages project name | `kapitpondo-admin` | `kapitpondo-app` |

## Build settings

Create each project in **Cloudflare dashboard → Workers & Pages → Create → Pages → Connect to Git**, then enter:

| Setting | Admin dashboard | Mobile web |
|---|---|---|
| Production branch | `master` | `master` |
| Framework preset | None | None |
| Root directory | *(leave empty — repository root)* | *(leave empty — repository root)* |
| Build command | `npm run build --workspace=admin` | `npm run export:web --workspace=KapitPondo` |
| Build output directory | `apps/admin/dist` | `apps/mobile/dist` |

The root directory must be the repository root: the project uses npm workspaces and there is a single `package-lock.json` at the root. Cloudflare installs dependencies there automatically (`npm clean-install`) before running the build command.

## Environment variables

Set these under **Settings → Variables and Secrets** for both **Production** and **Preview**. They are read at build time and baked into the website, so every value here is public by design — **never** put the Supabase secret / service-role key in either project.

### Admin dashboard

| Variable | Value |
|---|---|
| `NODE_VERSION` | `22` |
| `VITE_SUPABASE_URL` | `https://yenwoppfnkgjorjemzyy.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | The project's **publishable** key (`sb_publishable_…`) — Supabase → Project Settings → API Keys. Despite the variable's name, the publishable key goes here. |
| `VITE_API_URL` | `https://yenwoppfnkgjorjemzyy.supabase.co/functions/v1/api` |

### Mobile web

| Variable | Value |
|---|---|
| `NODE_VERSION` | `22` |
| `EXPO_PUBLIC_SUPABASE_URL` | `https://yenwoppfnkgjorjemzyy.supabase.co` |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | The **publishable** key (`sb_publishable_…`), same as above |
| `EXPO_PUBLIC_API_URL` | `https://yenwoppfnkgjorjemzyy.supabase.co/functions/v1` — **no `/api`** at the end (the app adds it to every path) |
| `EXPO_PUBLIC_GIPHY_API_KEY` | Optional — GIPHY key for chat stickers. Leave empty to turn stickers off. Like every `EXPO_PUBLIC_` value it ends up in the website, so use a GIPHY key meant for client apps. |
| `EXPO_PUBLIC_ANDROID_APK_URL` | Optional — download link of the Android APK. When set, Android visitors see a **Get the KapitPondo Android app** banner ("Not now" hides it for 14 days on that browser). Leave empty to hide the banner. |

`EXPO_PUBLIC_API_PORT` is only for local development; don't set it.

## Node version

The project has no `.nvmrc`; the only pin is `"node": "22.x"` in `services/api/package.json`. Use **Node 22** on Cloudflare (`NODE_VERSION=22`). Vite (admin) needs Node 20.19+ or 22.12+, and Node 22 matches the version the API was built for. The admin and mobile builds were verified locally on a newer Node; if a Cloudflare build fails on Node 22, check the build log for a minimum-version message before changing anything else.

## Deep links (`_redirects`)

Both apps are single-page apps (the mobile web export uses `web.output: "single"` in `apps/mobile/app.json`), so a page like `/<groupId>/contributions` exists only inside the app. Refreshing it must return `index.html`, not a 404.

- `apps/admin/public/_redirects` and `apps/mobile/public/_redirects` contain `/* /index.html 200`.
- Both builds copy them into the output (`apps/admin/dist/_redirects`, `apps/mobile/dist/_redirects`) — verified locally.
- Neither output contains a `404.html`, so Cloudflare Pages' built-in single-page-app fallback also applies. If the Cloudflare build log reports that the `/* /index.html 200` rule was ignored ("infinite loop"), that fallback still serves `index.html` — confirm with the deep-link test below either way.

## Verified locally

| Check | Admin | Mobile web |
|---|---|---|
| Build from the repo root | ✅ `npm run build --workspace=admin` | ✅ `npm run export:web --workspace=KapitPondo` (~40 s) |
| `_redirects` in the output | ✅ | ✅ |
| No `404.html` in the output | ✅ | ✅ |
| API URL baked in | ✅ `…/functions/v1/api` | ✅ `…/functions/v1` |
| No secret / service-role key in the bundle | ✅ (only an `anon`-role public key) | ✅ (only an `anon`-role public key) |
| Largest file vs. Pages' 25 MiB limit | 0.6 MB | 8.4 MB |

## After the first deploy

1. **Deep link:** open `https://<project>.pages.dev/`, sign in, go to a group page, then refresh the browser — the same page must load.
2. **API calls:** the browser's Network tab shows requests to `yenwoppfnkgjorjemzyy.supabase.co/functions/v1/api/...` returning 200. The `api` function allows any origin (CORS), so the new `*.pages.dev` addresses need no API change.
3. **Supabase Auth URLs:** add the new site addresses (`https://kapitpondo-admin.pages.dev`, `https://kapitpondo-app.pages.dev`, and any custom domains) under **Supabase → Authentication → URL Configuration** (Site URL / Redirect URLs), so sign-in and password-reset links point to Cloudflare instead of Vercel.
4. Only after both sites work: remove the Vercel projects and the `vercel.json` files.

## Installable app (PWA) — mobile web

The mobile web build is a Progressive Web App: iPhone (and Android) users can add it to the Home Screen and it opens full-screen with the KapitPondo icon, like an installed app. Files, all in `apps/mobile/public/` and copied into `dist/` by `export:web`:

| File | Purpose |
|---|---|
| `manifest.webmanifest` | Name, icons (192 px, 512 px, 512 px maskable), colors, full-screen (`standalone`) |
| `sw.js` | Service worker: caches this site's own files so the app opens fast and its screens load offline. Requests to the API / Supabase are never cached |
| `index.html` | Links the manifest, iPhone Home Screen tags, registers `sw.js` (only on `https`, so `expo start` is unaffected) |
| `_headers` | Cloudflare: `sw.js` and the manifest are never cached by the browser, so updates are picked up |
| `icon-512.png` | Copy of `assets/images/KP-Logo-icon.png` |

**Install:**
- **iPhone (Safari):** open the site → Share → **Add to Home Screen**. (iOS has no install pop-up; it must be Safari.)
- **Android (Chrome):** menu → **Install app** / **Add to Home screen**, or the install banner.

**Check after deploying:** Chrome desktop → DevTools → **Application** → *Manifest* shows no errors and *Service workers* shows `sw.js` activated. Turn on *Offline* and reload: the app still opens (data screens show their usual "network" error).

**Updates:** every deploy is picked up on the next app launch — pages are fetched from the network first, and the build files have new names each build. If a change ever needs to clear all cached files, rename `CACHE` in `sw.js` (e.g. `kapitpondo-v2`).

**Android visitors** are pointed to the APK by a banner at the top of the web app when `EXPO_PUBLIC_ANDROID_APK_URL` is set (see Environment variables). iPhone visitors never see it.

**Not included yet:** push notifications for the web/iPhone version. The phone app uses Expo push, which doesn't work in a browser; web push needs VAPID keys, a subscription table and sending from the server.
