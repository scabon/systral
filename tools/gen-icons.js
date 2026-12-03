// Génère les icônes de l'extension (16/32/48/128) sans dépendance :
// PNG RGBA encodé à la main (IHDR/IDAT/IEND), zlib fourni par Node.
// Usage : node tools/gen-icons.js

import { deflateSync, inflateSync } from "node:zlib";
import { writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "assets", "icons");
mkdirSync(OUT_DIR, { recursive: true });

const ORANGE = [255, 122, 60, 255];
const WHITE = [255, 255, 255, 255];

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(
    crc32(Buffer.concat([typeBuf, data]))
  );
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

// CRC32 (PNG) — table calculée à la volée
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Canvas RGBA simple : set(x, y, [r,g,b,a]) avec blend alpha
class Canvas {
  constructor(size) {
    this.size = size;
    this.data = new Uint8Array(size * size * 4);
  }
  set(x, y, color) {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return;
    const i = (y * this.size + x) * 4;
    const [r, g, b, a] = color;
    const ia = this.data[i + 3];
    const outA = a + (ia * (255 - a)) / 255;
    if (outA === 0) return;
    for (let c = 0; c < 3; c++) {
      this.data[i + c] = Math.round(
        (color[c] * a + this.data[i + c] * ia * (255 - a) / 255) / outA
      );
    }
    this.data[i + 3] = Math.round(outA);
  }
  // carré arrondi plein
  roundedSquare(cx, cy, half, radius, color) {
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        const dx = Math.abs(x - cx) - (half - radius);
        const dy = Math.abs(y - cy) - (half - radius);
        const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) - radius;
        const inside = Math.min(Math.max(dx, dy), 0);
        const dist = outside + inside;
        // antialias sur 1 px
        const a = dist <= 0 ? 1 : dist < 1 ? 1 - dist : 0;
        if (a > 0) {
          this.set(x, y, [color[0], color[1], color[2], Math.round(color[3] * a)]);
        }
      }
    }
  }
  // disque plein
  circle(cx, cy, r, color) {
    for (let y = Math.floor(cy - r) - 1; y <= cy + r + 1; y++) {
      for (let x = Math.floor(cx - r) - 1; x <= cx + r + 1; x++) {
        const d = Math.hypot(x - cx, y - cy);
        const a = d <= r - 0.5 ? 1 : d < r + 0.5 ? 1 - (d - (r - 0.5)) : 0;
        if (a > 0) {
          this.set(x, y, [color[0], color[1], color[2], Math.round(color[3] * a)]);
        }
      }
    }
  }
  // triangle plein (3 sommets)
  triangle(v1, v2, v3, color) {
    const minY = Math.floor(Math.min(v1[1], v2[1], v3[1])) - 1;
    const maxY = Math.ceil(Math.max(v1[1], v2[1], v3[1])) + 1;
    const minX = Math.floor(Math.min(v1[0], v2[0], v3[0])) - 1;
    const maxX = Math.ceil(Math.max(v1[0], v2[0], v3[0])) + 1;
    const sign = (a, b, c) =>
      (a[0] - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (a[1] - c[1]);
    const d1 = sign(v1, v2, v3);
    const d2 = sign(v2, v3, v1);
    const d3 = sign(v3, v1, v2);
    const isNeg = (v) => v < -0.5;
    const isPos = (v) => v > 0.5;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const p = [x, y];
        const dd1 = sign(p, v1, v2);
        const dd2 = sign(p, v2, v3);
        const dd3 = sign(p, v3, v1);
        const hasNeg = isNeg(dd1) || isNeg(dd2) || isNeg(dd3);
        const hasPos = isPos(dd1) || isPos(dd2) || isPos(dd3);
        if (!(hasNeg && hasPos)) this.set(x, y, color);
      }
    }
  }
  // anneau plein (épaisseur w)
  ring(cx, cy, r, w, color) {
    for (let y = Math.floor(cy - r - w); y <= cy + r + w; y++) {
      for (let x = Math.floor(cx - r - w); x <= cx + r + w; x++) {
        const d = Math.hypot(x - cx, y - cy);
        const a = d >= r - w / 2 && d <= r + w / 2 ? 1 : 0;
        if (a > 0) this.set(x, y, color);
      }
    }
  }
  // segment plein (épaisseur w, caps carrés)
  line(x1, y1, x2, y2, w, color) {
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    const nx = (-dy / len) * (w / 2), ny = (dx / len) * (w / 2);
    for (let t = 0; t <= len; t += 0.5) {
      const cx = x1 + (dx * t) / len, cy = y1 + (dy * t) / len;
      for (let oy = -w / 2; oy <= w / 2; oy += 0.5) {
        for (let ox = -w / 2; ox <= w / 2; ox += 0.5) {
          if (ox * ox + oy * oy <= (w / 2) * (w / 2)) {
            this.set(Math.round(cx + nx + ox), Math.round(cy + ny + oy), color);
          }
        }
      }
    }
  }
  toPng() {
    const { size, data } = this;
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8; // profondeur
    ihdr[9] = 6; // couleur RGBA
    //filtre 0 par ligne
    const raw = Buffer.alloc(size * (size * 4 + 1));
    for (let y = 0; y < size; y++) {
      raw[y * (size * 4 + 1)] = 0;
      Buffer.from(data.buffer, y * size * 4, size * 4).copy(
        raw,
        y * (size * 4 + 1) + 1
      );
    }
    const idat = deflateSync(raw, { level: 9 });
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk("IHDR", ihdr),
      pngChunk("IDAT", idat),
      pngChunk("IEND", Buffer.alloc(0)),
    ]);
  }
}

