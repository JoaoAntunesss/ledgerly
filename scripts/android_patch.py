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
# Always sign with the same key (android-res/debug.keystore), so each new APK installs over the old one and Google sign-in knows the app.
if 'onyxKey' not in b:
    b += '''
android {
    signingConfigs {
        onyxKey {
            storeFile rootProject.file('../android-res/debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug { signingConfig signingConfigs.onyxKey }
        release { signingConfig signingConfigs.onyxKey }
    }
}
'''
# Firebase setup for the phone's Google sign-in (the template only applies this inside a silent try/catch)
if "apply plugin: 'com.google.gms.google-services'\n// onyx" not in b:
    b += "\napply plugin: 'com.google.gms.google-services'\n// onyx\n"
open(g, 'w', encoding='utf-8').write(b)
shutil.copy('android-res/google-services.json', 'android/app/google-services.json')   # Google sign-in on the phone (account picker)
v = 'android/variables.gradle'; t = open(v, encoding='utf-8').read()
if 'rgcfaIncludeGoogle' not in t:
    assert 'ext {' in t, 'variables.gradle changed'
    t = t.replace('ext {', 'ext {\n    rgcfaIncludeGoogle = true', 1); open(v, 'w', encoding='utf-8').write(t)

# Updates inside the app: download with a progress bar and open the Android installer (no browser, no GitHub page)
if 'REQUEST_INSTALL_PACKAGES' not in s:
    s = s.replace('<application', '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n    <application', 1)
    open(m, 'w', encoding='utf-8').write(s)
jd = 'android/app/src/main/java/pt/awdigital/ledgerly/'
os.makedirs(jd, exist_ok=True)
open(jd + 'MainActivity.java', 'w', encoding='utf-8').write("""package pt.awdigital.ledgerly;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppUpdatePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
""")
open(jd + 'AppUpdatePlugin.java', 'w', encoding='utf-8').write(r"""package pt.awdigital.ledgerly;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {
    private volatile boolean cancelled;
    private volatile boolean running;

    private File apk() { return new File(getContext().getCacheDir(), "update/Onyx-update.apk"); }

    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) { call.reject("bad url"); return; }
        if (running) { call.reject("busy"); return; }
        running = true; cancelled = false;
        call.setKeepAlive(true);
        new Thread(() -> {
            HttpURLConnection c = null;
            File out = apk(), tmp = new File(out.getPath() + ".part");
            try {
                out.getParentFile().mkdirs();
                String u = url;
                for (int hop = 0; hop < 6; hop++) { // GitHub sends the file from another host: follow the redirects
                    c = (HttpURLConnection) new URL(u).openConnection();
                    c.setInstanceFollowRedirects(false);
                    c.setConnectTimeout(20000); c.setReadTimeout(30000);
                    c.setRequestProperty("User-Agent", "Onyx-App");
                    int code = c.getResponseCode();
                    if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) { u = new URL(new URL(u), c.getHeaderField("Location")).toString(); c.disconnect(); continue; }
                    if (code != 200) throw new Exception("HTTP " + code);
                    break;
                }
                long total = c.getContentLengthLong(), done = 0, last = 0;
                try (InputStream in = c.getInputStream(); FileOutputStream fo = new FileOutputStream(tmp)) {
                    byte[] b = new byte[65536]; int n;
                    while ((n = in.read(b)) > 0) {
                        if (cancelled) throw new Exception("cancelled");
                        fo.write(b, 0, n); done += n;
                        long now = System.currentTimeMillis();
                        if (now - last > 150) { last = now; emit(done, total); }
                    }
                }
                if (total > 0 && done != total) throw new Exception("incomplete");
                if (out.exists()) out.delete();
                if (!tmp.renameTo(out)) throw new Exception("rename");
                emit(done, total);
                JSObject o = new JSObject(); o.put("bytes", done); call.resolve(o);
            } catch (Exception e) {
                tmp.delete();
                call.reject(cancelled ? "cancelled" : String.valueOf(e.getMessage()));
            } finally {
                if (c != null) c.disconnect();
                running = false;
                getBridge().releaseCall(call);
            }
        }).start();
    }

    private void emit(long done, long total) {
        JSObject o = new JSObject();
        o.put("done", done); o.put("total", total);
        notifyListeners("progress", o);
    }

    @PluginMethod
    public void cancel(PluginCall call) { cancelled = true; call.resolve(); }

    // Android 8+: is this app allowed to install apps? (Settings > Apps > Onyx > Install unknown apps)
    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject o = new JSObject();
        o.put("ok", Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls());
        call.resolve(o);
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        try {
            Intent i = Build.VERSION.SDK_INT >= 26
                ? new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()))
                : new Intent(Settings.ACTION_SECURITY_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject("settings", e); }
    }

    // Opens the system installer for the downloaded APK (it installs over this version; data stays)
    @PluginMethod
    public void install(PluginCall call) {
        File f = apk();
        if (!f.exists() || f.length() == 0) { call.reject("no file"); return; }
        try {
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject("install", e); }
    }
}
""")
fp = 'android/app/src/main/res/xml/file_paths.xml'
if os.path.exists(fp) and 'cache-path' not in open(fp, encoding='utf-8').read():
    t = open(fp, encoding='utf-8').read().replace('</paths>', '    <cache-path name="cache" path="." />\n</paths>'); open(fp, 'w', encoding='utf-8').write(t)
print('android patched, build', run)
