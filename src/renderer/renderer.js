// Clawd - renderer: cat behaviour (idle, walk, drag, pet, sleep) and the chat UI.
const api = window.clawd;
const $ = (id) => document.getElementById(id);

const cat = $("cat");
const fx = $("fx");
const chat = $("chat");
const messagesEl = $("messages");
const input = $("input");
const sendBtn = $("btn-send");
const speech = $("speech");
const statusEl = $("status");
const statusDot = $("status-dot");

const state = {
  chatOpen: false,
  busy: false,
  sleeping: false,
  walking: false,
  dragging: false,
  lastActivity: Date.now(),
  facingLeft: false,
};

// ---------------- click-through: only the cat and the chat panel catch the mouse ----------------
let ignoring = true;
function setIgnore(ignore) {
  if (ignore === ignoring) return;
  ignoring = ignore;
  api.setIgnoreMouse(ignore);
}
document.addEventListener("mousemove", (e) => {
  if (state.dragging) return;
  setIgnore(!e.target.closest(".hit"));
});
document.addEventListener("mouseleave", () => !state.dragging && setIgnore(true));

// ---------------- cat mood helpers ----------------
function setMood(mood, on) {
  cat.classList.toggle(mood, on);
  updateSprite();
}
function face(left) {
  state.facingLeft = left;
  cat.classList.toggle("facing-left", left);
}

// ---------------- skins ----------------
// Palette skins set CSS variables on #cat; sprite skins swap #sprite's picture to match the mood.
const sprite = $("sprite");
const PALETTE_VARS = ["fur-light", "fur-dark", "stripe", "belly", "inner", "eye", "glint", "nose", "mouth", "whisker"];
let skin = null;

// Mood classes in priority order, mapped to the sprite to show; anything missing falls back to "idle".
const SPRITE_FOR_MOOD = [
  ["dragging", "drag"],
  ["sleeping", "sleep"],
  ["happy", "happy"],
  ["talking", "talk"],
  ["thinking", "think"],
  ["walking", "walk"],
];
function updateSprite() {
  if (!skin || skin.kind !== "sprites") return;
  const hit = SPRITE_FOR_MOOD.find(([cls, key]) => cat.classList.contains(cls) && skin.sprites[key]);
  const src = skin.sprites[hit ? hit[1] : "idle"];
  if (sprite.getAttribute("src") !== src) sprite.src = src;
}

function applySkin(next) {
  if (!next) return;
  skin = next;
  for (const v of PALETTE_VARS) cat.style.removeProperty(`--${v}`);
  const sprites = skin.kind === "sprites";
  cat.classList.toggle("sprite-mode", sprites);
  cat.classList.toggle("sprite-no-flip", sprites && skin.flip === false);
  sprite.classList.toggle("hidden", !sprites);
  if (sprites) {
    sprite.removeAttribute("src");
    updateSprite();
  } else {
    for (const [k, v] of Object.entries(skin.palette || {})) if (PALETTE_VARS.includes(k)) cat.style.setProperty(`--${k}`, v);
  }
}
api.getSkin().then(applySkin);
api.onSkinChanged((s) => {
  applySkin(s);
  say(`New look: ${s.name}!`, 2000);
});
api.onSay((text) => say(text, 4000));
function float(text, cls = "", x = 75, y = 40) {
  const el = document.createElement("div");
  el.className = `float ${cls}`;
  el.textContent = text;
  el.style.left = `${x + (Math.random() * 30 - 15)}px`;
  el.style.top = `${y}px`;
  fx.appendChild(el);
  el.addEventListener("animationend", () => el.remove());
}

let speechTimer = null;
function say(text, ms = 3500) {
  if (state.chatOpen) return;
  speech.textContent = text;
  speech.classList.remove("hidden");
  clearTimeout(speechTimer);
  speechTimer = setTimeout(() => speech.classList.add("hidden"), ms);
}

function touch() {
  state.lastActivity = Date.now();
  if (state.sleeping) wake();
}

