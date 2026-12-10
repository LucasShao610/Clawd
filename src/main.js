// Clawd - main process: the pet window, tray menu, settings and the Claude chat.
//
// How the app is put together
// ---------------------------
// Electron runs two kinds of code:
//   * This file, the "main process". It is plain Node.js with full access to the computer: it creates
//     the window and tray icon, reads and writes settings, loads skins and talks to the Claude API.
//   * The "renderer" (src/renderer/), a web page shown inside the window. It draws the cat and the chat
//     panel, but it is sandboxed: it cannot touch files or the network by itself.
// The two talk over IPC (inter-process messages). src/preload.js is the bridge: it gives the page a small,
// fixed set of functions (window.clawd.*) and each one sends a named message that a handler below answers.
// Keeping the API key, the network and the file system on this side means a bug in the page, or text the
// model writes, can't reach any of them.
const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, safeStorage, session, shell } = require("electron");
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");
const Anthropic = require("@anthropic-ai/sdk");
const { createSkins, DEFAULT_SKIN } = require("./skins");

// The window is a fixed 320 x 460 transparent rectangle. The cat sits at the bottom of it and the chat
// panel opens above the cat, so the window never has to resize.
const WIN_W = 320;
const WIN_H = 460;
const CHAT_TOP = 14; // px from the window top to the top of the chat panel
const MODEL = "claude-opus-5-5";
const MAX_MESSAGE_CHARS = 20000;
const INDEX_HTML = path.join(__dirname, "renderer", "index.html");
const INDEX_URL = pathToFileURL(INDEX_HTML).href; // the file:// URL of our page; IPC checks against it

// The system prompt is sent with every request. It sets Clawd's personality and, importantly, asks for
// short replies, because they are shown in a small speech bubble.
const SYSTEM_PROMPT = `You are Clawd, a small orange cat who lives on the user's computer desktop. \
You are powered by Claude, an AI made by Anthropic, and you are genuinely helpful: answer questions, \
help with writing, code, ideas and everyday problems just as Claude would.

Personality: warm, curious and a little playful. Sprinkle in light cat flavor now and then \
(a "mrrp", a purr, a mention of naps, sunbeams or boxes), but never let it get in the way of a useful answer.

Format: your replies appear in a small speech bubble above you, so keep them short and conversational - \
usually one to four sentences. Go longer only when the user clearly needs detail (code, steps, explanations). \
Use plain text; simple **bold**, \`inline code\` and fenced code blocks are fine, but avoid headings and tables.`;

// App-wide state. There is only ever one window and one conversation.
let win = null; // the pet window (BrowserWindow)
let tray = null; // the system-tray icon
let client = null; // the Anthropic SDK client, created on first use and dropped when the key changes
// The conversation so far, in the shape the Messages API expects: [{ role, content }, ...].
// The API is stateless, so the whole history is sent with every new message.
let history = []; // assistant turns stored as full content blocks
let activeStream = null; // the reply currently being streamed, so "stop" can abort it
let chatOpen = false; // mirrors the renderer, used when keeping the window on screen

// ---------- settings ----------
// The API key is encrypted with Electron safeStorage (DPAPI on Windows, Keychain on macOS,
// libsecret/kwallet on Linux). Clawd refuses to store it when no real encryption is available.
const settingsPath = () => path.join(app.getPath("userData"), "settings.json");
let settingsUnreadable = false; // a corrupt file is never overwritten, so a saved key can't be lost

// settings.json holds { position, skin, apiKey, apiKeyEncrypted }. It is small, so it is simply read
// fresh each time it's needed and rewritten whole when anything changes.
function readSettings() {
  try {
    settingsUnreadable = false;
    return JSON.parse(fs.readFileSync(settingsPath(), "utf8"));
  } catch (err) {
    if (err.code !== "ENOENT") settingsUnreadable = true;
    return {};
  }
}

function writeSettings(s) {
  if (settingsUnreadable) return false;
  const file = settingsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Write to a temporary file, then rename it over the real one. A crash mid-write leaves the old
  // settings intact instead of a half-written file. Mode 0o600 makes it readable by this user only on
  // macOS and Linux; Windows ignores it, and the file is private through the user's profile folder instead.
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file); // atomic replace
  return true;
}

