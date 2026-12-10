// Clawd - renderer: cat behaviour (idle, walk, drag, pet, sleep) and the chat UI.
//
// This is ordinary browser JavaScript running inside the window. It can't move the window, read files or
// call Claude itself; for all of that it asks the main process through `window.clawd` (see preload.js).
//
// The cat's look is driven by CSS classes on #cat ("walking", "sleeping", "happy", "talking", ...).
// The code here only adds and removes those classes; style.css turns them into animations, and for
// picture skins updateSprite() swaps the image.
const api = window.clawd;
const $ = (id) => document.getElementById(id); // shorthand for looking up elements by id

const cat = $("cat");
const fx = $("fx");
const chat = $("chat");
const messagesEl = $("messages");
const input = $("input");
const sendBtn = $("btn-send");
const speech = $("speech");
const statusEl = $("status");
const statusDot = $("status-dot");

// What the cat is doing right now. Most behaviours check these first, e.g. it won't wander off
// while you're chatting, or fall asleep while it's being dragged.
const state = {
  chatOpen: false,
  busy: false, // waiting for or streaming a reply
  sleeping: false,
  walking: false,
  dragging: false,
  activity: null, // the idle activity in progress ("reading", "phone", ...), or null
  lastActivity: Date.now(), // for falling asleep after a minute of being left alone
  facingLeft: false,
};

// ---------------- click-through: only the cat and the chat panel catch the mouse ----------------
// The window is a big transparent rectangle, and you should be able to click through its empty parts.
// The main process forwards mouse movement even while clicks pass through, so on each move we check
// whether the pointer is over an element marked class="hit" and turn click-through off only there.
let ignoring = true;
function setIgnore(ignore) {
  if (ignore === ignoring) return; // only send a message when it actually changes
  ignoring = ignore;
  api.setIgnoreMouse(ignore);
}
document.addEventListener("mousemove", (e) => {
  if (state.dragging) return;
  setIgnore(!e.target.closest(".hit"));
});
document.addEventListener("mouseleave", () => !state.dragging && setIgnore(true));

// ---------------- cat mood helpers ----------------
// Turns a mood class on or off. Several can be on at once (e.g. "hover" and "talking").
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
  ["reading", "read"],
  ["phone", "phone"],
  ["workout", "workout"],
  ["gaming", "game"],
];
// Picks the picture for the most important active mood, e.g. "drag" beats "walk".
function updateSprite() {
  if (!skin || skin.kind !== "sprites") return;
  const hit = SPRITE_FOR_MOOD.find(([cls, key]) => cat.classList.contains(cls) && skin.sprites[key]);
  const src = skin.sprites[hit ? hit[1] : "idle"];
  if (sprite.getAttribute("src") !== src) sprite.src = src; // don't restart an animated GIF needlessly
}

// Shows a skin the main process sent. It first clears the previous skin's colours, then either shows
// the picture (sprite skin) or sets the new colours as CSS variables (palette skin).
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
api.getSkin().then(applySkin); // the skin chosen last time, on startup
api.onSkinChanged((s) => {
  applySkin(s);
  // No "new look" line when the change isn't the user's pick (falling back after a broken skin, or
  // "Reload skins"): the main process has its own message for those, which this would cover up.
  if (s.announce === false) return;
  // "Midnight (black cat)" -> "Midnight", so the line fits in the bubble
  const shortName = s.name.replace(/\s*\(.*\)\s*$/, "") || s.name;
  say(pick(LINES.newLook)(shortName), 2000);
});
api.onSay((text) => say(text, 4000));

// ---------------- little effects ----------------
// Floats a character (a heart, a "z") up from the cat. The CSS animation fades it out, then it's removed.
function float(text, cls = "", x = 75, y = 40) {
  const el = document.createElement("div");
  el.className = `float ${cls}`;
  el.textContent = text;
  el.style.left = `${x + (Math.random() * 30 - 15)}px`;
  el.style.top = `${y}px`;
  fx.appendChild(el);
  el.addEventListener("animationend", () => el.remove());
}

