#!/usr/bin/env python3
"""Build the Mood diary phone app into docs/ (served by GitHub Pages).

The screens and their logic come from the canvas files in canvas/ (copied from the design canvas):
Playtest.dc.html, Glow.dc.html and mood.css. This script swaps in the app's own Settings and
Help screens (src/screens.html), fits the layout to any phone width, and adds the offline cache,
the app manifest and the icons. Run: python3 build.py
"""
import hashlib, json, math, os, re, struct, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
CANVAS = os.path.join(HERE, 'canvas')
SRC = os.path.join(HERE, 'src')
OUT = os.path.join(HERE, 'docs')


def read(*p):
    with open(os.path.join(*p), encoding='utf-8') as f:
        return f.read()


def write(name, data, mode='w'):
    with open(os.path.join(OUT, name), mode, **({} if 'b' in mode else {'encoding': 'utf-8'})) as f:
        f.write(data)


def parts(dc):
    tpl = dc[dc.index('<x-dc>') + 6:dc.index('</x-dc>')]
    tpl = re.sub(r'<helmet>[\s\S]*?</helmet>', '', tpl)
    script = re.search(r'<script type="text/x-dc"[^>]*>([\s\S]*?)</script>', dc).group(1)
    return tpl, script


def replace_once(text, old, new):
    n = text.count(old)
    if n != 1:
        raise SystemExit('Build: expected one match, found %d for: %s' % (n, old[:90]))
    return text.replace(old, new)


def block(text, start, end):
    a = text.index(start)
    b = text.index(end, a)
    return a, b


def app_template(tpl, screens):
    settings = screens[screens.index('<!-- ===== settings ===== -->') + 30:screens.index('<!-- ===== help ===== -->')]
    help_ = screens[screens.index('<!-- ===== help ===== -->') + 26:]
    # Fill the phone, whatever its width.
    tpl = replace_once(tpl, '<div class="pt" style="width:390px;height:{{rootH}};', '<div class="pt" style="width:100%;height:100%;')
    tpl = replace_once(tpl, 'display:block;width:342px;height:330px;', 'display:block;width:100%;max-width:342px;height:auto;aspect-ratio:342 / 330;')
    # The app's own Settings and Help, with real calls, texts, exports and calendar reminders.
    a, b = block(tpl, '  <!-- Settings: reminders, privacy, your diary, help lines -->', '  <!-- Crisis support -->')
    tpl = tpl[:a] + settings.strip('\n') + '\n\n' + tpl[b:]
    a, b = block(tpl, '  <!-- Crisis support -->', "  <!-- Toast for things a sketch can't do -->")
    tpl = tpl[:a] + help_.strip('\n') + '\n\n' + tpl[b:]
    # Welcome: no country picker yet; helplines are set in Settings.
    tpl = replace_once(tpl, "&#39;Need help now?&#39; is always on Home. Crisis lines for [YOUR COUNTRY].</p>",
                       "&#39;Need help now?&#39; is always on Home. Add your local helpline in Settings.</p>")
    tpl, n = re.subn(r'\n\s*<button class="press" onClick="\{\{pickCountry\}\}"[^\n]*</button>', '', tpl)
    if n != 1:
        raise SystemExit('Build: welcome country button not found')
    left = re.findall(r'\[[A-Z][A-Z ]+\]', tpl)
    if left:
        raise SystemExit('Build: placeholders left in the app: %s' % sorted(set(left)))
    return tpl


# ---------- Icons: the glow on the night sky, drawn pixel by pixel ----------
def png(size, pixels):
    raw = b''.join(b'\x00' + bytes(row) for row in pixels)
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')