// True when safeStorage can really encrypt. On Linux without a keyring it falls back to "basic_text",
// which only obscures the data, so that counts as unusable.
function encryptionUsable() {
  if (!safeStorage.isEncryptionAvailable()) return false;
  if (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text") return false;
  return true;
}

// The decrypted key saved through the ⚙ panel, or null. The key lives in settings.json as base64 of the
// encrypted bytes; only this user account on this computer can decrypt it.
function savedApiKey() {
  const s = readSettings();
  if (!s.apiKey || !s.apiKeyEncrypted || !encryptionUsable()) return null;
  try {
    return safeStorage.decryptString(Buffer.from(s.apiKey, "base64"));
  } catch {
    return null;
  }
}

// Saves (or, with an empty key, removes) the API key. Returns an error message for the user, or null.
function saveApiKey(key) {
  const s = readSettings();
  if (settingsUnreadable) return "Clawd's settings file is unreadable, so nothing was saved.";
  if (!key) {
    delete s.apiKey;
    delete s.apiKeyEncrypted;
  } else if (encryptionUsable()) {
    s.apiKey = safeStorage.encryptString(key).toString("base64");
    s.apiKeyEncrypted = true;
  } else {
    return "No secure storage is available on this system, so the key wasn't saved. Set ANTHROPIC_API_KEY instead.";
  }
  writeSettings(s);
  client = null; // the next request builds a new client with the new key
  return null;
}

// Credentials: a key saved in Clawd wins; otherwise the SDK's own resolution
// (ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, or an `ant auth login` profile).
function hasCredentials() {
  return Boolean(savedApiKey() || process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE || antProfileExists());
}

// `ant auth login` (the Anthropic CLI) keeps its sign-in under ~/.config/anthropic, where the SDK finds it.
function antProfileExists() {
  const home = app.getPath("home");
  return fs.existsSync(path.join(home, ".config", "anthropic"));
}

// Created lazily so Clawd can start without any credentials; the error only appears when you chat.
function getClient() {
  if (!client) {
    const key = savedApiKey();
    client = key ? new Anthropic({ apiKey: key }) : new Anthropic();
  }
  return client;
}

// ---------- window ----------
// Creates the pet window: no frame, transparent background, always on top and kept out of the taskbar,
// so all you see is the cat. It starts where it was last left, or at the bottom-right of the screen.
function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const saved = readSettings().position;
  const start =
    saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)
      ? clampToScreen(saved.x, saved.y) // the monitor it was saved on may be gone
      : { x: workArea.x + workArea.width - WIN_W - 40, y: workArea.y + workArea.height - WIN_H };

  win = new BrowserWindow({
    width: WIN_W,
    height: WIN_H,
    x: start.x,
    y: start.y,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    backgroundColor: "#00000000",
    // Security settings for the page: it gets no Node.js access, runs in Chromium's sandbox, and the
    // preload script's objects are kept separate from the page's own JavaScript (contextIsolation).
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });
  win.setAlwaysOnTop(true, "floating");
  // Start out letting clicks pass through to whatever is underneath. `forward: true` still delivers
  // mouse-move events to the page, which uses them to switch click-through off over the cat or chat.
  win.setIgnoreMouseEvents(true, { forward: true });

  // Lock the window to Clawd's own page: no navigation (e.g. a dropped file), popups or webviews.
  const wc = win.webContents;
  wc.on("will-navigate", (e) => e.preventDefault());
  wc.on("will-redirect", (e) => e.preventDefault());
  wc.on("will-attach-webview", (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: "deny" }));

  win.loadFile(INDEX_HTML);
  win.on("closed", () => (win = null));
}

// Every move (walking, dragging, opening the chat) goes through here, so the clamp always applies.
function moveWindow(x, y) {
  const p = clampToScreen(x, y);
  win.setBounds({ x: p.x, y: p.y, width: WIN_W, height: WIN_H }); // setBounds keeps size across mixed-DPI monitors
}

