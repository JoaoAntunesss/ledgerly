"""Run after `npx cap add android`: app icons, camera permission for photos of invoices, and the build number."""
import os, re, shutil, sys
from PIL import Image
m = 'android/app/src/main/AndroidManifest.xml'; s = open(m, encoding='utf-8').read()
if 'android.permission.CAMERA' not in s:
    s = s.replace('<application', '<uses-permission android:name="android.permission.CAMERA" />\n    <uses-feature android:name="android.hardware.camera" android:required="false" />\n    <application', 1)
if 'android:scheme="onyx"' not in s:   # sign-in comes back from Chrome through onyx://auth
    i = s.index('</intent-filter>', s.index('<activity')) + len('</intent-filter>')
    s = s[:i] + '\n            <intent-filter>\n                <action android:name="android.intent.action.VIEW" />\n                <category android:name="android.intent.category.DEFAULT" />\n                <category android:name="android.intent.category.BROWSABLE" />\n                <data android:scheme="onyx" />\n            </intent-filter>' + s[i:]
open(m, 'w', encoding='utf-8').write(s)
res = 'android/app/src/main/res'
shutil.rmtree(res + '/mipmap-anydpi-v26', ignore_errors=True)
src = Image.open('icon-512.png').convert('RGBA')
for d, px in {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}.items():
    os.makedirs(f'{res}/mipmap-{d}', exist_ok=True)
    for n in ('ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png'):
        src.resize((px, px), Image.LANCZOS).save(f'{res}/mipmap-{d}/{n}')
g = 'android/app/build.gradle'; b = open(g, encoding='utf-8').read()
run = sys.argv[1] if len(sys.argv) > 1 else '1'
b = re.sub(r'versionCode \d+', 'versionCode ' + run, b); b = re.sub(r'versionName "[^"]*"', 'versionName "1.' + run + '"', b)
open(g, 'w', encoding='utf-8').write(b)
print('android patched, build', run)
