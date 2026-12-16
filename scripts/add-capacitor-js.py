"""Copy Capacitor's browser scripts into www/cap and load them before the app's own scripts.

The web app has no bundler, so in the iPhone build window.Capacitor.Plugins only gets the
notification, file and share plugins if these scripts are loaded first. Runs on Codemagic
after `npm install`; the public website (Cloudflare) is not changed.
"""
import pathlib, re, shutil

root = pathlib.Path(__file__).resolve().parent.parent
nm, www = root / "node_modules", root / "www"
cap = www / "cap"
cap.mkdir(exist_ok=True)
files = [
    ("@capacitor/core/dist/capacitor.js", "capacitor.js"),
    ("@capacitor/synapse/dist/synapse.js", "synapse.js"),
    ("@capacitor/local-notifications/dist/plugin.js", "local-notifications.js"),
    ("@capacitor/filesystem/dist/plugin.js", "filesystem.js"),
    ("@capacitor/share/dist/plugin.js", "share.js"),
]
for src, dst in files:
    shutil.copyfile(nm / src, cap / dst)
# The filesystem plugin looks for a global named "synapse"; the helper script calls itself "outsystemsSynapse".
(cap / "synapse-alias.js").write_text("window.synapse = window.synapse || window.outsystemsSynapse;\n")

order = ["capacitor.js", "synapse.js", "synapse-alias.js", "local-notifications.js", "filesystem.js", "share.js"]
tags = "".join(f'<script src="cap/{n}"></script>' for n in order)
index = www / "index.html"
html = index.read_text()
html = re.sub(r'<script src="cap/[^"]+"></script>', "", html)  # never add them twice
new_html, n = re.subn(r'(<script src="parser\.js)', tags + r"\n\1", html, count=1)
if n != 1:
    raise SystemExit("Could not find parser.js in www/index.html")
index.write_text(new_html)
print("Capacitor scripts added:", ", ".join(order))