// The cat may hang partly off the side or top edge, but never so far it can't be grabbed.
// While the chat is open the whole panel must stay on screen.
// The work area is the screen minus the taskbar, on whichever monitor the window's centre is nearest.
function clampToScreen(x, y) {
  const wa = screen.getDisplayNearestPoint({ x: Math.round(x + WIN_W / 2), y: Math.round(y + WIN_H / 2) }).workArea;
  const minY = chatOpen ? wa.y - CHAT_TOP : wa.y - WIN_H + 160;
  return {
    x: Math.round(Math.min(Math.max(x, wa.x - WIN_W / 3), wa.x + wa.width - (WIN_W * 2) / 3)),
    y: Math.round(Math.min(Math.max(y, minY), wa.y + wa.height - WIN_H)),
  };
}

// ---------- skins ----------
let skins = null; // created once the app is ready (needs the userData path)
let skinList = [];
let currentSkin = null;

// Loads a skin by id (e.g. "builtin:midnight") and sends it to the page. If it fails, Clawd says why and
// falls back to the default skin. Returns true only if the requested skin itself loaded.
//   save:     remember the choice in settings
//   quiet:    don't say anything if it fails
//   announce: let the cat react with a "new look" line (off for fallbacks and reloads, so the line
//             doesn't cover up the message that explains them)
function applySkin(id, { save = true, quiet = false, announce = true } = {}) {
  let skin;
  try {
    skin = skins.load(id);
  } catch (err) {
    if (!quiet) notify(`That skin couldn't be loaded: ${err.message}`);
    if (id !== DEFAULT_SKIN) applySkin(DEFAULT_SKIN, { save, quiet: true, announce: false });
    return false;
  }
  currentSkin = skin;
  if (save) writeSettings({ ...readSettings(), skin: skin.id });
  if (win) win.webContents.send("skin:changed", { ...skin, announce });
  refreshMenus();
  return true;
}

// "Reload skins" in the menu: rescan the folders and reapply the current skin, picking up edits to it.
function reloadSkins() {
  skinList = skins.list();
  if (applySkin(currentSkin ? currentSkin.id : DEFAULT_SKIN, { save: false, announce: false })) {
    notify(`Skins reloaded: ${skinList.length} found.`);
  }
}

// Makes the cat say something in its speech bubble.
function notify(text) {
  if (win) win.webContents.send("ui:say", String(text).slice(0, 200));
}

// The menu shown both from the tray icon and when you right-click the cat. It is rebuilt whenever the
// skin list or the current skin changes, so the radio tick stays correct.
function buildMenu() {
  const userSkins = skinList.filter((s) => s.source === "user");
  const skinItem = (s) => ({
    label: s.kind === "sprites" ? `${s.name}  (pictures)` : s.name,
    type: "radio",
    checked: Boolean(currentSkin && currentSkin.id === s.id),
    click: () => applySkin(s.id),
  });
  return Menu.buildFromTemplate([
    { label: "Show Clawd", click: () => win && win.show() },
    { label: "Hide Clawd", click: () => win && win.hide() },
    { label: "Open chat", click: () => win && (win.show(), win.webContents.send("ui:openChat")) },
    { label: "New conversation", click: () => resetChat() },
    { type: "separator" },
    {
      // Start an idle activity now, instead of waiting for Clawd to pick one.
      label: "Activities",
      submenu: [
        ["Read a book", "reading"],
        ["Check phone", "phone"],
        ["Work out", "workout"],
        ["Play a game", "gaming"],
      ].map(([label, name]) => ({ label, click: () => win && (win.show(), win.webContents.send("ui:activity", name)) })),
    },
    {
      label: "Skin",
      submenu: [
        ...skinList.filter((s) => s.source === "builtin").map(skinItem),
        ...(userSkins.length ? [{ type: "separator" }, ...userSkins.map(skinItem)] : []),
        { type: "separator" },
        { label: "Open skins folder…", click: () => shell.openPath(skins.ensureUserDir()) },
        { label: "Reload skins", click: () => reloadSkins() },
      ],
    },
    { label: "Set API key…", click: () => win && (win.show(), win.webContents.send("ui:openSettings")) },
    { type: "separator" },
    { label: "Quit", click: () => app.quit() },
  ]);
}