// --- Décodeur PNG minimal (8-bit, non-interlacé, color types 0/2/3/4/6) ---
// Sert à rasteriser assets/icon-source.png en 16/32/48/128 sans dépendance.
function decodePng(buf) {
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  let palette = null;
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "PLTE") {
      palette = data;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") break;
    pos += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0)
    throw new Error(`PNG non supporté (bitDepth=${bitDepth}, interlace=${interlace})`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`colorType ${colorType} non supporté`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`filtre PNG ${filter} inconnu`);
      cur[x] = v & 0xff;
    }
    prev = cur;
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const s = i * channels;
    if (colorType === 2 || colorType === 6) {
      rgba[i * 4] = out[s];
      rgba[i * 4 + 1] = out[s + 1];
      rgba[i * 4 + 2] = out[s + 2];
      rgba[i * 4 + 3] = colorType === 6 ? out[s + 3] : 255;
    } else if (colorType === 0 || colorType === 4) {
      rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = out[s];
      rgba[i * 4 + 3] = colorType === 4 ? out[s + 1] : 255;
    } else {
      const p = out[s] * 3;
      rgba[i * 4] = palette[p];
      rgba[i * 4 + 1] = palette[p + 1];
      rgba[i * 4 + 2] = palette[p + 2];
      rgba[i * 4 + 3] = 255;
    }
  }
  return { width, height, rgba };
}

// Downscale nearest-neighbor (préserve le rendu pixel art de la source).
function rasterize(src, size) {
  const c = new Canvas(size);
  for (let y = 0; y < size; y++) {
    const sy = Math.min(src.height - 1, Math.floor(((y + 0.5) * src.height) / size));
    for (let x = 0; x < size; x++) {
      const sx = Math.min(src.width - 1, Math.floor(((x + 0.5) * src.width) / size));
      const si = (sy * src.width + sx) * 4;
      const di = (y * size + x) * 4;
      c.data[di] = src.rgba[si];
      c.data[di + 1] = src.rgba[si + 1];
      c.data[di + 2] = src.rgba[si + 2];
      c.data[di + 3] = src.rgba[si + 3];
    }
  }
  return c.toPng();
}

// Design : carré orange arrondi + bulle blanche (cercle + queue triangulaire)
// + trois points orange = bulle de chat minimaliste.
function draw(size) {
  const c = new Canvas(size);
  const center = (size - 1) / 2;
  const half = size * 0.46;
  c.roundedSquare(center, center, half, size * 0.18, ORANGE);

  // bulle blanche
  const r = size * 0.26;
  const bubbleY = center - size * 0.03;
  c.circle(center, bubbleY, r, WHITE);
  // queue vers le bas-gauche
  c.triangle(
    [center - r * 0.9, bubbleY + r * 0.55],
    [center - r * 1.15, bubbleY + r * 1.45],
    [center - r * 0.25, bubbleY + r * 0.85],
    WHITE
  );

  // trois points orange
  if (size >= 32) {
    const dotR = size * 0.05;
    const gap = size * 0.13;
    c.circle(center - gap, bubbleY, dotR, ORANGE);
    c.circle(center, bubbleY, dotR, ORANGE);
    c.circle(center + gap, bubbleY, dotR, ORANGE);
  } else {
    // à 16px, un seul point lisible
    c.circle(center, bubbleY, size * 0.05, ORANGE);
  }
  return c.toPng();
}

// Si assets/icon-source.png existe, les icônes sont rasterisées depuis cette
// source (nearest-neighbor) ; sinon fallback sur le dessin procédural.
const SOURCE = join(OUT_DIR, "..", "icon-source.png");
const srcPng = existsSync(SOURCE) ? decodePng(readFileSync(SOURCE)) : null;
if (srcPng) console.log(`source: ${SOURCE} (${srcPng.width}x${srcPng.height})`);

