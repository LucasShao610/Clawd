// Minimal RGBA PNG encoder and pixel canvas, with no dependencies. Used by the asset scripts.
//
// A PNG file is an 8-byte signature followed by "chunks". Each chunk is: length, 4-letter type, data,
// and a CRC checksum of type + data. We only need three: IHDR (size and colour format), IDAT (the
// compressed pixels) and IEND (end of file).
const zlib = require("zlib");

// CRC-32 checksum, the standard table-driven version that PNG requires for every chunk.
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
// Wraps data as one PNG chunk.
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}

// A width x height RGBA canvas. set(x, y, [r, g, b, a?]) ignores out-of-range pixels.
// Pixels are stored row by row, 4 bytes each (red, green, blue, alpha); new pixels are transparent.
function canvas(width, height) {
  const px = Buffer.alloc(width * height * 4);
  return {
    width,
    height,
    px,
    set(x, y, [r, g, b, a = 255]) {
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const i = (y * width + x) * 4;
      px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a;
    },
    get(x, y) {
      const i = (y * width + x) * 4;
      return [px[i], px[i + 1], px[i + 2], px[i + 3]];
    },
  };
}

// Nearest-neighbour upscale, for crisp pixel art.
function scale(src, factor) {
  const out = canvas(src.width * factor, src.height * factor);
  for (let y = 0; y < out.height; y++)
    for (let x = 0; x < out.width; x++) out.set(x, y, src.get(Math.floor(x / factor), Math.floor(y / factor)));
  return out;
}

// Turns a canvas into PNG file bytes.
function encode(c) {
  const ihdr = Buffer.alloc(13); // width, height, bit depth, colour type, then three zero bytes
  ihdr.writeUInt32BE(c.width, 0);
  ihdr.writeUInt32BE(c.height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  // PNG puts a "filter type" byte before each row of pixels. 0 means "no filter", so each row is
  // just a zero byte followed by the row's raw pixels. The whole thing is then zlib-compressed.
  const stride = c.width * 4;
  const raw = Buffer.alloc((stride + 1) * c.height);
  for (let y = 0; y < c.height; y++) c.px.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), // the PNG signature ("\x89PNG\r\n...")
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Shape tests used to "paint" by checking every pixel.
// inTri: is (x, y) inside triangle a-b-c? It checks which side of each edge the point is on (the sign of
// a cross product); the point is inside when it's on the same side of all three edges.
const inTri = (x, y, [ax, ay], [bx, by], [cx, cy]) => {
  const s = (p1x, p1y, p2x, p2y, p3x, p3y) => (p1x - p3x) * (p2y - p3y) - (p2x - p3x) * (p1y - p3y);
  const d1 = s(x, y, ax, ay, bx, by), d2 = s(x, y, bx, by, cx, cy), d3 = s(x, y, cx, cy, ax, ay);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};
// inEll: is (x, y) inside the ellipse centred at (cx, cy) with radii rx and ry?
const inEll = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;

module.exports = { canvas, scale, encode, inTri, inEll };