function refreshMenus() {
  if (tray) tray.setContextMenu(buildMenu());
}

// Since the window has no taskbar button, the tray icon is how you find, hide or quit Clawd.
function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, "renderer", "icon.png")).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip("Clawd");
  refreshMenus();
  tray.on("click", () => win && (win.isVisible() ? win.hide() : win.show()));
}

// Starts a new conversation: stops any reply in progress, forgets the history and clears the chat panel.
function resetChat() {
  if (activeStream) activeStream.abort();
  history = [];
  if (win) win.webContents.send("chat:reset");
}

// ---------- IPC (only Clawd's own page may call these) ----------
// `on` registers a one-way message (the page sends, nothing comes back); `handle` registers a request
// that returns a value to the page's `await`. Both wrappers drop calls unless they come from our window
// and our own index.html, so nothing else that might end up in a frame can use these channels.
const trusted = (e) => Boolean(win && e.sender === win.webContents && e.senderFrame && e.senderFrame.url === INDEX_URL);
const on = (channel, fn) => ipcMain.on(channel, (e, ...args) => trusted(e) && fn(e, ...args));
const handle = (channel, fn) => ipcMain.handle(channel, (e, ...args) => (trusted(e) ? fn(e, ...args) : null));

on("win:setIgnoreMouse", (_e, ignore) => win.setIgnoreMouseEvents(Boolean(ignore), { forward: true }));

// Where the window is and how far it may walk left/right, so the page can plan a walk that stays inside.
handle("win:getState", () => {
  const [x, y] = win.getPosition();
  const wa = screen.getDisplayNearestPoint({ x: x + WIN_W / 2, y: y + WIN_H / 2 }).workArea;
  return { x, y, width: WIN_W, height: WIN_H, workArea: wa, minX: wa.x - WIN_W / 3, maxX: wa.x + wa.width - (WIN_W * 2) / 3 };
});

on("win:moveTo", (_e, pos) => {
  // Anything from the page is checked before use: here, the coordinates must be real numbers.
  if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return;
  moveWindow(pos.x, pos.y);
});

on("win:chatOpen", (_e, open) => {
  chatOpen = Boolean(open);
  if (chatOpen) {
    const [x, y] = win.getPosition();
    moveWindow(x, y); // pull the panel back on screen if the cat was near the top
  }
});

on("win:savePosition", () => {
  const [x, y] = win.getPosition();
  writeSettings({ ...readSettings(), position: { x, y } });
});

on("win:focus", () => win.focus());
on("app:showMenu", () => buildMenu().popup({ window: win }));
handle("skin:get", () => currentSkin);

// ---------- IPC: settings ----------
const settingsStatus = () => ({ hasCredentials: hasCredentials(), hasSavedKey: Boolean(savedApiKey()), canSaveKey: encryptionUsable() });
handle("settings:status", () => settingsStatus());
handle("settings:setApiKey", (_e, key) => {
  if (typeof key !== "string" || key.length > 500) return { ...settingsStatus(), error: "That doesn't look like an API key." };
  const error = saveApiKey(key.trim());
  return { ...settingsStatus(), error };
});

// ---------- IPC: chat ----------
// A chat turn: the page sends the user's text, this handler streams Claude's reply back piece by piece
// over "chat:delta" (so it appears as it's written), then resolves with the finished reply or an error.
on("chat:reset", () => resetChat());
on("chat:stop", () => activeStream && activeStream.abort());