for (const size of [16, 32, 48, 64, 128, 256]) {
  const out = join(OUT_DIR, `icon-${size}.png`);
  writeFileSync(out, srcPng ? rasterize(srcPng, size) : draw(size));
  console.log(`wrote ${out}`);
}

// Entrée ICO au format DIB (BITMAPINFOHEADER + XOR 32bpp bottom-up + AND).
// Les entrées PNG-compressées d'un .ico ne sont PAS toujours décodées pour
// les petites tailles par le shell Windows : ICON_SMALL de la fenêtre restait
// NULL et la taskbar affichait un carré blanc (constaté 2026-11-26, probe
// GetClassLong GCL_HICONSMALL=0). DIB pour 16/32/48/64, PNG pour le 256.
function icoDibEntry(rgba, s) {
  const xorRow = s * 4;
  const andRow = Math.ceil(s / 32) * 4;
  const xorSize = xorRow * s;
  const andSize = andRow * s;
  const img = Buffer.alloc(40 + xorSize + andSize);
  img.writeUInt32LE(40, 0); // biSize
  img.writeInt32LE(s, 4); // biWidth
  img.writeInt32LE(s * 2, 8); // biHeight (XOR + AND)
  img.writeUInt16LE(1, 12); // biPlanes
  img.writeUInt16LE(32, 14); // biBitCount
  img.writeUInt32LE(0, 16); // BI_RGB
  img.writeUInt32LE(xorSize + andSize, 20); // biSizeImage
  for (let y = 0; y < s; y++) {
    const srcRow = (s - 1 - y) * s * 4; // bottom-up
    const dst = 40 + y * xorRow;
    for (let x = 0; x < s; x++) {
      img[dst + x * 4] = rgba[srcRow + x * 4 + 2]; // B
      img[dst + x * 4 + 1] = rgba[srcRow + x * 4 + 1]; // G
      img[dst + x * 4 + 2] = rgba[srcRow + x * 4]; // R
      img[dst + x * 4 + 3] = rgba[srcRow + x * 4 + 3]; // A
    }
  }
  // masque AND à zéro (l'alpha 32bpp gère la transparence)
  return img;
}

// icon.ico MULTI-TAILLES (16/32/48/64 en DIB + 256 en PNG). Indispensable pour
// la barre des tâches Windows : un .ico à seule entrée 256 px fait afficher un
// carré blanc dans la taskbar (testé 2026-11-26). Sert aussi à electron-builder
// (win.icon préfère un .ico).
{
  const entries = [16, 32, 48, 64].map((s) => ({
    s,
    data: icoDibEntry(decodePng(readFileSync(join(OUT_DIR, `icon-${s}.png`))).rgba, s),
  }));
  entries.push({ s: 256, data: readFileSync(join(OUT_DIR, "icon-256.png")) });
  const headerSize = 6 + 16 * entries.length;
  const ico = Buffer.alloc(headerSize + entries.reduce((n, e) => n + e.data.length, 0));
  ico.writeUInt16LE(0, 0); // reserved
  ico.writeUInt16LE(1, 2); // type = icon
  ico.writeUInt16LE(entries.length, 4); // count
  let offset = headerSize;
  entries.forEach((e, i) => {
    const d = 6 + i * 16;
    ico[d] = e.s === 256 ? 0 : e.s; // width (256 -> 0)
    ico[d + 1] = e.s === 256 ? 0 : e.s; // height
    ico[d + 2] = 0; // colors
    ico[d + 3] = 0; // reserved
    ico.writeUInt16LE(1, d + 4); // planes
    ico.writeUInt16LE(32, d + 6); // bitcount
    ico.writeUInt32LE(e.data.length, d + 8); // bytesInRes
    ico.writeUInt32LE(offset, d + 12); // imageOffset
    e.data.copy(ico, offset);
    offset += e.data.length;
  });
  const out = join(OUT_DIR, "icon.ico");
  writeFileSync(out, ico);
  console.log(`wrote ${out} (${entries.map((e) => e.s).join("/")} px, DIB<256 + PNG256)`);
}

// --- Icônes d'actions pour la jump list Windows (assets/icons/actions/) ---
// 32 px, fond transparent, pastille orange + glyphe blanc (cohérent avec
// l'icône principale rendue transparente). Un .ico (entrée PNG 32bpp) par
// action : la jump list exige iconPath + iconIndex (Electron 45).
const ACTIONS_DIR = join(OUT_DIR, "actions");
mkdirSync(ACTIONS_DIR, { recursive: true });

