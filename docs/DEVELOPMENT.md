# Developing SkimPeek

Everything technical lives here; the README is for people who use the app.

## Project layout

```
src/
  main/
    main.js          app lifecycle, window, tray, hotkey, notifications,
                     IPC, ClickUp sync, GitHub fetch, corner-snap, compact resize
    storage.js       atomic JSON read/write in userData + token encryption
    window-state.js  remember window position & size
  preload/
    preload.js       safe window.todo API over IPC (contextIsolation)
  renderer/
    index.html       the note UI + focus, settings, and GitHub views
    styles.css       tokens + light/dark themes, all components
    app.js           UI state, CRUD, filters, focus mode, settings, integrations
build/
  icon.png           app + installer icon (512 px, SkimPeek logo)
  icon.svg           the same icon as a vector
  tray.png           tray icon (32 px, simplified small logo)
```

Data lives in the Electron **userData** folder — on Windows:
`%APPDATA%\sticky-todo\tasks.json` (the folder keeps its old name on purpose, so existing
tasks survive the rename to SkimPeek) — written atomically (temp file + `fsync` + rename)
so it can't be corrupted mid-save. Window position/size is in `window-state.json`
alongside it.


## Run (development)

```bash
npm install
npm start
```

> Changes to the **renderer** (HTML/CSS/`app.js`) apply with **Ctrl+R**.
> Changes to the **main process** (`main.js`, `storage.js`, `window-state.js`,
> `preload.js`) need a full **quit + relaunch**.


## Build the Windows installer

```bash
npm install
npm run dist
```

The NSIS installer is produced in **`release/`** (e.g. `SkimPeek Setup 1.1.0.exe`).
Build is configured for a smaller footprint: single `en-US` locale, `asar` packaging,
and maximum compression. The icons in `build/` come from the SkimPeek logo pack; to
change them, replace `build/icon.png` (at least 256×256) and `build/tray.png` (32×32).

### Google Classroom credentials

Classroom import uses a Google OAuth **Desktop** client. The real credentials live
in `src/main/credentials.json`, which is git-ignored (so it never lands in the public
repo) but is still bundled into the packaged app. To build with Classroom enabled,
copy `src/main/credentials.example.json` to `src/main/credentials.json` and fill in
your own `clientId` / `clientSecret`. Without it, every other feature works and
Classroom stays disabled until you add credentials (or paste them in Settings).

## Security

- ClickUp, GitHub and Google tokens are encrypted at rest with the OS keystore
  (Electron `safeStorage` → **DPAPI** on Windows), stored as `enc:…`, never plaintext.
- Personal statuses and all task data stay in the local `tasks.json`.

## Task model

```jsonc
{
  "id": "uuid",
  "title": "string",
  "description": "string (optional)",
  "deadline": "YYYY-MM-DD",        // required for local tasks
  "deadlineTime": "HH:MM | null",  // optional
  "done": false,
  "createdAt": "ISO",
  "completedAt": "ISO | null"
  // imported tasks also carry: source:"clickup", clickupId, url, listName
}
```

You can hand-edit `tasks.json` directly (quit the app first, since it rewrites the file
on save and only reads it at launch).

## Tech notes

- `contextIsolation` on, `nodeIntegration` off, a strict CSP, and a preload bridge —
  the renderer only talks to the main process through `window.todo`.
- Single-instance lock; a second launch just reveals the window.
- Pure HTML/CSS/vanilla JS renderer; no frontend framework.

- The window draws on the CPU (`app.disableHardwareAcceleration()`): ~130 MB RAM
  instead of ~240 MB with the GPU process.
- Done tasks are pruned `keepDoneDays` (default 14) after completion, at launch,
  every 10 minutes, after each sync and when the setting changes.

## Plans

- [Link PRs to their ClickUp task](plans/pr-task-linking.md) — planned, not started.