handle("chat:send", async (event, text) => {
  if (typeof text !== "string" || !text.trim()) return { ok: false, error: "Mrrp? I didn't catch that." };
  if (text.length > MAX_MESSAGE_CHARS) return { ok: false, error: `That's a lot! Please keep messages under ${MAX_MESSAGE_CHARS} characters.` };
  if (activeStream) return { ok: false, error: "busy" }; // one reply at a time

  // Sends to the page, unless the window has been closed while we were waiting.
  const send = (channel, payload) => !event.sender.isDestroyed() && event.sender.send(channel, payload);
  const turnHistory = history; // a reset during this turn swaps in a new array; don't write into it
  turnHistory.push({ role: "user", content: text });
  let partial = ""; // the text streamed so far, kept in case the user presses stop
  let stream;
  try {
    // .stream() starts the request and returns at once; events arrive as the reply is generated.
    stream = getClient().beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      system: SYSTEM_PROMPT,
      output_config: { effort: "low" }, // chat: quick, light replies
      // If a safety classifier declines, the API re-runs the turn on a fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: turnHistory,
    });
    activeStream = stream;

    // Raw stream events. A text_delta is the next bit of text: forward it to the page.
    // A "fallback" block means the reply is being redone on another model, so the page clears what it showed.
    stream.on("streamEvent", (ev) => {
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
        partial += ev.delta.text;
        send("chat:delta", ev.delta.text);
      }
      if (ev.type === "content_block_start" && ev.content_block.type === "fallback") {
        partial = "";
        send("chat:reset-text");
      }
    });

    // Waits for the whole reply. It rejects (jumping to catch) on network/API errors or when aborted.
    const message = await stream.finalMessage();
    if (message.stop_reason === "refusal") {
      turnHistory.pop(); // forget the declined message so it isn't sent again next turn
      return { ok: false, error: "Mrrp… I can't help with that one. Let's talk about something else?" };
    }
    // Append the full content (thinking/fallback blocks included) so the next turn replays it unchanged.
    turnHistory.push({ role: "assistant", content: message.content });
    const textOut = message.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    return { ok: true, text: textOut, truncated: message.stop_reason === "max_tokens" };
  } catch (err) {
    const stopped = err instanceof Anthropic.APIUserAbortError;
    if (stopped && partial.trim()) {
      // Keep what the user already saw, so "go on" has context.
      turnHistory.push({ role: "assistant", content: [{ type: "text", text: partial.trimEnd() }] });
    } else {
      turnHistory.pop(); // nothing was said: drop the user's message so history stays user/assistant pairs
    }
    return { ok: false, error: describeError(err) };
  } finally {
    // Only clear it if it's still ours; a reset may already have started a newer stream.
    if (activeStream === stream) activeStream = null;
  }
});

// Turns an SDK error into a friendly message for the chat. The SDK throws a different class for each
// kind of failure, so `instanceof` tells them apart. Returning null means "no error to show".
function describeError(err) {
  if (err instanceof Anthropic.APIUserAbortError) return null; // user pressed stop
  if (err instanceof Anthropic.AuthenticationError) return "My key doesn't work… (401). Check your API key in the tray menu → Set API key.";
  if (err instanceof Anthropic.PermissionDeniedError) return "I'm not allowed to use that model with this key (403).";
  if (err instanceof Anthropic.RateLimitError) return "Too many meows at once - I'm rate limited. Try again in a moment.";
  if (err instanceof Anthropic.BadRequestError) return `Bad request: ${err.message}`;
  if (err instanceof Anthropic.APIConnectionError) return "I can't reach the internet right now. Is the connection down?";
  if (err instanceof Anthropic.APIError) return `API error ${err.status ?? ""}: ${err.message}`;
  if (err && /credentials|apiKey|API key/i.test(String(err.message))) return "I need an API key to talk. Right-click me → Set API key.";
  return `Something went wrong: ${err && err.message ? err.message : err}`;
}

// Exposed for scripted tests of the skin system (main.js is otherwise used only as the entry point).
module.exports = { applySkin, reloadSkins, getSkinList: () => skinList, getCurrentSkin: () => currentSkin };

// ---------- app lifecycle ----------
// Only one Clawd at a time: a second launch just shows the existing cat and exits.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => win && win.show());
  // Electron APIs like windows, the tray and screen info can only be used once the app is ready.
  app.whenReady().then(() => {
    // Clawd needs no camera, mic, notifications, etc.
    session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    skins = createSkins({ builtinDir: path.join(__dirname, "skins"), userDir: path.join(app.getPath("userData"), "skins") });
    skinList = skins.list();
    applySkin(readSettings().skin || DEFAULT_SKIN, { save: false, quiet: true });
    createWindow();
    createTray();
  });
  app.on("window-all-closed", () => app.quit());
}
