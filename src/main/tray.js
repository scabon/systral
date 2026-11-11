// Systral - icône du systray : menu contextuel, tooltip, badge % rendu
// dynamiquement (fenêtre cachée canvas -> nativeImage) et badge dock macOS.

const path = require("node:path");
const { app, Tray, Menu, nativeImage, screen } = require("electron");

const ICON_PATH = path.join(__dirname, "..", "..", "assets", "icons", "icon-128.png");
const BADGE_SIZES = [16, 24, 32, 48, 64, 128];

function createTray(ctx) {
  const baseIcon = nativeImage.createFromPath(
    path.join(__dirname, "..", "..", "assets", "icons", "icon-32.png")
  );
  const tray = new Tray(baseIcon);
  tray.setToolTip("Systral");

  let lastImages = {}; // { "32": nativeImage, "32:t": nativeImage, ... }
  let lastState = null;

  function pickImage() {
    if (process.platform === "darwin") {
      const tpl = lastImages["64:t"] ?? lastImages["32:t"];
      if (tpl) return tpl;
    }
    // Windows/Linux : le tray s'affiche à ~16 px × scaleFactor — prendre le
    // rendu le plus proche, sinon un 64 px réduit à 16 rend le % illisible.
    const scale = screen?.getPrimaryDisplay?.()?.scaleFactor ?? 1;
    const target = Math.round(16 * scale);
    const sizes = Object.keys(lastImages)
      .filter((k) => !k.endsWith(":t"))
      .map(Number)
      .sort((a, b) => a - b);
    if (!sizes.length) return baseIcon;
    const best = sizes.reduce((p, c) =>
      Math.abs(c - target) < Math.abs(p - target) ? c : p
    );
    return lastImages[String(best)] ?? baseIcon;
  }

  function applyImage() {
    tray.setImage(pickImage());
  }

  function menuTemplate(state, t) {
    const head =
      state && state.pct != null
        ? t("tray_line", { pct: state.pct, label: t(state.labelKey ?? "badge_local") })
        : t("appName");
    return [
      { label: head, enabled: false },
      { type: "separator" },
      { label: t("menu_openChat"), click: () => ctx.actions.openChat() },
      { label: t("menu_panel"), click: () => ctx.actions.openPanel() },
      { label: t("menu_refresh"), click: () => ctx.actions.refresh() },
      { type: "separator" },
      { label: t("menu_settings"), click: () => ctx.actions.openPanel("settings") },
      { label: t("menu_help"), click: () => ctx.actions.openPanel("help") },
      { label: t("menu_changelog"), click: () => ctx.actions.openPanel("changelog") },
      { label: t("menu_about"), click: () => ctx.actions.openPanel("about") },
      { type: "separator" },
      { label: t("menu_quit"), click: () => ctx.actions.quit() },
    ];
  }

  function rebuildMenu(state, t) {
    tray.setContextMenu(Menu.buildFromTemplate(menuTemplate(state, t)));
  }

  // state : sortie de computeBadgeState ; t : traducteur résolu.
  function update(state, t) {
    lastState = state;
    const amount =
      state.mode === "account" && state.total != null
        ? ` (${state.spent} ${state.currency} / ${state.total} ${state.currency})`
        : "";
    tray.setToolTip(
      state.pct != null
        ? `Systral — ${t(state.labelKey ?? "badge_local")} : ${state.pct}%${amount}`
        : "Systral"
    );
    if (process.platform === "darwin" && app.dock) {
      app.dock.setBadge(state.pct != null ? `${state.pct}%` : "");
    }
    rebuildMenu(state, t);
    ctx.windows.requestBadgeRender({
      sizes: BADGE_SIZES,
      iconUrl: `file://${ICON_PATH.replace(/\\/g, "/")}`,
      hasBadge: state.pct != null,
      pct: state.pct,
      color: state.color ?? "#1a7f37",
    });
  }

  function requestRender(state, t) {
    update(state, t);
  }

  // images reçues de la fenêtre cachée : [{ size, template, dataUrl }]
  function onBadgeImages(images) {
    for (const img of images) {
      const native = nativeImage.createFromDataURL(img.dataUrl);
      if (img.template) native.setTemplateImage(true);
      lastImages[`${img.size}${img.template ? ":t" : ""}`] = native;
    }
    applyImage();
  }

  tray.on("click", () => ctx.actions.togglePanel());

  return { tray, update, requestRender, onBadgeImages };
}

module.exports = { createTray, BADGE_SIZES };