// ---------------- sleep ----------------
let zzzTimer = null;
function sleep() {
  if (state.sleeping || state.chatOpen || state.busy) return;
  state.sleeping = true;
  setMood("sleeping", true);
  zzzTimer = setInterval(() => float("z", "zzz", 100, 20), 1400);
}
function wake() {
  state.sleeping = false;
  setMood("sleeping", false);
  clearInterval(zzzTimer);
}
setInterval(() => {
  if (!state.sleeping && !state.chatOpen && !state.busy && !state.walking && !state.dragging && Date.now() - state.lastActivity > 60000) sleep();
}, 2000);

// ---------------- wandering ----------------
let walkToken = 0; // each walk owns a token; stopWalking() or a newer walk invalidates it
const canWalk = () => !state.walking && !state.dragging && !drag && !state.chatOpen && !state.sleeping && !state.busy;
async function walk() {
  if (!canWalk()) return;
  const s = await api.getWindowState();
  if (!s || !canWalk()) return; // things may have changed during the round trip
  const token = ++walkToken;
  // stay a little inside the main process's clamp so a step is never undone by it
  const minX = s.minX + 10;
  const maxX = s.maxX - 10;
  if (s.x < minX || s.x > maxX) return;
  const distance = 80 + Math.random() * 200;
  let dir = Math.random() < 0.5 ? -1 : 1;
  if (s.x + dir * distance < minX || s.x + dir * distance > maxX) dir = -dir;
  const target = Math.min(Math.max(s.x + dir * distance, minX), maxX);
  if (Math.abs(target - s.x) < 20) return;
  dir = Math.sign(target - s.x);

  state.walking = true;
  face(dir < 0);
  setMood("walking", true);
  let x = s.x;
  const speed = 70; // px per second
  let last = performance.now();
  await new Promise((resolve) => {
    function step(now) {
      if (token !== walkToken) return resolve();
      const dt = (now - last) / 1000;
      last = now;
      x += dir * speed * dt;
      if ((dir > 0 && x >= target) || (dir < 0 && x <= target)) {
        api.moveTo(target, s.y);
        return resolve();
      }
      api.moveTo(x, s.y);
      requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  });
  if (token !== walkToken) return; // stopped or superseded: whoever stopped us owns the state now
  state.walking = false;
  setMood("walking", false);
  api.savePosition();
}
function stopWalking() {
  walkToken++;
  state.walking = false;
  setMood("walking", false);
}
(function scheduleWander() {
  setTimeout(() => {
    if (Math.random() < 0.45) walk();
    scheduleWander();
  }, 9000 + Math.random() * 14000);
})();

// ---------------- drag, click, pet ----------------
let drag = null;
cat.addEventListener("pointerdown", async (e) => {
  if (e.button !== 0) return;
  touch();
  stopWalking();
  try {
    cat.setPointerCapture(e.pointerId);
  } catch {}
  const d = (drag = { pointerId: e.pointerId, startX: e.screenX, startY: e.screenY, moved: false, win: null });
  const s = await api.getWindowState();
  d.win = s; // d, not drag: a later press must not inherit this one's window state
});
// Ends a drag however the pointer goes away (release, cancel, lost capture, alt-tab, context menu).
function endDrag(wasRelease) {
  if (!drag) return;
  const d = drag;
  drag = null;
  try {
    if (cat.hasPointerCapture(d.pointerId)) cat.releasePointerCapture(d.pointerId);
  } catch {}
  if (d.moved) {
    state.dragging = false;
    setMood("dragging", false);
    api.savePosition();
    if (wasRelease) say(["Wheee!", "Nice spot.", "Mrrp, put me down gently!"][Math.floor(Math.random() * 3)], 2000);
  } else if (wasRelease) {
    toggleChat();
  }
}
cat.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  if (e.buttons === 0) return endDrag(false); // button released somewhere we didn't hear about
  const dx = e.screenX - drag.startX;
  const dy = e.screenY - drag.startY;
  if (!drag.moved && Math.hypot(dx, dy) > 4) {
    drag.moved = true;
    state.dragging = true;
    setMood("dragging", true);
    setIgnore(false);
  }
  if (drag.moved && drag.win) api.moveTo(drag.win.x + dx, drag.win.y + dy);
});
cat.addEventListener("pointerup", (e) => drag && e.pointerId === drag.pointerId && endDrag(true));
cat.addEventListener("pointercancel", () => endDrag(false));
cat.addEventListener("lostpointercapture", () => endDrag(false));
window.addEventListener("blur", () => endDrag(false));
cat.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  endDrag(false);
  api.showMenu();
});

