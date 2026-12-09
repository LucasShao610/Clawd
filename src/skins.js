// Clawd skins: find, validate and load skin packs.
//
// A skin is a folder with a skin.json. Two kinds:
//
//   Palette skin - recolours the built-in cat:
//     { "name": "Midnight", "palette": { "fur-light": "#3a3a44", "fur-dark": "#1c1c22", ... } }
//
//   Sprite skin - replaces the cat with your own pictures, one per mood (only "idle" is required):
//     { "name": "Pixel cat", "sprites": { "idle": "idle.png", "walk": "walk.gif", "sleep": "sleep.png",
//       "happy": "happy.png", "talk": "talk.png", "think": "think.png", "drag": "drag.png" }, "flip": true }
//
// Built-in skins live in src/skins/, the user's own in <userData>/skins/. Everything read from a skin
// folder is treated as untrusted: names and colours are validated, sprite files must sit directly in
// the skin's folder, and images are handed to the page as data: URLs so the page never sees file paths.
const fs = require("fs");
const path = require("path");

const DEFAULT_SKIN = "builtin:clawd";
const PALETTE_KEYS = ["fur-light", "fur-dark", "stripe", "belly", "inner", "eye", "glint", "nose", "mouth", "whisker"];
const MOODS = ["idle", "walk", "sleep", "happy", "talk", "think", "drag"];
const IMAGE_TYPES = { ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg" };
const MAX_JSON_BYTES = 64 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_SKIN_BYTES = 20 * 1024 * 1024;
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FOLDER = /^[\w .-]{1,64}$/;

const USER_README = `Clawd skins
===========

Put each skin in its own folder here, with a skin.json inside, then choose
"Reload skins" from Clawd's menu and pick it under "Skin".

Recolour the built-in cat (any colours you leave out keep their default):

  {
    "name": "Mint",
    "palette": {
      "fur-light": "#9fe3c8", "fur-dark": "#5fb79a", "stripe": "#3f8f75",
      "belly": "#f2fbf7", "inner": "#f4a9a0", "eye": "#1d2b26", "glint": "#ffffff",
      "nose": "#e0706a", "mouth": "#7a2e2a", "whisker": "#2f4a40"
    }
  }

Or use your own pictures (PNG, GIF, WebP or JPEG; animated GIFs work).
Only "idle" is required; missing moods fall back to "idle":

  {
    "name": "My cat",
    "sprites": {
      "idle": "idle.png", "walk": "walk.gif", "sleep": "sleep.png", "happy": "happy.png",
      "talk": "talk.gif", "think": "think.png", "drag": "drag.png"
    },
    "flip": true
  }

Pictures are fitted into a 150 x 132 box, standing on its bottom edge.
Draw the pet facing right; "flip": true mirrors it when it walks left.
Each picture may be up to 4 MB, and a skin up to 20 MB in total.
`;

function createSkins({ builtinDir, userDir }) {
  const roots = { builtin: builtinDir, user: userDir };

  function readManifest(dir) {
    const file = path.join(dir, "skin.json");
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_JSON_BYTES) throw new Error("skin.json missing or too large");
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object") throw new Error("skin.json is not an object");
    return raw;
  }

  function cleanName(name, fallback) {
    if (typeof name !== "string") return fallback;
    const n = name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 40);
    return n || fallback;
  }

  // Resolve "builtin:clawd" / "user:mycat" to a folder, refusing anything that isn't a plain child folder.
  function folderFor(id) {
    if (typeof id !== "string") return null;
    const m = /^(builtin|user):(.+)$/.exec(id);
    if (!m || !FOLDER.test(m[2]) || m[2] === "." || m[2] === "..") return null;
    const root = roots[m[1]];
    if (!root) return null;
    const dir = path.join(root, m[2]);
    return path.dirname(dir) === path.resolve(root) ? dir : null;
  }

  function list() {
    const out = [];
    for (const [source, root] of Object.entries(roots)) {
      let entries = [];
      try {
        entries = fs.readdirSync(root, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of entries) {
        if (!ent.isDirectory() || !FOLDER.test(ent.name)) continue;
        const id = `${source}:${ent.name}`;
        try {
          const raw = readManifest(path.join(root, ent.name));
          const kind = raw.sprites ? "sprites" : "palette";
          out.push({ id, name: cleanName(raw.name, ent.name), kind, source });
        } catch {
          // not a skin, or a broken one: leave it out of the menu
        }
      }
    }
    // Built-ins first (default on top), then the user's, each alphabetical.
    return out.sort((a, b) =>
      a.source !== b.source ? (a.source === "builtin" ? -1 : 1) : a.id === DEFAULT_SKIN ? -1 : b.id === DEFAULT_SKIN ? 1 : a.name.localeCompare(b.name),
    );
  }

  function loadPalette(raw) {
    const palette = {};
    if (raw.palette && typeof raw.palette === "object") {
      for (const key of PALETTE_KEYS) {
        const v = raw.palette[key];
        if (typeof v === "string" && COLOR.test(v)) palette[key] = v;
      }
    }
    return palette;
  }

  function loadSprites(dir, raw) {
    if (!raw.sprites || typeof raw.sprites !== "object") throw new Error("no sprites");
    const sprites = {};
    let total = 0;
    for (const mood of MOODS) {
      const name = raw.sprites[mood];
      if (typeof name !== "string") continue;
      // Only a bare file name in the skin's own folder: no paths, no "..", nothing elsewhere on disk.
      if (name !== path.basename(name) || !FOLDER.test(name)) throw new Error(`bad file name for "${mood}"`);
      const type = IMAGE_TYPES[path.extname(name).toLowerCase()];
      if (!type) throw new Error(`"${name}" is not a PNG, GIF, WebP or JPEG`);
      const file = path.join(dir, name);
      const stat = fs.lstatSync(file);
      if (!stat.isFile()) throw new Error(`"${name}" is not a file`);
      if (stat.size > MAX_IMAGE_BYTES) throw new Error(`"${name}" is larger than 4 MB`);
      total += stat.size;
      if (total > MAX_SKIN_BYTES) throw new Error("skin images add up to more than 20 MB");
      sprites[mood] = `data:${type};base64,${fs.readFileSync(file).toString("base64")}`;
    }
    if (!sprites.idle) throw new Error('a sprite skin needs at least an "idle" picture');
    return sprites;
  }

  // Returns a ready-to-render skin, or throws with a message suitable for the user.
  function load(id) {
    const dir = folderFor(id);
    if (!dir || !fs.lstatSync(dir).isDirectory()) throw new Error("unknown skin"); // no symlinked folders
    const raw = readManifest(dir);
    const name = cleanName(raw.name, path.basename(dir));
    if (raw.sprites) return { id, name, kind: "sprites", sprites: loadSprites(dir, raw), flip: raw.flip !== false };
    return { id, name, kind: "palette", palette: loadPalette(raw) };
  }

  // Creates the user's skins folder with a how-to file, and returns its path.
  function ensureUserDir() {
    fs.mkdirSync(userDir, { recursive: true });
    const readme = path.join(userDir, "README.txt");
    if (!fs.existsSync(readme)) fs.writeFileSync(readme, USER_README);
    return userDir;
  }

  return { list, load, ensureUserDir, DEFAULT_SKIN };
}

module.exports = { createSkins, DEFAULT_SKIN };
