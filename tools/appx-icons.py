r"""APPX/MSIX visual assets for the Microsoft Store package, from assets/icon-source.png.

Why: electron-builder's appx target embeds its DEFAULT assets (SampleAppx.*.png =
the Electron logo) into assets\*.png of the AppxManifest unless the build
resources contain an `appx/` directory with user assets (AppxTarget.js:
getResource(undefined, "appx")). The taskbar icon / Start tile of a packaged
(full-trust) app comes from these manifest logos, NOT from the exe icon —
without this dir the taskbar shows the Electron icon (regression seen
2026-12-02 on the v1.3.0 appx).

Usage:
    python tools/appx-icons.py

Output (build/appx/):
    StoreLogo.png (50x50), Square44x44Logo.png, Square150x150Logo.png,
    Wide310x150Logo.png, plus Square44x44Logo.targetsize-*.png and
    Square44x44Logo.targetsize-*_altform-unplated.png.

Why the targetsize/unplated variants: electron-builder maps every file of
build/appx/ to assets\<name> in the package and runs makepri (resources.pri)
when a ".targetsize-"/".scale-" file is present. Windows 11 resolves the
taskbar/Start "app list" icon from these qualifier files — and ONLY the
"_altform-unplated" ones are rendered WITHOUT the backplate in the manifest
BackgroundColor. Without them the taskbar icon sits on a plate of the accent
color (BackgroundColor="transparent" -> accent blue) and looks smaller than
other apps (learn.microsoft.com/windows/apps/design/style/iconography/
app-icon-construction, "If you do not include the targetsize-*-altform-
unplated assets ... undesirable backplate behind the icon on Taskbar and
Start"). Seen live 2026-12-04 on the v1.3.1 test appx: black square with
BackgroundColor="#14141c", blue square with "transparent".
"""

import os

from PIL import Image

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(REPO, "assets", "icon-source.png")
OUT_DIR = os.path.join(REPO, "build", "appx")

SCALES = [100]  # pas de variantes .scale-XXX (elles ne serviraient que les tuiles
# Start, déjà couvertes par l'upscale des PNG de base).
# Les variantes .targetsize-* ci-dessous déclenchent makepri (resources.pri) via
# electron-builder — c'est VOLONTAIRE : c'est resources.pri qui indexe les
# qualifiers (targetsize/altform-unplated) pour le shell.
# Piège 2026-12-04 : le makepri.exe livré par winCodeSign 2.6.0 (SDK de juin 2019)
# plante en 0xC0000005 sur Windows 11 26300, même avec 4 assets de base (ce n'est
# PAS Defender). Fix : remplacer %LOCALAPPDATA%\electron-builder\Cache\winCodeSign-2.6.0\
# winCodeSign-2.6.0-*\windows-10\x64\makepri.exe par celui du SDK 10.0.28000.0
# (C:\Program Files (x86)\Windows Kits\10\bin\10.0.28000.0\x64\makepri.exe).

# Tailles "app list" de la doc Microsoft (taskbar/Start/search à tous les facteurs
# d'échelle 100-400 %) : 16,20,24,30,32,36,40,48,60,64,72,80,96,256.
TARGETSIZES = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256]


def load_cropped():
    # Recadre la source sur son contenu opaque (bbox alpha) : la source a ~8 %
    # de marge transparente -> sans crop, l'icône paraît plus petite que celle
    # de l'exe/.ico (vu 2026-12-02 sur le tile Start du .appx).
    src = Image.open(SRC).convert("RGBA")
    mask = src.getchannel("A").point(lambda p: 255 if p > 10 else 0)
    bbox = mask.getbbox() or (0, 0, *src.size)
    pad = max(2, int(min(bbox[2] - bbox[0], bbox[3] - bbox[1]) * 0.02))
    l, t, r, b = bbox
    l, t = max(0, l - pad), max(0, t - pad)
    r, b = min(src.size[0], r + pad), min(src.size[1], b + pad)
    return src.crop((l, t, r, b))


def square(name, base, scales):
    src = load_cropped()
    for s in scales:
        size = base * s // 100
        im = src.resize((size, size), Image.LANCZOS)
        suffix = "" if s == 100 else ".scale-%d" % s
        im.save(os.path.join(OUT_DIR, "%s%s.png" % (name, suffix)))


def targetsize44():
    # Assets "app list" (taskbar/Start/search). Les variantes
    # *_altform-unplated sont celles que Windows 11 affiche SANS plaque de
    # la BackgroundColor du manifeste dans la barre des tâches — c'est le fix
    # du fond bleu (accent) / noir derrière l'icône. Même image pour la
    # variante "plated" (consumée là où le shell plate de toute façon).
    src = load_cropped()
    for g in TARGETSIZES:
        im = src.resize((g, g), Image.LANCZOS)
        im.save(os.path.join(OUT_DIR, "Square44x44Logo.targetsize-%d.png" % g))
        im.save(os.path.join(OUT_DIR, "Square44x44Logo.targetsize-%d_altform-unplated.png" % g))


def wide():
    # Wide310x150Logo: icon centered on a 310x150 transparent canvas
    src = load_cropped()
    for s in SCALES:
        w, h = 310 * s // 100, 150 * s // 100
        canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        icon = src.resize((h, h), Image.LANCZOS)
        canvas.alpha_composite(icon, ((w - h) // 2, 0))
        suffix = "" if s == 100 else ".scale-%d" % s
        canvas.save(os.path.join(OUT_DIR, "Wide310x150Logo%s.png" % suffix))


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    for f in os.listdir(OUT_DIR):  # propre: supprime les anciens .scale-* aussi
        os.remove(os.path.join(OUT_DIR, f))
    square("StoreLogo", 50, SCALES)
    square("Square44x44Logo", 44, SCALES)
    square("Square150x150Logo", 150, SCALES)
    targetsize44()
    wide()
    print("appx assets in", OUT_DIR)
    for f in sorted(os.listdir(OUT_DIR)):
        print(" ", f)


if __name__ == "__main__":
    main()