function writeIco(pngBuf, outPath) {
  const ico = Buffer.alloc(22 + pngBuf.length);
  ico.writeUInt16LE(0, 0);
  ico.writeUInt16LE(1, 2);
  ico.writeUInt16LE(1, 4);
  ico[6] = pngBuf.readUInt32BE(16) === 256 ? 0 : pngBuf.readUInt32BE(16);
  ico[7] = pngBuf.readUInt32BE(20) === 256 ? 0 : pngBuf.readUInt32BE(20);
  ico[8] = 0;
  ico[9] = 0;
  ico.writeUInt16LE(1, 10);
  ico.writeUInt16LE(32, 12);
  ico.writeUInt32LE(pngBuf.length, 14);
  ico.writeUInt32LE(22, 18);
  pngBuf.copy(ico, 22);
  writeFileSync(outPath, ico);
}

function actionCanvas(drawFn) {
  const size = 32;
  const c = new Canvas(size);
  const center = (size - 1) / 2;
  c.circle(center, center, size * 0.46, ORANGE);
  drawFn(c, size, center);
  return c.toPng();
}

const ACTION_GLYPHS = {
  "open-chat": (c, s, m) => {
    // bulle de chat blanche + queue
    c.circle(m, m - s * 0.06, s * 0.24, WHITE);
    c.triangle(
      [m - s * 0.22, m + s * 0.10],
      [m - s * 0.30, m + s * 0.26],
      [m - s * 0.06, m + s * 0.14],
      WHITE
    );
  },
  refresh: (c, s, m) => {
    // anneau + tête de flèche
    c.ring(m, m, s * 0.22, s * 0.09, WHITE);
    c.triangle(
      [m + s * 0.10, m - s * 0.26],
      [m + s * 0.30, m - s * 0.26],
      [m + s * 0.22, m - s * 0.08],
      WHITE
    );
  },
  panel: (c, s, m) => {
    // fenêtre : contour + barre de titre
    c.roundedSquare(m, m, s * 0.30, s * 0.06, WHITE);
    c.roundedSquare(m, m, s * 0.24, s * 0.05, ORANGE);
    c.line(m - s * 0.24, m - s * 0.06, m + s * 0.24, m - s * 0.06, s * 0.07, WHITE);
  },
  settings: (c, s, m) => {
    // engrenage : anneau + rayons + trou central
    c.ring(m, m, s * 0.20, s * 0.08, WHITE);
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      c.line(
        m + Math.cos(a) * s * 0.20, m + Math.sin(a) * s * 0.20,
        m + Math.cos(a) * s * 0.30, m + Math.sin(a) * s * 0.30,
        s * 0.07, WHITE
      );
    }
    c.circle(m, m, s * 0.09, ORANGE);
  },
  help: (c, s, m) => {
    // bouée : anneau + 4 rayons diagonaux
    c.ring(m, m, s * 0.22, s * 0.08, WHITE);
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 4 + Math.PI / 4;
      c.line(
        m + Math.cos(a) * s * 0.10, m + Math.sin(a) * s * 0.10,
        m + Math.cos(a) * s * 0.22, m + Math.sin(a) * s * 0.22,
        s * 0.08, WHITE
      );
    }
  },
  changelog: (c, s, m) => {
    // liste à puces : 3 lignes + 3 points
    for (let k = 0; k < 3; k++) {
      const y = m - s * 0.18 + k * s * 0.18;
      c.circle(m - s * 0.16, y, s * 0.045, WHITE);
      c.line(m - s * 0.06, y, m + s * 0.22, y, s * 0.06, WHITE);
    }
  },
  about: (c, s, m) => {
    // "i" : point + tige
    c.circle(m, m - s * 0.18, s * 0.06, WHITE);
    c.line(m, m - s * 0.06, m, m + s * 0.24, s * 0.09, WHITE);
  },
  exit: (c, s, m) => {
    // croix "X"
    c.line(m - s * 0.18, m - s * 0.18, m + s * 0.18, m + s * 0.18, s * 0.08, WHITE);
    c.line(m + s * 0.18, m - s * 0.18, m - s * 0.18, m + s * 0.18, s * 0.08, WHITE);
  },
};

for (const [name, drawFn] of Object.entries(ACTION_GLYPHS)) {
  const png = actionCanvas(drawFn);
  writeFileSync(join(ACTIONS_DIR, `${name}.png`), png);
  writeIco(png, join(ACTIONS_DIR, `${name}.ico`));
  console.log(`wrote ${join(ACTIONS_DIR, name + ".{png,ico}")}`);
}
