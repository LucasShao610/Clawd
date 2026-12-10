// Generates the built-in "Pixel Clawd" sprite skin (src/skins/pixel/): one PNG per mood.
// It doubles as a worked example of a sprite skin.
// Run with: node scripts/make-pixel-skin.js
//
// Each mood is the same small cat with a different face, and the idle activities add a prop (a book,
// phone, dumbbells or game console). It's drawn on a tiny 40 x 35 grid, outlined, then enlarged 4x with
// nearest-neighbour scaling so the pixels stay sharp and blocky.
const fs = require("fs");
const path = require("path");
const { canvas, scale, encode, inTri, inEll } = require("./png");

const W = 40, H = 35, ZOOM = 4; // drawn on a 40x35 grid, saved at 160x140
const C = {
  fur: [226, 128, 88], furDark: [190, 96, 60], belly: [248, 228, 205], inner: [244, 169, 160],
  outline: [74, 40, 26], eye: [43, 27, 20], glint: [255, 255, 255], nose: [224, 112, 106], mouth: [122, 46, 42],
};

// Draws one pose. eyes: "open" | "up" | "down" | "wide" | "closed" | "happy"; mouth: "open" | "closed";
// lift raises the cat by that many grid pixels; prop is a key of PROPS ("book", "phone", "weights",
// "game") or null. Returns the enlarged canvas.
function drawCat({ eyes = "open", mouth = "closed", lift = 0, prop = null }) {
  const c = canvas(W, H);
  // Paints every pixel whose centre passes the shape test.
  const fill = (test, col) => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (test(x + 0.5, y + 0.5)) c.set(x, y, col);
  };
  const dy = -lift; // raise the head/body for the "drag" pose
  // tail (a chain of blobs curling up on the right), behind the body
  [[29, 31], [32, 29], [34, 26], [35, 23], [34, 20], [32, 18]].forEach(([x, y]) => fill((X, Y) => inEll(X, Y, x, y + dy, 2.3, 2.3), C.fur));
  fill((X, Y) => inEll(X, Y, 32, 17.5 + dy, 1.8, 1.6), C.furDark);
  // body, belly, paws
  fill((X, Y) => inEll(X, Y, 20, 27 + dy, 10, 8) && Y < 33.5, C.fur);
  fill((X, Y) => inEll(X, Y, 20, 28.5 + dy, 5, 5.5) && Y < 33.5, C.belly);
  fill((X, Y) => inEll(X, Y, 15.5, 33, 3, 1.6) || inEll(X, Y, 24.5, 33, 3, 1.6), C.belly);
  // ears and head
  fill((X, Y) => inTri(X, Y, [8, 11 + dy], [10, 1 + dy], [18, 6 + dy]) || inTri(X, Y, [32, 11 + dy], [30, 1 + dy], [22, 6 + dy]), C.fur);
  fill((X, Y) => inTri(X, Y, [11, 8 + dy], [11.5, 4 + dy], [15, 6.5 + dy]) || inTri(X, Y, [29, 8 + dy], [28.5, 4 + dy], [25, 6.5 + dy]), C.inner);
  fill((X, Y) => inEll(X, Y, 20, 13 + dy, 12.5, 9.5), C.fur);
  fill((X, Y) => inEll(X, Y, 20, 17.5 + dy, 5.5, 3.5), C.belly);
  // forehead stripes
  for (const [x, y0, y1] of [[17, 5, 7], [20, 4, 7], [23, 5, 7]]) for (let y = y0; y <= y1; y++) c.set(x, y + dy, C.furDark);

  // outline every empty pixel that touches the cat
  const filled = (x, y) => x >= 0 && y >= 0 && x < W && y < H && c.get(x, y)[3] > 0;
  const edge = [];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (!filled(x, y) && (filled(x - 1, y) || filled(x + 1, y) || filled(x, y - 1) || filled(x, y + 1))) edge.push([x, y]);
  edge.forEach(([x, y]) => c.set(x, y, C.outline));

  // face
  const px = (x, y, col) => c.set(x, y + dy, col);
  const eyePos = [14, 24]; // left x of each eye
  for (const ex of eyePos) {
    if (eyes === "open" || eyes === "up" || eyes === "down") {
      const oy = eyes === "up" ? -1 : eyes === "down" ? 1 : 0;
      for (let y = 11; y <= 13; y++) for (let x = ex; x <= ex + 1; x++) px(x, y + oy, C.eye);
      px(ex + (eyes === "up" ? 1 : 0), 11 + oy, C.glint);
    } else if (eyes === "wide") {
      for (let y = 10; y <= 13; y++) for (let x = ex - 1; x <= ex + 2; x++) px(x, y, C.eye);
      px(ex, 10, C.glint);
      px(ex + 1, 11, C.glint);
    } else if (eyes === "closed") {
      px(ex - 1, 12, C.eye); px(ex, 13, C.eye); px(ex + 1, 13, C.eye); px(ex + 2, 12, C.eye);
    } else if (eyes === "happy") {
      px(ex - 1, 13, C.eye); px(ex, 12, C.eye); px(ex + 1, 12, C.eye); px(ex + 2, 13, C.eye);
    }
  }
  px(19, 16, C.nose); px(20, 16, C.nose); px(21, 16, C.nose); px(20, 17, C.nose);
  if (mouth === "open") {
    for (let y = 18; y <= 19; y++) for (let x = 19; x <= 21; x++) px(x, y, C.mouth);
  } else {
    px(18, 18, C.eye); px(19, 19, C.eye); px(20, 18, C.eye); px(21, 19, C.eye); px(22, 18, C.eye);
  }
  if (eyes === "happy") { px(11, 15, C.inner); px(12, 15, C.inner); px(28, 15, C.inner); px(29, 15, C.inner); }
  if (prop) PROPS[prop](c);
  return scale(c, ZOOM);
}

