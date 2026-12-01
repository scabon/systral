# Privacy policy — Systral

The published version is the generic Cabon14 one (all apps/extensions collect
nothing): https://cabon14.com/privacy.html — this file is kept as the app's
content reference.

Systral is a desktop application (Windows/macOS/Linux) that displays your own
Mistral account usage. It is designed to collect as little as possible.

## What Systral does NOT collect

- No analytics, no tracking, no telemetry.
- No account on the developer's side — nothing is sent to cabon14.com or any
  other server operated by the developer.
- No API key is requested by hand or stored in clear text.

## What stays on your machine

- Your preferences and the last billing snapshots are stored in a local JSON
  file (`systral-store.json` in the app's user data folder).
- When you use the "Sign in" button, the app starts the official Mistral
  browser sign-in flow: your default browser opens the Mistral sign-in page
  (console.mistral.ai) and you approve it there. The flow returns an **API
  key**, which is stored **encrypted on your machine** (Electron safeStorage:
  DPAPI on Windows, Keychain on macOS, kwallet on Linux) inside the app's
  local JSON file, and is only ever sent as an `Authorization: Bearer` header
  to `api.mistral.ai` billing endpoints to read your own usage (Vibe plan
  budget, API allowance, plan tier). It is never logged, never copied to the
  clipboard, never exported.

## Data leaving your machine

Only requests to `console.mistral.ai` (the sign-in flow) and
`api.mistral.ai` (your own account: billing budget/subscription),
authenticated with your own API key. Nothing else. External links
(chat.mistral.ai, console.mistral.ai, cabon14.com…) open in your default
browser.

## Contact

support@cabon14.com — https://cabon14.com/

Systral is an independent tool, not affiliated with Mistral.
