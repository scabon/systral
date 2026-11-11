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
    // pastille en bas à droite, style badge navigateur
    const r = size * 0.38;
    const cx = size - r * 0.95;
    const cy = size - r * 0.95;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fillStyle = "#ffffff";
    g.fill();
    g.beginPath();
    g.arc(cx, cy, r * 0.88, 0, Math.PI * 2);
    g.fillStyle = req.color;
    g.fill();
    const fontSize = size >= 48 ? size * 0.32 : size * 0.4;
    g.fillStyle = "#ffffff";
    g.font = `bold ${fontSize}px system-ui, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(`${req.pct}%`, cx, cy + size * 0.01);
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
