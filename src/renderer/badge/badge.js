// Systral - rendu de l'icône du tray avec badge % (fenêtre cachée).
// Reçoit { sizes, iconUrl, hasBadge, pct, color } du main, dessine chaque
// taille sur un canvas (variante couleur + variante template macOS) et
// renvoie les dataURL au main qui les convertit en nativeImage.

const img = new Image();
let imgReady = false;

function draw(size, req, template) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  g.clearRect(0, 0, size, size);
  g.drawImage(img, 0, 0, size, size);
  if (template) {
    // macOS : masque monochrome (le texte du badge passe par le dock badge)
    g.globalCompositeOperation = "source-in";
    g.fillStyle = "#000";
    g.fillRect(0, 0, size, size);
    g.globalCompositeOperation = "source-over";
  } else if (req.hasBadge) {
    // Jamais de "%" dans l'icône : à 16-24 px chaque pixel compte, le signe
    // % fait perdre ~30 % de taille au nombre. Le % reste dans le tooltip,
    // le menu, le dock (macOS) et le panneau.
    const label = `${req.pct}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    if (size <= 24) {
      // Petites tailles (tray Windows à 100-150 % DPI) : l'icône entière
      // devient un disque de la couleur sémantique, nombre blanc centré
      // le plus gros possible — bien plus lisible qu'une pastille en coin.
      const r = size * 0.5;
      const cx = size / 2;
      const cy = size / 2;
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.fillStyle = req.color;
      g.fill();
      let fontSize = size * (label.length >= 3 ? 0.4 : 0.52);
      g.font = `bold ${fontSize}px system-ui, sans-serif`;
      const maxW = size * 0.92;
      const w = g.measureText(label).width;
      if (w > maxW) {
        fontSize *= maxW / w;
        g.font = `bold ${fontSize}px system-ui, sans-serif`;
      }
      g.lineWidth = Math.max(1, size * 0.05);
      g.strokeStyle = "rgba(0,0,0,0.35)";
      g.strokeText(label, cx, cy + size * 0.02);
      g.fillStyle = "#ffffff";
      g.fillText(label, cx, cy + size * 0.02);
    } else {
      // Grandes tailles : icône conservée + grosse pastille en bas à droite.
      const r = size * 0.42;
      const cx = size - r * 0.92;
      const cy = size - r * 0.92;
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.fillStyle = "#ffffff";
      g.fill();
      g.beginPath();
      g.arc(cx, cy, r * 0.86, 0, Math.PI * 2);
      g.fillStyle = req.color;
      g.fill();
      let fontSize = size * (label.length >= 3 ? 0.26 : 0.34);
      g.font = `bold ${fontSize}px system-ui, sans-serif`;
      const maxW = r * 1.7;
      const w = g.measureText(label).width;
      if (w > maxW) {
        fontSize *= maxW / w;
        g.font = `bold ${fontSize}px system-ui, sans-serif`;
      }
      const ty = cy + size * 0.01;
      g.lineWidth = Math.max(1, size * 0.035);
      g.strokeStyle = "rgba(0,0,0,0.25)";
      g.strokeText(label, cx, ty);
      g.fillStyle = "#ffffff";
      g.fillText(label, cx, ty);
    }
  }
  return c.toDataURL("image/png");
}

async function render(req) {
  if (!imgReady) {
    img.onload = () => (imgReady = true);
    img.src = req.iconUrl;
    await img.decode().catch(() => {});
    imgReady = true;
  }
  const images = [];
  for (const size of req.sizes) {
    images.push({ size, template: false, dataUrl: draw(size, req, false) });
    images.push({ size, template: true, dataUrl: draw(size, req, true) });
  }
  window.systral.sendBadgeImages(images);
}

window.systral.onBadgeRender((req) => {
  render(req).catch((err) => console.error("badge render:", err));
});
window.systral.badgeReady();
