// Clawd skins: find, validate and load skin packs.
//
// A skin is a folder with a skin.json. Two kinds:
//
//   Palette skin - recolours the built-in cat:
//     { "name": "Midnight", "palette": { "fur-light": "#3a3a44", "fur-dark": "#1c1c22", ... } }
//
//   Sprite skin - replaces the cat with your own pictures, one per mood (only "idle" is required):
//     { "name": "Pixel cat", "sprites": { "idle": "idle.png", "walk": "walk.gif", "sleep": "sleep.png",
//       "happy": "happy.png", "talk": "talk.png", "think": "think.png", "drag": "drag.png",
//       "read": "read.png", "phone": "phone.png", "workout": "workout.png", "game": "game.png" }, "flip": true }
//
// Built-in skins live in src/skins/, the user's own in <userData>/skins/. Everything read from a skin
// folder is treated as untrusted: names and colours are validated, sprite files must sit directly in
// the skin's folder, and images are handed to the page as data: URLs so the page never sees file paths.
const fs = require("fs");
const path = require("path");

// A skin id is "<where>:<folder name>", e.g. "builtin:clawd" or "user:mycat".
const DEFAULT_SKIN = "builtin:clawd";
// The colours a palette skin may set. Each becomes a CSS variable (--fur-light, ...) on the cat.
const PALETTE_KEYS = ["fur-light", "fur-dark", "stripe", "belly", "inner", "eye", "glint", "nose", "mouth", "whisker"];
// The pictures a sprite skin may supply. The last four are the idle activities.
const MOODS = ["idle", "walk", "sleep", "happy", "talk", "think", "drag", "read", "phone", "workout", "game"];
const IMAGE_TYPES = { ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg" };
// Size limits keep a huge or malicious skin from freezing the app or filling memory.
const MAX_JSON_BYTES = 64 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_SKIN_BYTES = 20 * 1024 * 1024;
// Colours must be plain hex (#rgb, #rgba, #rrggbb, #rrggbbaa). Anything else, such as url(...),
// is dropped, so a skin can't sneak other CSS in through a colour value.
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
// Allowed folder and file names: letters, digits, _, space, dot and dash. No slashes, so no paths.
const FOLDER = /^[\w .-]{1,64}$/;

// Written into the user's skins folder the first time it's opened, as a how-to.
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
      "talk": "talk.gif", "think": "think.png", "drag": "drag.png",
      "read": "read.png", "phone": "phone.gif", "workout": "workout.gif", "game": "game.gif"
    },
    "flip": true
  }

The last four are Clawd's idle activities: reading a book, browsing on a
phone, lifting dumbbells and playing a handheld game.

Pictures are fitted into a 150 x 132 box, standing on its bottom edge.
Draw the pet facing right; "flip": true mirrors it when it walks left.
Each picture may be up to 4 MB, and a skin up to 20 MB in total.
`;

// Takes the two folders to look in and returns the skin functions. Passing the folders in (rather than
// working them out here) keeps this file free of Electron, so it can be tested with plain Node.
function createSkins({ builtinDir, userDir }) {
  const roots = { builtin: builtinDir, user: userDir };

  // Reads and parses a skin folder's skin.json. Throws if it's missing, too big or not valid JSON.
  function readManifest(dir) {
    const file = path.join(dir, "skin.json");
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_JSON_BYTES) throw new Error("skin.json missing or too large");
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object") throw new Error("skin.json is not an object");
    return raw;
  }

  // The display name for the menu: at most 40 characters, with control characters removed, along with
  // invisible Unicode (zero-width spaces, text-direction overrides, line separators) that a skin could
  // use to make its name look like something else.
  const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
  function cleanName(name, fallback) {
    if (typeof name !== "string") return fallback;
    const n = name.replace(UNSAFE_CHARS, "").trim().slice(0, 40);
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
    // Belt and braces: the resolved folder's parent must be exactly the root.
    return path.dirname(dir) === path.resolve(root) ? dir : null;
  }

  // Every skin found in both folders, as { id, name, kind, source }, for the Skin menu.
  // Only skin.json is read here; pictures are loaded later, when a skin is actually picked.
  function list() {
    const out = [];
    for (const [source, root] of Object.entries(roots)) {
      let entries = [];
      try {
        entries = fs.readdirSync(root, { withFileTypes: true });
      } catch {
        continue; // the folder doesn't exist yet (normal for the user folder)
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

  // Keeps only known colour names with valid hex values; missing ones keep the default (set in CSS).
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

  // Reads each mood's picture and returns { mood: "data:image/png;base64,..." }.
  // A data: URL carries the image bytes inside the string, so the page never needs file access.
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
      // lstat (not stat) looks at the link itself, so a symlink pointing elsewhere is refused.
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
    // lstat: a symlinked folder isn't a directory here, so it's refused. A missing folder (e.g. a skin
    // deleted since it was saved as the choice) gets the same short message, not a raw file-system error.
    let isDir = false;
    try {
      isDir = Boolean(dir) && fs.lstatSync(dir).isDirectory();
    } catch {}
    if (!isDir) throw new Error("unknown skin");
    const raw = readManifest(dir);
    const name = cleanName(raw.name, path.basename(dir));
    // A "sprites" key makes it a picture skin; otherwise it's a palette skin. "flip" defaults to on.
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