// ---------------- things Clawd says ----------------
// Each moment has a few lines and one is picked at random. The speech bubble is a single line about
// 30 characters wide, so keep them short. (The idle-activity lines live in ACTIVITIES further down.)
const LINES = {
  // put down after being dragged
  drop: [
    "Wheee!", "Nice spot.", "Mrrp, put me down gently!", "This is a great view.", "Ooh, new territory.",
    "I'll allow it.", "Good choice, human.", "Smells different over here.", "Again! Again!", "I meant to come here anyway.",
    "Sunbeam potential: high.", "Home sweet new home.",
  ],
  // petted
  purr: [
    "Purrrr…", "Mrrrp ♥", "Right behind the ears, yes.", "Don't stop. Ever.", "You may continue.",
    "Best. Human. Ever.", "A little to the left…", "This is the life.", "Prrrrrrt ♥", "Okay, you're my favourite.",
    "Chin scratches next, please.", "My motor's running.",
  ],
  // hello on startup, when it can already chat
  hello: [
    "Mrrp! Click me to chat.", "Hi! Click me to chat.", "Back on duty. Click to chat!", "*stretch* Hello! Click me.",
    "Need help? Click me!", "Your desk cat has arrived.", "Hi again! Tap me to talk.",
  ],
  // first message in the chat panel (markdown is fine here: it's the chat, not the bubble)
  greet: [
    "Mrrp! I'm **Clawd**. Ask me anything - I'm a cat, but I'm also Claude. 🐾",
    "Hi, I'm **Clawd**! Part cat, part Claude, all ears. What's on your mind? 🐾",
    "*stretches* Oh, hello! I'm **Clawd**. Questions, ideas, code - I'm here to help. 🐾",
    "Mrrrow! **Clawd** here. Ask me anything; I promise not to knock it off the table. 🐾",
    "Hey there! I'm **Clawd**, your desktop cat (and Claude). What can I help with? 🐾",
  ],
  // a new skin was chosen; each takes the skin's name
  newLook: [
    (name) => `New look: ${name}!`,
    (name) => `${name}? I look fabulous.`,
    (name) => `Feeling very ${name} today.`,
    (name) => `How's ${name} on me?`,
    () => "Fresh fur, who dis?",
    () => "Do I look different?",
  ],
};

