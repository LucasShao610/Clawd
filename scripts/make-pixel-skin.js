// Generates the built-in "Pixel Clawd" sprite skin (src/skins/pixel/): one PNG per mood.
// It doubles as a worked example of a sprite skin.
// Run with: node scripts/make-pixel-skin.js
//
// Each mood is the same small cat with a different face. It's drawn on a tiny 40 x 35 grid, outlined,
// then enlarged 4x with nearest-neighbour scaling so the pixels stay sharp and blocky.
const fs = require("fs");
const path = require("path");
const { canvas, scale, encode, inTri, inEll } = require("./png");

const W = 40, H = 35, ZOOM = 4; // drawn on a 40x35 grid, saved at 160x140
const C = {
  fur: [226, 128, 88], furDark: [190, 96, 60], belly: [248, 228, 205], inner: [244, 169, 160],
  outline: [74, 40, 26], eye: [43, 27, 20], glint: [255, 255, 255], nose: [224, 112, 106], mouth: [122, 46, 42],
};

// Draws one pose. eyes: "open" | "up" | "wide" | "closed" | "happy"; mouth: "open" | "closed";
// lift raises the cat by that many grid pixels. Returns the enlarged canvas.
function drawCat({ eyes = "open", mouth = "closed", lift = 0 }) {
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
    if (eyes === "open" || eyes === "up") {
      const oy = eyes === "up" ? -1 : 0;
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
  return scale(c, ZOOM);
}

// One pose per mood. Writing each PNG and listing it in skin.json is all a sprite skin needs.
const poses = {
  idle: {},
  walk: {},
  sleep: { eyes: "closed" },
  happy: { eyes: "happy" },
  talk: { mouth: "open" },
  think: { eyes: "up" },
  drag: { eyes: "wide", mouth: "open", lift: 1 },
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
