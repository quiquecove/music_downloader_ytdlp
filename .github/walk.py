"""TEMPORAL: recorre la app en el emulador y saca capturas."""
import re, subprocess, sys, time, os
OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
APP = "com.quiquecove.musicdownloader"
def sh(*a): return subprocess.run(["adb", "shell", *a], capture_output=True, text=True, timeout=120).stdout
def shot(n):
    with open(f"{OUT}/{n}.png", "wb") as f: f.write(subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True, timeout=120).stdout)
    print("shot", n, flush=True)
def nodes():
    for _ in range(5):
        x = sh("uiautomator dump /sdcard/u.xml >/dev/null 2>&1; cat /sdcard/u.xml")
        if "<node" in x: break
        time.sleep(1)
    r = []
    for t in re.findall(r"<node [^>]*>", x):
        g = lambda k: re.search(rf' {k}="([^"]*)"', t).group(1)
        b = list(map(int, re.findall(r"\d+", g("bounds")))); s = g("text") or g("content-desc")
        r.append((s, ((b[0]+b[2])//2, (b[1]+b[3])//2), g("class")))
    return r
def texts(): return [n[0] for n in nodes() if n[0]]
def find(p, last=False):
    m = [n for n in nodes() if re.search(p, n[0])]
    return (m[-1] if last else m[0]) if m else None
def wait(p, t=60):
    e = time.time()+t
    while time.time() < e:
        n = find(p)
        if n: return n
        time.sleep(1)
    print("NO APARECE", p, texts(), flush=True); shot("error-" + re.sub(r"\W", "", p)[:20]); return None
def tap(p, last=False, t=30):
    if not wait(p, t): return False
    n = find(p, last); sh("input", "tap", str(n[1][0]), str(n[1][1])); time.sleep(1); return True
def share(url): sh("am", "start", "-W", "-a", "android.intent.action.SEND", "-t", "text/plain", "--es", "android.intent.extra.TEXT", f"'{url}'", "-n", f"{APP}/.MainActivity")

sh("pm", "grant", APP, "android.permission.POST_NOTIFICATIONS")
print(sh("am", "start", "-W", "-n", f"{APP}/.MainActivity")); wait("^Busca una"); shot("01-inicio")
tap("^Ajustes$"); wait("^Formato$"); time.sleep(1); shot("02-ajustes"); sh("input", "keyevent", "BACK"); time.sleep(1)
tap("Canción, artista o enlace"); sh("input", "text", "bad%sbunny%sdtmf"); sh("input", "keyevent", "ENTER")
wait("^Descargar ", 40); time.sleep(3); shot("03-busqueda")
tap("^Descargar "); tap("^Descargas$", True); time.sleep(4); shot("04-descargas")
end = time.time()+240
while time.time() < end and not find(r"^(Con error|Terminadas) \("): time.sleep(3)
print(texts()); shot("05-youtube-resultado")
if len(sys.argv) > 2:
    share(sys.argv[2]); print("lista", bool(wait(r"^Descargar \d+$", 180))); time.sleep(4); shot("06-playlist"); print(texts())
    if tap(r"^Descargar \d+$", t=5):
        time.sleep(12); shot("07-cola")
        sh("cmd", "statusbar", "expand-notifications"); time.sleep(2); shot("08-notificacion"); sh("cmd", "statusbar", "collapse"); time.sleep(1)
        end = time.time()+400
        while time.time() < end and find(r"^En curso \("): time.sleep(5)
        print(texts()); shot("09-terminadas")
tap("^Biblioteca$", True); time.sleep(3); shot("10-biblioteca"); print(texts())
if tap("^Carpetas$", t=10):
    time.sleep(2); shot("11-carpetas"); print(texts())
    tap("canci(ón|ones)$", t=5); time.sleep(2); shot("12-carpeta")
if tap("^Reproducir$", t=10):
    time.sleep(3); shot("13-mini"); tap("^Pausar$", t=5); shot("14-pausa"); tap("^Reproducir$", True, 5)
    sh("am", "start", "-a", f"{APP}.PLAYER", "-n", f"{APP}/.MainActivity"); time.sleep(3); shot("15-reproductor")
    tap("^Ver la cola$", t=5); time.sleep(1); shot("16-cola"); tap("^Siguiente$", True, 5); time.sleep(2); shot("17-siguiente"); print(texts())
    sh("input", "keyevent", "HOME"); time.sleep(4); print("sesion", re.findall(r"state=PlaybackState \{[^,]*,[^,]*", sh("dumpsys", "media_session"))[:2])
    sh("cmd", "statusbar", "expand-notifications"); time.sleep(2); shot("18-notificacion-musica"); sh("cmd", "statusbar", "collapse")
sh("cmd", "uimode", "night", "yes"); sh("am", "start", "-n", f"{APP}/.MainActivity"); time.sleep(3); shot("19-oscuro")
sh("am", "start", "-W", "-a", "android.intent.action.SEND", "-t", "text/plain", "--es", "android.intent.extra.TEXT", "https://open.spotify.com/playlist/x", "-n", f"{APP}/.MainActivity"); time.sleep(3); shot("20-spotify")
from PIL import Image; import glob, io, base64
for f in sorted(glob.glob(OUT + "/*.png")):
    i = Image.open(f).convert("RGB"); b = io.BytesIO(); i.resize((720, i.height*720//i.width), Image.LANCZOS).save(b, "JPEG", quality=80)
    e = base64.b64encode(b.getvalue()).decode()
    for k in range(0, len(e), 3000): print("IMG", os.path.basename(f), e[k:k+3000])
print(subprocess.run("adb logcat -d | grep -E 'YtDlpEngine|DownloadManager|DownloadService|AndroidRuntime: (FATAL|Process|java|Caused|.*at com.quique)|ANR in' | tail -60", shell=True, capture_output=True, text=True).stdout)