// Petting: rub the mouse back and forth over Clawd.
let petDistance = 0;
let lastPet = null;
cat.addEventListener("mouseenter", () => setMood("hover", true));
cat.addEventListener("mouseleave", () => {
  setMood("hover", false);
  lastPet = null;
});
cat.addEventListener("mousemove", (e) => {
  if (drag) return;
  if (lastPet) petDistance += Math.hypot(e.clientX - lastPet.x, e.clientY - lastPet.y);
  lastPet = { x: e.clientX, y: e.clientY };
  if (petDistance > 700) {
    petDistance = 0;
    purr();
  }
});
setInterval(() => (petDistance = Math.max(0, petDistance - 150)), 500);

let happyTimer = null;
function purr() {
  touch();
  setMood("happy", true);
  for (let i = 0; i < 3; i++) setTimeout(() => float("♥", "", 75, 30), i * 220);
  say(["Purrrr…", "Mrrrp ♥", "Right behind the ears, yes."][Math.floor(Math.random() * 3)], 2200);
  clearTimeout(happyTimer);
  happyTimer = setTimeout(() => setMood("happy", false), 2200);
}

// ---------------- chat panel ----------------
function openChat() {
  touch();
  stopWalking();
  state.chatOpen = true;
  api.setChatOpen(true);
  speech.classList.add("hidden");
  chat.classList.remove("hidden");
  api.focus();
  setTimeout(() => input.focus(), 30);
  refreshStatus();
}
function closeChat() {
  state.chatOpen = false;
  api.setChatOpen(false);
  chat.classList.add("hidden");
  showSettings(false);
}
function toggleChat() {
  state.chatOpen ? closeChat() : openChat();
}

$("btn-close").addEventListener("click", closeChat);
$("btn-new").addEventListener("click", () => api.reset());
$("btn-settings").addEventListener("click", () => showSettings($("settings").classList.contains("hidden")));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeChat();
});