def icon(size, orb=0.30):
    R = size * orb
    cx = cy = size / 2
    sky_top, sky_bot = (42, 33, 64), (18, 20, 35)
    blobs = [((-0.38, -0.30), (255, 196, 110)), ((0.40, 0.10), (70, 196, 186)), ((-0.05, 0.48), (124, 104, 236)), ((0.30, -0.42), (242, 118, 120))]
    rows = []
    for y in range(size):
        row = []
        ty = y / (size - 1)
        sky = [sky_top[i] + (sky_bot[i] - sky_top[i]) * ty for i in range(3)]
        for x in range(size):
            dx, dy = (x + 0.5 - cx) / R, (y + 0.5 - cy) / R
            d = math.hypot(dx, dy)
            # soft halo around the glow
            halo = 0.42 * math.exp(-max(0.0, d - 0.9) ** 2 / 0.18)
            col = [sky[i] + ((150, 128, 220)[i] - sky[i]) * halo * 0.55 for i in range(3)]
            if d < 1.02:
                wsum, c = 0.35, [136 * 0.35, 112 * 0.35, 228 * 0.35]
                for (bx, by), bc in blobs:
                    w = math.exp(-((dx - bx) ** 2 + (dy - by) ** 2) / (2 * 0.42 ** 2))
                    wsum += w
                    c = [c[i] + bc[i] * w for i in range(3)]
                c = [v / wsum for v in c]
                shade = 1 - 0.32 * d ** 4
                hi = 0.30 * math.exp(-((dx + 0.32) ** 2 + (dy + 0.38) ** 2) / (2 * 0.22 ** 2))
                c = [min(255, v * shade + (255 - v * shade) * hi) for v in c]
                a = max(0.0, min(1.0, (1.0 - d) * R / 1.2 + 0.5))
                col = [col[i] + (c[i] - col[i]) * a for i in range(3)]
            row += [int(max(0, min(255, round(v)))) for v in col]
        rows.append(row)
    return png(size, rows)


def main():
    os.makedirs(OUT, exist_ok=True)
    pt_tpl, pt_js = parts(read(CANVAS, 'Playtest.dc.html'))
    gl_tpl, gl_js = parts(read(CANVAS, 'Glow.dc.html'))
    css = read(CANVAS, 'mood.css')
    tpl = app_template(pt_tpl, read(SRC, 'screens.html'))
    js = '\n'.join([
        read(SRC, 'runtime.js'),
        'var GlowComponent = (function () {\n' + gl_js + '\nreturn Component;\n})();',
        'var Playtest = (function () {\n' + pt_js + '\nreturn Component;\n})();',
        read(SRC, 'app.js'),
        '(function () {',
        '  try {',
        '    DC.register("Glow", GlowComponent, ' + json.dumps(gl_tpl) + ');',
        '    DC.register("Mood", MoodApp, ' + json.dumps(tpl) + ');',
        '    DC.mount(document.getElementById("app"), "Mood", {});',
        '  } catch (e) {',
        '    document.getElementById("app").innerHTML = "<p style=\\"color:#F4F2FA;padding:24px;font:16px system-ui\\">Something went wrong starting the app: " + String(e && e.message || e).replace(/</g, "&lt;") + "</p>";',
        '    throw e;',
        '  }',
        '  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(function () {});',
        '})();',
        read(SRC, 'install.js'),
    ])
    shell = read(SRC, 'index.html').replace('/*MOOD_CSS*/', css)
    for name in ('icon-192.png', 'icon-512.png', 'icon-maskable-512.png'):
        size = 192 if '192' in name else 512
        path = os.path.join(OUT, name)
        if not os.path.exists(path):
            write(name, icon(size, 0.26 if 'maskable' in name else 0.33), 'wb')
    write('index.html', shell)
    write('app.js', js)
    write('manifest.webmanifest', read(SRC, 'manifest.webmanifest'))
    h = hashlib.sha1((shell + js + read(SRC, 'manifest.webmanifest') + read(SRC, 'sw.js')).encode()).hexdigest()[:10]
    write('sw.js', read(SRC, 'sw.js').replace('__VERSION__', h))
    write('.nojekyll', '')
    print('Built docs/ version', h, '| app.js', len(js) // 1024, 'KB')


if __name__ == '__main__':
    main()
