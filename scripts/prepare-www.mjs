// Copies the web app into ./www for the Android app (Capacitor). The service worker is left out: the app files are already inside the APK.
import { cpSync, mkdirSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
rmSync('www', { recursive: true, force: true }); mkdirSync('www', { recursive: true });
for (const f of ['index.html', 'style.css', 'manifest.json', 'icon-192.png', 'icon-512.png', 'js', 'fonts', 'img']) if (existsSync(f)) cpSync(f, 'www/' + f, { recursive: true });
const ix = 'www/index.html'; let h = readFileSync(ix, 'utf8');
// The app must know it runs inside the Android app before its own scripts start, so this goes before js/config.js.
h = h.replace(/<script>if \("serviceWorker"[^<]*<\/script>/, '');
h = h.replace('<script src="js/config.js"></script>', '<script>window.LEDGERLY_APK = true; window.ONYX_BUILD = ' + (parseInt(process.argv[2], 10) || 0) + ';</script>\n<script src="js/config.js"></script>');
if (h.indexOf('window.LEDGERLY_APK') < 0) throw new Error('APK flag not inserted');
writeFileSync(ix, h); console.log('www ready');
