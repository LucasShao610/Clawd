// Generates src/renderer/icon.png (a 64x64 cat head) with no dependencies.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const N = 64;
const px = Buffer.alloc(N * N * 4);
const set = (x, y, [r, g, b, a = 255]) => {
  const i = (y * N + x) * 4;
  px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a;
};
const inTri = (x, y, [ax, ay], [bx, by], [cx, cy]) => {
  const s = (p1x, p1y, p2x, p2y, p3x, p3y) => (p1x - p3x) * (p2y - p3y) - (p2x - p3x) * (p1y - p3y);
  const d1 = s(x, y, ax, ay, bx, by), d2 = s(x, y, bx, by, cx, cy), d3 = s(x, y, cx, cy, ax, ay);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};
const inEll = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;

const ORANGE = [217, 119, 87], PINK = [244, 169, 160], CREAM = [247, 228, 207], INK = [43, 27, 20];
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  const X = x + 0.5, Y = y + 0.5;
  let c = null;
  if (inTri(X, Y, [6, 34], [8, 4], [30, 18]) || inTri(X, Y, [58, 34], [56, 4], [34, 18])) c = ORANGE;
  if (inTri(X, Y, [11, 28], [12, 11], [25, 19]) || inTri(X, Y, [53, 28], [52, 11], [39, 19])) c = PINK;
  if (inEll(X, Y, 32, 38, 28, 23)) c = ORANGE;
  if (inEll(X, Y, 32, 48, 13, 9)) c = CREAM;
  if (inEll(X, Y, 21, 36, 4.5, 5.5) || inEll(X, Y, 43, 36, 4.5, 5.5)) c = INK;
  if (inTri(X, Y, [28, 43], [36, 43], [32, 47])) c = PINK;
  if (c) set(x, y, c);
}

// PNG encoding
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4);
ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
const raw = Buffer.alloc((N * 4 + 1) * N);
for (let y = 0; y < N; y++) px.copy(raw, y * (N * 4 + 1) + 1, y * N * 4, (y + 1) * N * 4);
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", zlib.deflateSync(raw)),
  chunk("IEND", Buffer.alloc(0)),
]);
const out = path.join(__dirname, "..", "src", "renderer", "icon.png");
fs.writeFileSync(out, png);
console.log("wrote", out);
