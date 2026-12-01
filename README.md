# Systral

**Cross-platform desktop app (Windows / macOS / Linux) that tracks your Mistral account usage — with a native % badge on the taskbar (Windows) / dock (macOS) — and opens chat.mistral.ai in one click.**

Companion project of [Netstral](https://github.com/scabon/netstral) (browser extension) and Monstral (WearOS). Same philosophy: no backend, no intermediary cloud, no API key to type in. The name = systray + Mistral (kept from v0.1, even after the switch to a windowed app).

> v1.3.0 (2026-11-27): sign-in uses the official **browser sign-in flow** (same as the Vibe CLI and Monstral): `console.mistral.ai/api/vibe/sign-in` + PKCE → poll → exchange for an **API key** `sk-…`, stored **encrypted** (safeStorage). Usage is read as a Bearer key on `api.mistral.ai/v1/billing/budget` **without an organization header**. The OAuth2 code flow + loopback port 8766 and the tenant resolution were removed.

---

## The idea

A minimalist desktop app that opens **directly with its window** (usage, account, settings) and permanently shows your Mistral account consumption in the **native OS badge** — the differentiating feature of Netstral, brought to the OS level. Chat happens on chat.mistral.ai (dedicated button); the app never touches the Mistral chat API.

### The usage badge

- **Real-time native badge**: Windows → `app.setBadgeCount(pct)` puts the % as digits on the window's taskbar button (the "X notifications" mechanism of Teams/Outlook: readable up to 99, "99+" beyond — the only text Windows accepts on a classic desktop app's taskbar button). macOS → text "42 %" on the dock icon. Setting "Show % on the taskbar" to turn this badge off.
- **The window shows the status large**: colored % (green → orange → red by thresholds), progress bar, spent/total in €, end-of-period projection. The close button minimizes the window to the taskbar (the badge stays); "Quit" is in the window menu.
- **Real account usage**: **"Sign in"** button → **browser sign-in** (official Vibe CLI flow): `POST console.mistral.ai/api/vibe/sign-in` (PKCE S256) returns a `sign_in_url` opened in the **default browser** (instant SSO if a Mistral session is already open); the app polls `poll_url` in the background (429 → slows down, 410 → expired) and exchanges the token for an **API key `sk-…`**, stored **encrypted (safeStorage)** in the local JSON store — nothing to copy-paste, no cookie, no intermediary server; "Sign out" deletes the key. Usage is then read as a Bearer key on `api.mistral.ai`: `GET /v1/billing/budget` (`vibe_budget` = Vibe plan "X € of Y €", then `api_budget`) and `GET /v1/billing/subscription` (`plan_name`, e.g. INDIVIDUAL).
- **Badge priority**: Vibe plan > API allowance. Without a fresh account source, the badge is empty (no fallback — local token counting was removed, same as Netstral).
- Refreshed every 30 min and manually (panel button). "Sign in" banner in the window when no account source is read.
- **Native notifications** at the alert threshold (once per crossing) and at period reset.

### Parity with Netstral

| Netstral (extension) | Systral (desktop app) |
|---|---|
| % badge on the toolbar icon | **native % badge** on the taskbar button (Windows) / dock (macOS) |
| popup (usage, account, projection, settings, help…) | identical **window**, opened at startup (+ "Mistral account" line with Sign in) |
| 💬 button → chat.mistral.ai | **"Open chat"** → chat.mistral.ai (window header) |
| browser session cookies | **"Sign in" button**: browser sign-in, encrypted API key in the local store |
| `chrome.storage.local` | JSON file in `userData` (atomic, 600) |
| `chrome.notifications` | Electron `Notification` (win/mac/linux) |
| — | launch at startup (login item), single instance |

## Install

