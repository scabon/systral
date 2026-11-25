"""Generate Microsoft Store screenshots of the Systral window (1920x1080 PNG).

Drives the packaged exe (dist/win-unpacked/Systral.exe — run `npm run dist:win`
first) with a demo userData: a seeded systral-store.json (Vibe budget at 46 %,
plan Pro, fresh records) + fake OAuth tokens (tools/seed-oauth.cjs, expired so
no network call happens) so the window shows the "connected" state. Each shot
is one run of the exe with
`--screenshot=<dir>` (webContents.capturePage in main.js — reliable whatever
the screen z-order/DPI) optionally combined with `--systral-action=<view>`
(relayed by the single-instance lock). The raw capture is centred on a
1920x1080 solid backdrop with a soft drop shadow and rounded corners.

Usage:
    python tools/screenshot.py

Output:
    store/screenshots/*.png (git-tracked store assets; captions in
    store/captions.md)
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone

from PIL import Image, ImageDraw, ImageFilter

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXE = os.path.join(REPO, "dist", "win-unpacked", "Systral.exe")
ELECTRON = os.path.join(REPO, "node_modules", "electron", "dist", "electron.exe")
SEED_OAUTH = os.path.join(REPO, "tools", "seed-oauth.cjs")
OUT_DIR = os.path.join(REPO, "store", "screenshots")

W, H = 1920, 1080  # Microsoft Store screenshot size
LIGHT_BG = "#eef0f4"
DARK_BG = "#101216"

# (theme, lang, view or None for the main panel, filename)
SHOTS = [
    ("light", "fr", None, "panel-light-fr.png"),
    ("dark", "en", None, "panel-dark-en.png"),
    ("light", "en", None, "panel-light-en.png"),
    ("light", "en", "settings", "settings-light-en.png"),
    ("light", "en", "help", "help-light-en.png"),
    ("light", "en", "changelog", "changelog-light-en.png"),
    ("light", "en", "about", "about-light-en.png"),
]


def reset_at_next_month():
    """Premier du mois prochain, 00:00:00Z (format reset_at Mistral)."""
    today = datetime.now(timezone.utc).date()
    first_next = (today.replace(day=1) + timedelta(days=32)).replace(day=1)
    return "%04d-%02d-%02dT00:00:00Z" % (first_next.year, first_next.month, first_next.day)


def seed_store(userdata, lang, theme):
    now = int(time.time() * 1000)
    reset_at = reset_at_next_month()
    store = {
        "settings": {
            "lang": lang,
            "theme": theme,
            "warnPct": 70,
            "dangerPct": 90,
            "alertPct": 90,
            "alertsEnabled": True,
            "notifyOnReset": True,
            "autostart": False,
            "taskbarBadge": True,
        },
        "accountBudget": {
            "fetchedAt": now,
            "source": "api-budget",
            "vibe": {
                "usage_percentage": 46,
                "initial_budget": 255,
                "currency": "EUR",
                "reset_at": reset_at,
            },
            "api": {
                "usage_percentage": 2.1,
                "initial_budget": 25.5,
                "currency": "EUR",
                "reset_at": reset_at,
            },
        },
        "consoleCredits": {
            "fetchedAt": now,
            "source": "api-credits",
            "wallet_amount": 0,
            "credit_notes_amount": 0,
            "ongoing_usage_balance": 0,
            "spent": 0,
            "total": 0,
            "currency": "EUR",
            "usage_percentage": None,
        },
        "subscriptionPlan": {
            "fetchedAt": now,
            "source": "api-subscription:demo",
            "plan": "pro",
            "planRaw": "pro",
        },
        "alertState": {"alertedPct": None},
        "resetNotif": {"period": reset_at, "at": now},
    }
    with open(os.path.join(userdata, "systral-store.json"), "w", encoding="utf-8") as f:
        json.dump(store, f, ensure_ascii=False, indent=2)


def kill_app():
    subprocess.run(["taskkill", "/F", "/IM", "Systral.exe"], capture_output=True)
    time.sleep(2.0)  # laisse le single-instance lock se libérer


def run_shot(userdata, tmpout, view):
    """Lance l'exe en mode --screenshot et renvoie l'image capturée."""
    kill_app()
    name = (view or "panel") + ".png"
    path = os.path.join(tmpout, name)
    if os.path.exists(path):
        os.remove(path)  # ne jamais relire la capture d'un run précédent
    args = [
        EXE,
        "--user-data-dir=" + userdata,
        "--no-sandbox",
        "--disable-gpu",  # capturePage plante par intermittence sinon (UnknownVizError)
        "--screenshot=" + tmpout,
    ]
    if view:
        args.append("--systral-action=" + view)
    out = ""
    r = None
    for attempt in range(3):  # retry : le viz process peut crasher au 1er essai
        r = subprocess.run(args, cwd=REPO, capture_output=True, timeout=90)
        out = r.stdout.decode(errors="replace") + r.stderr.decode(errors="replace")
        if os.path.exists(path) and "screenshot ->" in out:
            return Image.open(path).convert("RGBA")
        if os.path.exists(path):
            os.remove(path)
        print("retry %d après échec (rc=%s)" % (attempt + 1, r.returncode))
        time.sleep(1.0)
    sys.exit("capture échouée: %s (rc=%s, out=%s)" % (path, r.returncode if r else "?", out[-400:]))


def paste_on_canvas(im, path, bg):
    """Centre la capture sur un canvas 1920x1080, coins arrondis + ombre."""
    # marge verticale : la fenêtre ne colle pas les bords haut/bas du canvas
    scale = min(W / im.width, (H * 0.9) / im.height)
    new_size = (max(1, round(im.width * scale)), max(1, round(im.height * scale)))
    im = im.resize(new_size, Image.LANCZOS)
    canvas = Image.new("RGBA", (W, H), bg)
    x, y = (W - new_size[0]) // 2, (H - new_size[1]) // 2
    # ombre portée
    shadow = Image.new("RGBA", (new_size[0] + 60, new_size[1] + 60), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        [30, 30, 30 + new_size[0], 30 + new_size[1]], radius=14, fill=(0, 0, 0, 110)
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(14))
    canvas.alpha_composite(shadow, (x - 30, y - 30 + 6))
    # coins arrondis (la fenêtre Win11 a des coins arrondis)
    mask = Image.new("L", new_size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, new_size[0] - 1, new_size[1] - 1], radius=12, fill=255)
    im.putalpha(mask)
    canvas.alpha_composite(im, (x, y))
    canvas.convert("RGB").save(path)
    print("wrote", os.path.relpath(path, REPO), canvas.size, "from", im.size)


def main():
    if not os.path.exists(EXE):
        sys.exit("exe packagé introuvable : lance d'abord `npm run dist:win` -> " + EXE)
    if not os.path.exists(ELECTRON):
        sys.exit("electron introuvable : lance d'abord `npm install` -> " + ELECTRON)
    os.makedirs(OUT_DIR, exist_ok=True)

    userdata = tempfile.mkdtemp(prefix="systral-shots-")
    tmpout = tempfile.mkdtemp(prefix="systral-raw-")
    try:
        # faux tokens OAuth (état « connecté », expirés -> aucun appel réseau)
        # une fois pour tout le userData
        subprocess.run(
            [ELECTRON, SEED_OAUTH, "--user-data-dir=" + userdata, "--no-sandbox"],
            cwd=REPO, capture_output=True, timeout=60,
        )
        for theme, lang, view, fname in SHOTS:
            print("== theme=%s lang=%s view=%s ==" % (theme, lang, view or "panel"))
            seed_store(userdata, lang, theme)
            im = run_shot(userdata, tmpout, view)
            paste_on_canvas(im, os.path.join(OUT_DIR, fname), DARK_BG if theme == "dark" else LIGHT_BG)
    finally:
        kill_app()
        shutil.rmtree(userdata, ignore_errors=True)
        shutil.rmtree(tmpout, ignore_errors=True)


if __name__ == "__main__":
    main()
