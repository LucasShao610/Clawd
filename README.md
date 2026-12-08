# Clawd 🐾

A small orange cat that lives on your desktop and talks to you through Claude.

## Run

```powershell
npm install
npm start
```

Clawd needs Claude API credentials. Either:

- sign in with the Anthropic CLI: `ant auth login`, or
- set `ANTHROPIC_API_KEY` in your environment, or
- click Clawd → ⚙ and paste a key. It is encrypted with your OS keychain via Electron `safeStorage`
  (DPAPI on Windows, which protects it from other users but not from programs running as you).
  Clawd won't save a key if no real encryption is available; use `ANTHROPIC_API_KEY` there.

## Using Clawd

| Do this | What happens |
|---|---|
| Click the cat | Opens or closes the chat bubble |
| Drag the cat | Moves Clawd anywhere on screen (position is remembered) |
| Rub the mouse back and forth over the cat | Purring and hearts |
| Right-click the cat / tray icon | Menu: show/hide, open chat, set API key, new conversation, quit |
| Leave Clawd alone | Wanders along the screen, then falls asleep after a minute |
| `Enter` / `Shift+Enter` / `Esc` | Send / new line / close chat |

## How it works

- `src/main.js` – Electron main process: a transparent, frameless, always-on-top window
  that lets clicks pass through everywhere except the cat and chat panel; tray menu; settings;
  and the chat itself, which streams replies from `claude-opus-5-5` with the Anthropic SDK
  (effort `low` for snappy replies, server-side refusal fallbacks enabled).
- `src/preload.js` – the small, context-isolated bridge between the page and the main process.
- `src/renderer/` – the SVG cat with its CSS animations (blink, breathe, tail wag, walk, sleep,
  thinking, talking) and the chat UI. Replies are HTML-escaped before a tiny markdown subset is applied.
- `scripts/make-icon.js` – regenerates the tray icon PNG.

The conversation lives in memory only; it resets when you quit or press ↺.