- **Windows**: download the NSIS installer on the project page — https://cabon14.com/systral.html (`systral/downloads/<version>/systral-setup-<version>.exe`, x64 and arm64 builds). Silent install: `/S` (optional `/D=<dir>`); exit codes documented on https://cabon14.com/systral/exit-codes.html.
- **Microsoft Store**: publication in progress.
- **macOS / Linux**: dmg / AppImage / deb builds (`npm run dist`) — direct downloads coming soon on the project page.

```bash
npm install
npm start          # launches the app (window open + taskbar badge)
npm test           # Node tests of the pure modules (see tests/)
npm run smoke      # electron . --smoke : self-check of the main process without GUI
npm run dist       # build: nsis (win) + dmg (mac) + AppImage/deb (linux) into dist/
```

- The window opens at startup. It resizes to the height of the active view (between 480 px and 680 px): no empty area under the main panel, and no endless window on doc views (they scroll internally beyond 680 px). The ✕ minimizes it to the taskbar (the native % badge stays); the ⋮ menu of the window gives refresh/settings/help/changelog/about/quit, the 💬 opens chat.mistral.ai.
- **Right-click on the dock icon (macOS)**: menu with the same entries as the ⋮ menu (chat, refresh, window, settings, help, changelog, about) except Quit. **Windows**: a jump list is set via `app.setJumpList` (same entries, `.ico` icons shipped outside the asar via `extraResources`, action passed as `--systral-action=<x>` and picked up by the single-instance lock).
- Automatic refresh **every 30 min** + at startup + manual (⟳ button or menu).
- `appId` / AppUserModelID: `com.cabon14.systral`.

## Architecture

```
systral/
├── package.json            scripts + electron-builder config (win/mac/linux)
├── assets/icon-source.png  1254 px icon source (planet + rocket, pixel art)
├── assets/icons/           icons 16/32/48/128/256 rasterized from the source (tools/gen-icons.js, zero dep)
├── src/
│   ├── shared/             pure modules, tested in Node, used everywhere
│   │   ├── i18n.js             fr/en
│   │   ├── badge-core.js       source priorities, %, colors, alerts, reset
│   │   ├── plans.js            Mistral plan classification (billing.*)
│   │   └── changelog.js        changelog entries (fr/en)
│   ├── main/               Electron main process
│   │   ├── main.js             lifecycle, single instance, orchestration, --smoke
│   │   ├── store.js            atomic JSON store (replaces chrome.storage.local)
│   │   ├── signin.js           browser sign-in (POST /vibe/sign-in + poll + exchange -> API key), pure
│   │   ├── auth.js             Mistral account sign-in: browser sign-in + safeStorage (encrypted API key)
│   │   ├── budget.js           real account usage with the API key as Bearer (api.mistral.ai/v1/billing/*)
│   │   ├── windows.js          the app window (opened at startup, ✕ = minimize)
│   │   └── ipc.js              IPC handlers exposed via the preload
│   ├── preload.js          contextBridge : window.systral (minimal API, sandboxed)
│   └── renderer/
│       └── panel/              the window (port of the Netstral popup)
└── tests/                  Node smoke suites (npm test)
```

**Cross-platform badge**: no custom rendering — we use the OS native badge. Windows: `app.setBadgeCount(pct)` (number on the window's taskbar button, readable up to 99, "99+" beyond). macOS: `app.dock.setBadge("42%")` (text on the dock icon). Linux: nothing standard (Unity only). The semantic color (green/orange/red) lives in the window, not in the native badge.

**Security**: `contextIsolation` + `sandbox` + CSP `script-src 'self'` in all windows; no `nodeIntegration`. The local store (`userData/systral-store.json`, atomic write tmp+rename, `chmod 600` on POSIX) contains only preferences, the latest billing snapshots and the **Mistral account API key encrypted via `safeStorage`** (DPAPI/Keychain/kwallet — never in clear, never logged). External links open via `shell.openExternal` (https only) in the default browser.

## Privacy

No analytics, no tracking, no account on the developer's side. The app only reads your own Mistral account billing through your own API key. Privacy policy: https://cabon14.com/privacy.html

## License

MIT — see [LICENSE](LICENSE).