// A random line from the list, avoiding the one used last time from the same list when possible.
const lastPicked = new Map();
function pick(list) {
  let i = Math.floor(Math.random() * list.length);
  if (list.length > 1 && i === lastPicked.get(list)) i = (i + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length;
  lastPicked.set(list, i);
  return list[i];
}

// Shows a short line in the speech bubble for `ms` milliseconds. Skipped while the chat is open,
// since the bubble would sit behind the panel. textContent (not innerHTML) keeps it plain text.
let speechTimer = null;
function say(text, ms = 3500) {
  if (state.chatOpen) return;
  speech.textContent = text;
  speech.classList.remove("hidden");
  clearTimeout(speechTimer);
  speechTimer = setTimeout(() => speech.classList.add("hidden"), ms);
}

// Called on any interaction: resets the sleep timer, wakes the cat up and ends any idle activity.
// (Walks are stopped separately, with stopWalking(), by the interactions that need it.)
function touch() {
  state.lastActivity = Date.now();
  if (state.sleeping) wake();
  if (state.activity) stopActivity();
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
// Every 2 seconds: if nothing has happened for a minute and the cat is idle, it dozes off.
// (Not while it's busy with an activity: that ends on its own first.)
setInterval(() => {
  if (!state.sleeping && !state.chatOpen && !state.busy && !state.walking && !state.dragging && !state.activity && Date.now() - state.lastActivity > 60000) sleep();
}, 2000);

// ---------------- idle activities ----------------
// When left alone, Clawd sometimes picks up a hobby for a little while. Each activity is a mood class on
// #cat: style.css shows the props and animates them, and picture skins can supply a sprite for it.
// `fx` floats a little effect now and then; `lines` are things Clawd might say when starting.
const ACTIVITIES = {
  reading: {
    lines: [
      "Just one more chapter…", "Ooh, a plot twist.", "This mystery is purrfect.", "Reading about famous cats.",
      "Shh, it's getting good.", "The butler did it. Obviously.", "Learning 101 ways to nap.", "A cat-astrophic cliffhanger!",
      "Don't spoil the ending.", "Plotting… I mean, reading.",
    ],
    fx: () => float("✎", "", 110, 70),
  },
  phone: {
    lines: [
      "Scrolling cat videos.", "Liking all the fish pics.", "Ooh, a new meme.", "Checking my notifications.",
      "Just one more scroll.", "Ordering more boxes.", "Following @laserpointer.", "Someone posted a dog. Ew.",
      "Texting the neighbour's cat.", "Updating my nap schedule.",
    ],
    fx: () => float("♥", "", 95, 70),
  },
  workout: {
    lines: [
      "Feel the burn!", "One more rep!", "Gotta stay pounce-ready.", "Cardio? I prefer curls.",
      "Do you even lift, bro?", "Never skip paw day.", "Getting swole for treats.", "Nine lives, zero rest days.",
      "These are… heavy.", "Beach-bod for sunbeams.",
    ],
    fx: () => float("💦", "", Math.random() < 0.5 ? 40 : 110, 40),
  },
  gaming: {
    lines: [
      "New high score incoming!", "Boss fight. Don't distract me!", "Just one more level…", "Collecting all the coins.",
      "Speedrun attempt #47.", "Who put lava here?!", "I'm on my ninth life.", "Mashing buttons. It's skill.",
      "Saving the princess-cat.", "Lag! That was lag!",
    ],
    fx: () => float("★", "star", 75, 70),
  },
};
let activityTimer = null;
let activityFx = null;
// Free to start something: not asleep, chatting, thinking, walking or being held.
const canStartActivity = () => !state.activity && !state.walking && !state.dragging && !drag && !state.chatOpen && !state.sleeping && !state.busy;

// Starts an activity (a random one if none is given) for 15-35 seconds. `force` is for the menu, which
// may start one even mid-walk or asleep. While the chat is open the menu request is ignored, since the
// panel covers the cat; Clawd says so in the chat instead.
function startActivity(name, { force = false } = {}) {
  if (force) {
    if (state.chatOpen) return addMessage("hint", "(close the chat to watch me do that)");
    if (state.busy || state.dragging || drag) return;
    if (state.activity) stopActivity();
    stopWalking();
    if (state.sleeping) wake();
  } else if (!canStartActivity()) return;
  const names = Object.keys(ACTIVITIES);
  if (!Object.hasOwn(ACTIVITIES, name)) name = names[Math.floor(Math.random() * names.length)];
  const act = ACTIVITIES[name];
  // a pet just before this would otherwise leave the happy face on during the activity
  clearTimeout(happyTimer);
  setMood("happy", false);
  state.activity = name;
  setMood(name, true);
  if (force || Math.random() < 0.6) say(pick(act.lines), 3000);
  activityFx = setInterval(() => Math.random() < 0.6 && act.fx(), 2500);
  activityTimer = setTimeout(stopActivity, 15000 + Math.random() * 20000);
}
function stopActivity() {
  if (!state.activity) return;
  setMood(state.activity, false);
  state.activity = null;
  clearInterval(activityFx);
  clearTimeout(activityTimer);
  state.lastActivity = Date.now(); // a fresh minute before it gets sleepy
}

// ---------------- wandering ----------------
// Now and then the cat walks a short way left or right. Walking moves the whole window, one small step
// per animation frame, by asking the main process to reposition it.
let walkToken = 0; // each walk owns a token; stopWalking() or a newer walk invalidates it
const canWalk = () => !state.walking && !state.activity && !state.dragging && !drag && !state.chatOpen && !state.sleeping && !state.busy;
async function walk() {
  if (!canWalk()) return;
  const s = await api.getWindowState();
  if (!s || !canWalk()) return; // things may have changed during the round trip
  const token = ++walkToken;
  // Aim a little inside the main process's clamp so the last step is never undone by it. The walk may
  // still start from right at the edge (where a drag can leave the cat); it just heads inwards from there.
  const minX = s.minX + 10;
  const maxX = s.maxX - 10;
  if (minX >= maxX) return; // a screen too narrow to walk on
  // Pick a random distance and direction; turn around if that would walk off the edge.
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
  // requestAnimationFrame calls step() once per screen refresh. Moving speed * elapsed-time each frame
  // keeps the speed the same on 60 Hz and 144 Hz screens. The promise resolves when the walk is over.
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
// Interrupts a walk (when you grab the cat or open the chat). Bumping the token makes step() quit.
// The cat stopped partway, so remember where it got to.
function stopWalking() {
  walkToken++;
  if (state.walking) api.savePosition();
  state.walking = false;
  setMood("walking", false);
}
// Every 9-23 seconds Clawd may do something: a 40% chance of a walk, 25% of an idle activity
// (each only if the cat is free for it), otherwise it just sits there looking cute.
(function scheduleWander() {
  setTimeout(() => {
    const roll = Math.random();
    if (roll < 0.4) walk();
    else if (roll < 0.65) startActivity();
    scheduleWander();
  }, 9000 + Math.random() * 14000);
})();

// ---------------- drag, click, pet ----------------
// Pressing on the cat starts a possible drag. If the pointer moves more than 4 px before release it's a
// drag (the window follows the mouse); if not, it was a click, which opens or closes the chat.
let drag = null; // the press in progress: where it started and where the window was
cat.addEventListener("pointerdown", async (e) => {
  if (e.button !== 0) return; // left button only
  touch();
  stopWalking();
  // Pointer capture keeps sending us move/up events even when the mouse leaves the cat mid-drag.
  try {
    cat.setPointerCapture(e.pointerId);
  } catch {}
  const d = (drag = { pointerId: e.pointerId, startX: e.screenX, startY: e.screenY, moved: false, win: null });
  const s = await api.getWindowState(); // the window's position when the press began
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
    if (wasRelease) say(pick(LINES.drop), 2000);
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
  // Screen coordinates are used (not page ones), because the page itself moves with the window.
  if (drag.moved && drag.win) api.moveTo(drag.win.x + dx, drag.win.y + dy);
});
cat.addEventListener("pointerup", (e) => drag && e.pointerId === drag.pointerId && endDrag(true));
cat.addEventListener("pointercancel", () => endDrag(false));
cat.addEventListener("lostpointercapture", () => endDrag(false));
window.addEventListener("blur", () => endDrag(false));
// Right-click: show the app menu (the same one as the tray icon) instead of the browser's.
cat.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  endDrag(false);
  api.showMenu();
});

// Petting: rub the mouse back and forth over Clawd. We add up how far the mouse travels over the cat;
// past 700 px it purrs. The total also drains over time, so it takes steady rubbing, not a slow pass.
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

// Happy face, three floating hearts and a purr line for about two seconds.
let happyTimer = null;
function purr() {
  touch();
  setMood("happy", true);
  for (let i = 0; i < 3; i++) setTimeout(() => float("♥", "", 75, 30), i * 220);
  say(pick(LINES.purr), 2200);
  clearTimeout(happyTimer);
  happyTimer = setTimeout(() => setMood("happy", false), 2200);
}

// ---------------- chat panel ----------------
// The panel is always in the page, just hidden. Opening it also tells the main process, which nudges the
// window down if the panel would poke off the top of the screen, and focuses the window for typing.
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

// Adds a bubble to the chat. kind is "user", "clawd", "error" or "hint" (a small grey note).
// Only Clawd's replies are rendered as markdown; renderMarkdown escapes HTML first, so innerHTML is safe.
// Everything else goes in as plain text.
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
  addMessage("clawd", pick(LINES.greet));
}