function addMessage(kind, text) {
  const el = document.createElement("div");
  el.className = `msg ${kind}`;
  if (kind === "clawd") el.innerHTML = window.renderMarkdown(text);
  else el.textContent = text;
  messagesEl.appendChild(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return el;
}

function greet() {
  messagesEl.innerHTML = "";
  addMessage("clawd", "Mrrp! I'm **Clawd**. Ask me anything - I'm a cat, but I'm also Claude. 🐾");
}

async function refreshStatus() {
  const s = await api.settingsStatus();
  if (!s.hasCredentials) {
    statusEl.textContent = "needs an API key";
    statusDot.className = "dot off";
  } else if (!state.busy) {
    statusEl.textContent = "here to help";
    statusDot.className = "dot";
  }
  return s;
}

function setBusy(busy) {
  state.busy = busy;
  statusDot.className = busy ? "dot busy" : "dot";
  statusEl.textContent = busy ? "thinking…" : "here to help";
  sendBtn.textContent = busy ? "■" : "➤";
  sendBtn.title = busy ? "Stop" : "Send (Enter)";
  sendBtn.classList.toggle("stop", busy);
}

let thought = null;
function showThought(on) {
  if (on && !thought) {
    thought = document.createElement("div");
    thought.className = "thought";
    thought.innerHTML = "<span>.</span><span>.</span><span>.</span>";
    fx.appendChild(thought);
  } else if (!on && thought) {
    thought.remove();
    thought = null;
  }
}

let current = null; // { el, text }
api.onDelta((t) => {
  if (!current) return;
  if (!current.text) {
    showThought(false);
    setMood("thinking", false);
    setMood("talking", true);
    statusEl.textContent = "typing…";
  }
  current.text += t;
  current.el.innerHTML = window.renderMarkdown(current.text);
  current.el.classList.add("typing");
  messagesEl.scrollTop = messagesEl.scrollHeight;
});
api.onResetText(() => {
  if (current) {
    current.text = "";
    current.el.innerHTML = "";
  }
});
let conversation = 0; // bumped on reset, so a reply from the old conversation is dropped
api.onChatReset(() => {
  conversation++;
  current = null;
  greet();
});

async function sendMessage() {
  const text = input.value.trim();
  if (!text || state.busy) return;
  // Claim the turn synchronously, before any await, so a double Enter can't send twice.
  setBusy(true);
  const status = await refreshStatus();
  if (!status.hasCredentials) {
    setBusy(false);
    showSettings(true);
    return;
  }
  input.value = "";
  autosize();
  addMessage("user", text);
  touch();
  setMood("thinking", true);
  showThought(true);

  const myConversation = conversation;
  const el = addMessage("clawd", "");
  el.classList.add("typing");
  const turn = (current = { el, text: "" });
  const res = await api.send(text);
  if (current === turn) current = null;
  el.classList.remove("typing");
  showThought(false);
  setMood("thinking", false);
  setMood("talking", false);
  setBusy(false);
  if (myConversation !== conversation) return; // the chat was reset meanwhile

  if (res && res.ok) {
    el.innerHTML = window.renderMarkdown(res.text || turn.text);
    if (res.truncated) addMessage("hint", "(reply was cut off)");
    if (!state.chatOpen) say(res.text.replace(/\s+/g, " ").slice(0, 60) + "…", 5000);
  } else if (res && res.error) {
    if (!turn.text) el.remove();
    addMessage("error", res.error);
    if (/API key|401/.test(res.error)) refreshStatus();
  } else {
    // user pressed stop
    if (!turn.text) el.remove();
    addMessage("hint", "(stopped)");
  }
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

$("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  state.busy ? api.stop() : sendMessage();
});
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});
function autosize() {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 90)}px`;
  input.style.overflowY = input.scrollHeight > 90 ? "auto" : "hidden";
}
input.addEventListener("input", autosize);

// ---------------- settings ----------------
function showSettings(on) {
  $("settings").classList.toggle("hidden", !on);
  messagesEl.classList.toggle("hidden", on);
  $("composer").classList.toggle("hidden", on);
  if (on) {
    $("key-input").value = "";
    api.settingsStatus().then((s) => {
      $("key-status").textContent = s.hasSavedKey
        ? "A key is saved in Clawd."
        : s.hasCredentials
          ? "No key saved here - using the ANTHROPIC_API_KEY environment variable / CLI sign-in."
          : "No credentials found yet.";
    });
    setTimeout(() => $("key-input").focus(), 30);
  }
}
$("key-save").addEventListener("click", async () => {
  const key = $("key-input").value.trim();
  if (!key) return;
  const res = await api.setApiKey(key);
  $("key-input").value = "";
  if (res && res.error) {
    $("key-status").textContent = res.error;
    return;
  }
  showSettings(false);
  refreshStatus();
  addMessage("hint", "Key saved. Let's chat!");
});
$("key-clear").addEventListener("click", async () => {
  await api.setApiKey("");
  showSettings(true);
  refreshStatus();
});
$("key-back").addEventListener("click", () => showSettings(false));
$("key-input").addEventListener("keydown", (e) => e.key === "Enter" && $("key-save").click());

api.onOpenChat(() => openChat());
api.onOpenSettings(() => {
  openChat();
  showSettings(true);
});

// ---------------- start ----------------
greet();
setTimeout(async () => {
  const s = await api.settingsStatus();
  say(s.hasCredentials ? "Mrrp! Click me to chat." : "Hi! Click me, then ⚙ to add an API key.", 5000);
}, 800);
