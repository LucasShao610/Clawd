// Generates src/renderer/icon.png (a 64x64 cat head for the tray).
// Run with: node scripts/make-icon.js
//
// For every pixel it tests the shapes in order: ears, inner ears, head, muzzle, eyes, nose. A later
// shape paints over an earlier one, like layers. Testing the pixel's centre (x + 0.5) keeps it symmetric.
const fs = require("fs");
const path = require("path");
const { canvas, encode, inTri, inEll } = require("./png");

const N = 64;
const c = canvas(N, N);
const ORANGE = [217, 119, 87], PINK = [244, 169, 160], CREAM = [247, 228, 207], INK = [43, 27, 20];
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  const X = x + 0.5, Y = y + 0.5;
  let col = null;
  if (inTri(X, Y, [6, 34], [8, 4], [30, 18]) || inTri(X, Y, [58, 34], [56, 4], [34, 18])) col = ORANGE;
  if (inTri(X, Y, [11, 28], [12, 11], [25, 19]) || inTri(X, Y, [53, 28], [52, 11], [39, 19])) col = PINK;
  if (inEll(X, Y, 32, 38, 28, 23)) col = ORANGE;
  if (inEll(X, Y, 32, 48, 13, 9)) col = CREAM;
  if (inEll(X, Y, 21, 36, 4.5, 5.5) || inEll(X, Y, 43, 36, 4.5, 5.5)) col = INK;
  if (inTri(X, Y, [28, 43], [36, 43], [32, 47])) col = PINK;
  if (col) c.set(x, y, col);
}
const out = path.join(__dirname, "..", "src", "renderer", "icon.png");
fs.writeFileSync(out, encode(c));
console.log("wrote", out);