// Updates the dot and label in the chat header ("needs an API key" / "here to help").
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

// While a reply is coming, the send button becomes a stop button.
function setBusy(busy) {
  state.busy = busy;
  statusDot.className = busy ? "dot busy" : "dot";
  statusEl.textContent = busy ? "thinking…" : "here to help";
  sendBtn.textContent = busy ? "■" : "➤";
  sendBtn.title = busy ? "Stop" : "Send (Enter)";
  sendBtn.classList.toggle("stop", busy);
}

// The "..." thought bubble over the cat's head while it waits for the first words of a reply.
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

// Streaming: each chunk of the reply arrives here. We keep the text so far and re-render the whole
// bubble each time, because a chunk can end halfway through some **bold** or a code block.
let current = null; // the reply bubble being filled: { el, text }
api.onDelta((t) => {
  if (!current) return;
  if (!current.text) {
    // first words: stop "thinking", start "talking"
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
// The reply is being regenerated on a fallback model: wipe what was shown so far.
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

// Sends what's in the text box. While the reply streams in, onDelta above fills the bubble; when
// api.send() resolves we tidy up and show the final text, an error, or "(stopped)".
async function sendMessage() {
  const text = input.value.trim();
  if (!text || state.busy) return;
  // Claim the turn synchronously, before any await, so a double Enter can't send twice.
  setBusy(true);
  const status = await refreshStatus();
  if (!status.hasCredentials) {
    // no key yet: open the key screen instead, and keep the typed message in the box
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
    // if you closed the chat while waiting, the cat says the start of its reply in the bubble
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

// The send button doubles as stop while busy. Enter sends; Shift+Enter adds a new line.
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
// Grows the text box with its content, up to 90 px, then scrolls.
function autosize() {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 90)}px`;
  input.style.overflowY = input.scrollHeight > 90 ? "auto" : "hidden";
}
input.addEventListener("input", autosize);

// ---------------- settings ----------------
// The ⚙ screen swaps the message list and text box for the API-key form, inside the same panel.
// The key goes to the main process to be encrypted and saved; the page never gets it back.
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

// "Open chat", "Set API key…" and the Activities submenu from the tray menu.
api.onOpenChat(() => openChat());
api.onActivity((name) => startActivity(name, { force: true }));
api.onOpenSettings(() => {
  openChat();
  showSettings(true);
});

// ---------------- start ----------------
// Put the greeting in the chat, and after a moment say hello in the bubble.
greet();
setTimeout(async () => {
  const s = await api.settingsStatus();
  say(s.hasCredentials ? pick(LINES.hello) : "Hi! Click me, then ⚙ to add an API key.", 5000);
}, 800);
