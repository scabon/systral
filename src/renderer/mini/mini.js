// Systral - mini-fenêtre « barre des tâches » : affiche le % de conso en grand.
// Reçoit l'état du badge par getState() puis par l'événement badge:changed.

const pctEl = document.getElementById("pct");
const labelEl = document.getElementById("label");

function render(state, t) {
  if (!state || state.pct == null) {
    pctEl.textContent = "--";
    pctEl.style.color = "";
    labelEl.textContent = "";
    return;
  }
  pctEl.textContent = `${state.pct}`;
  pctEl.style.color = state.color ?? "";
  labelEl.textContent = t ? t(state.labelKey ?? "badge_local") : (state.label ?? "");
}

async function main() {
  try {
    const state = await window.systral.getState();
    const t = SystralI18n.makeT(state.lang ?? "fr");
    render(state.badge, t);
    window.systral.onBadgeChanged((badge) => render(badge, t));
  } catch (err) {
    console.error("mini:", err);
  }
}

main();