// Fills the rectangle from (x0, y0) to (x1, y1), inclusive.
function rect(c, x0, y0, x1, y1, col) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) c.set(x, y, col);
}

// Idle-activity props, drawn over the finished cat (outline and face included).
// Each includes the front paws (little fur blocks) holding it.
const P = {
  cover: [79, 115, 184], spine: [52, 80, 140], page: [255, 253, 246], text: [196, 178, 160], frame: [58, 42, 34],
  phone: [45, 42, 51], screen: [234, 244, 255], postA: [255, 179, 138], postB: [156, 201, 245],
  plate: [59, 63, 72], bar: [143, 148, 156], band: [226, 80, 76],
  console: [123, 99, 214], dark: [31, 36, 51], ground: [79, 191, 106], hero: [255, 209, 102], coin: [255, 224, 138], btn: [255, 122, 122],
};
const PROPS = {
  book(c) {
    rect(c, 10, 23, 30, 30, P.cover);
    rect(c, 11, 23, 19, 29, P.page);
    rect(c, 21, 23, 29, 29, P.page);
    rect(c, 20, 23, 20, 30, P.spine);
    for (const y of [25, 27]) { rect(c, 12, y, 18, y, P.text); rect(c, 22, y, 28, y, P.text); }
    rect(c, 8, 26, 10, 28, C.fur);
    rect(c, 30, 26, 32, 28, C.fur);
    // reading glasses: two frames around the (lowered) eyes and a bridge
    for (const ex of [14, 24]) {
      rect(c, ex - 2, 10, ex + 3, 10, P.frame); rect(c, ex - 2, 15, ex + 3, 15, P.frame);
      rect(c, ex - 2, 10, ex - 2, 15, P.frame); rect(c, ex + 3, 10, ex + 3, 15, P.frame);
    }
    rect(c, 18, 11, 21, 11, P.frame);
  },
  phone(c) {
    rect(c, 17, 21, 23, 30, P.phone);
    rect(c, 18, 22, 22, 28, P.screen);
    rect(c, 19, 23, 21, 24, P.postA);
    rect(c, 19, 26, 21, 27, P.postB);
    rect(c, 16, 29, 24, 31, C.fur);
    rect(c, 24, 25, 25, 26, C.fur); // thumb
  },
  weights(c) {
    for (const x0 of [4, 29]) {
      rect(c, x0, 18, x0 + 1, 23, P.plate);
      rect(c, x0 + 5, 18, x0 + 6, 23, P.plate);
      rect(c, x0 + 2, 20, x0 + 4, 21, P.bar);
      rect(c, x0 + 2, 19, x0 + 4, 22, C.fur); // paw gripping the bar
    }
    // headband across the forehead: only fur pixels inside the head itself, so the ears and outline stay
    const furry = (col) => [C.fur, C.furDark].some((f) => f.every((v, i) => v === col[i]));
    for (let x = 9; x <= 31; x++)
      for (const y of [5, 6]) if (inEll(x + 0.5, y + 0.5, 20, 13, 12.5, 9.5) && furry(c.get(x, y))) c.set(x, y, P.band);
  },
  game(c) {
    rect(c, 10, 23, 30, 30, P.console);
    for (const [x, y] of [[10, 23], [30, 23], [10, 30], [30, 30]]) c.set(x, y, C.outline); // rounded corners
    rect(c, 15, 24, 25, 29, P.dark);
    rect(c, 15, 29, 25, 29, P.ground);
    rect(c, 17, 27, 18, 28, P.hero);
    c.set(22, 25, P.coin);
    rect(c, 11, 26, 13, 26, P.dark); rect(c, 12, 25, 12, 27, P.dark); // d-pad
    c.set(28, 25, P.btn); c.set(27, 27, P.hero); // buttons
    rect(c, 8, 28, 10, 30, C.fur);
    rect(c, 30, 28, 32, 30, C.fur);
  },
};

// One pose per mood. Writing each PNG and listing it in skin.json is all a sprite skin needs.
const poses = {
  idle: {},
  walk: {},
  sleep: { eyes: "closed" },
  happy: { eyes: "happy" },
  talk: { mouth: "open" },
  think: { eyes: "up" },
  drag: { eyes: "wide", mouth: "open", lift: 1 },
  read: { eyes: "down", prop: "book" },
  phone: { eyes: "down", prop: "phone" },
  workout: { eyes: "happy", prop: "weights" },
  game: { eyes: "down", prop: "game" },
};
const dir = path.join(__dirname, "..", "src", "skins", "pixel");
fs.mkdirSync(dir, { recursive: true });
const sprites = {};
for (const [mood, pose] of Object.entries(poses)) {
  fs.writeFileSync(path.join(dir, `${mood}.png`), encode(drawCat(pose)));
  sprites[mood] = `${mood}.png`;
}
fs.writeFileSync(path.join(dir, "skin.json"), JSON.stringify({ name: "Pixel Clawd", sprites, flip: true }, null, 2) + "\n");
console.log("wrote", dir);
