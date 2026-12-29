package me.champdev.jtvx;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.audiofx.LoudnessEnhancer;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.SpannableString;
import android.text.style.ForegroundColorSpan;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.KeyEvent;
import android.view.OrientationEventListener;
import android.view.SurfaceView;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.CookieHandler;
import java.net.CookiePolicy;
import java.net.HttpCookie;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Video (ExoPlayer) underneath, a transparent WebView with the TV interface on top, and the Go server the page talks to. */
public class MainActivity extends Activity {
    static final int PORT = 45301;   // JioTVz uses 45299: both apps can be installed and running
    static final String BASE = "http://127.0.0.1:" + PORT;
    static final String HOME = BASE + "/static/tv/index.html?v=70";

    final Handler main = new Handler(Looper.getMainLooper());
    FrameLayout root;
    SurfaceView surface;
    WebView web;
    View splash;
    ExoPlayer player;
    volatile Process server;
    volatile boolean destroyed;
    volatile boolean phone, portrait;   // read by the page's thread too
    OrientationEventListener turned;

    MediaItem item;
    String resize = "fit";
    boolean retried, resumePlayback, boost;
    int playSeq;
    LoudnessEnhancer enhancer;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        phone = isPhone();
        setRequestedOrientation(phone ? ActivityInfo.SCREEN_ORIENTATION_FULL_USER : ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        surface = new SurfaceView(this);
        root.addView(surface, new FrameLayout.LayoutParams(-1, -1, Gravity.CENTER));
        root.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> { if (r - l != or - ol || b - t != ob - ot) v.post(this::applyResize); });

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView v, String url) { main.postDelayed(() -> hideSplash(), 600); }
            @Override public void onReceivedError(WebView v, WebResourceRequest q, WebResourceError e) {
                if (q.isForMainFrame()) main.postDelayed(() -> { if (!destroyed) web.loadUrl(HOME); }, 1000);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public Bitmap getDefaultVideoPoster() { return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888); }
        });
        web.addJavascriptInterface(new Bridge(), "JioTVzExo");
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));

        splash = makeSplash();
        root.addView(splash, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        setUpScreen(getResources().getConfiguration());
        web.requestFocus();
        main.postDelayed(this::hideSplash, 12000);

        initPlayer();
        new Thread(this::runServer, "server").start();
        new Thread(this::checkUpdate, "update-check").start();
    }

    // ---- phone or TV, portrait or fullscreen

    /** Cheap TV boxes don't always say they are a TV, so a phone also needs a real touchscreen. */
    boolean isPhone() {
        Configuration c = getResources().getConfiguration();
        return !getPreferences(MODE_PRIVATE).getBoolean("tv", false)
            && (c.uiMode & Configuration.UI_MODE_TYPE_MASK) != Configuration.UI_MODE_TYPE_TELEVISION
            && !getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK)
            && getPackageManager().hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN)
            && c.touchscreen == Configuration.TOUCHSCREEN_FINGER;
    }

    /** A box that claims a touchscreen but is used with a remote: keep the TV layout from now on. */
    void becomeTv() {
        phone = false;
        getPreferences(MODE_PRIVATE).edit().putBoolean("tv", true).apply();
        recreate();
    }

    @Override public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        setUpScreen(c);
        js("window.onOrient && window.onOrient(" + portrait + ")");
    }

    /** Portrait shows the system bars and leaves room for the keyboard; everything else is fullscreen. */
    @SuppressWarnings("deprecation")
    void setUpScreen(Configuration c) {
        portrait = phone && c.orientation == Configuration.ORIENTATION_PORTRAIT;
        if (!phone) return;
        Window w = getWindow();
        w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        w.setStatusBarColor(Color.BLACK);
        w.setNavigationBarColor(0xFF0B1224);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams p = w.getAttributes();
            p.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            w.setAttributes(p);
        }
        if (portrait) w.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN); else w.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        w.getDecorView().setSystemUiVisibility(portrait ? 0 : View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    /** The fullscreen button turns the picture at once; when the user then holds the phone that way, the sensor takes over again. */
    void turn(boolean landscape) {
        setRequestedOrientation(landscape ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        if (turned != null) turned.disable();
        if (Settings.System.getInt(getContentResolver(), Settings.System.ACCELEROMETER_ROTATION, 0) != 1) return;   // rotation is locked by the user
        turned = new OrientationEventListener(this) {
            @Override public void onOrientationChanged(int deg) {
                if (deg < 0) return;
                int off = deg % 180;   // 0 or 180 is upright, 90 is on its side
                if (landscape ? off < 60 || off > 120 : off > 30 && off < 150) return;
                disable();
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_FULL_USER);
            }
        };
        turned.enable();
    }

    // ---- in-app updater: notice a newer GitHub release and install it

    static final String REPO = "AnantPlay/jtvx";

    void checkUpdate() {
        try {
            String cur = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            JSONObject rel = getJson("https://api.github.com/repos/" + REPO + "/releases/latest");
            if (rel == null) return;
            String tag = rel.optString("tag_name").replaceFirst("^v", "");
            if (!isNewer(tag, cur)) return;
            String url = null;
            JSONArray assets = rel.optJSONArray("assets");
            for (int i = 0; assets != null && i < assets.length(); i++) {
                JSONObject a = assets.getJSONObject(i);
                if (a.optString("name").equals("JioTVx-TV.apk")) { url = a.optString("browser_download_url"); break; }
            }
            if (url == null) return;
            final String durl = url, dtag = tag;
            main.post(() -> promptUpdate(dtag, durl));
        } catch (Exception e) {
            Log.w("JTVX", "update check failed", e);
        }
    }

    JSONObject getJson(String spec) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(spec).openConnection();
        c.setConnectTimeout(5000);
        c.setReadTimeout(5000);
        c.setRequestProperty("User-Agent", "JioTVx-Updater");
        c.setRequestProperty("Accept", "application/vnd.github+json");
        try {
            if (c.getResponseCode() != 200) return null;
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            byte[] b = new byte[8192];
            int n;
            try (InputStream in = c.getInputStream()) { while ((n = in.read(b)) > 0) all.write(b, 0, n); }
            return new JSONObject(all.toString("UTF-8"));
        } finally { c.disconnect(); }
    }

    // true when version a is higher than b (plain numeric x.y.z)
    static boolean isNewer(String a, String b) {
        String[] x = a.split("\\."), y = b.split("\\.");
        for (int i = 0; i < Math.max(x.length, y.length); i++) {
            int xi = i < x.length ? num(x[i]) : 0, yi = i < y.length ? num(y[i]) : 0;
            if (xi != yi) return xi > yi;
        }
        return false;
    }

    static int num(String s) {
        try { return Integer.parseInt(s.replaceAll("[^0-9]", "")); } catch (Exception e) { return 0; }
    }

    void promptUpdate(String tag, String url) {
        if (destroyed) return;
        new AlertDialog.Builder(this)
            .setTitle("Update available")
            .setMessage("JioTVx " + tag + " is available. Update now?")
            .setPositiveButton("Update", (d, w) -> startInstall(url))
            .setNegativeButton("Later", null)
            .show();
    }

    void startInstall(String url) {
        // From Android 8 the user must allow this app to install apps; send them to that screen once.
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            Toast.makeText(this, "Allow JioTVx to install apps, then press Update again", Toast.LENGTH_LONG).show();
            try {
                startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
            } catch (Exception ignored) { }
            return;
        }
        Toast.makeText(this, "Downloading update\u2026", Toast.LENGTH_SHORT).show();
        new Thread(() -> downloadAndInstall(url), "update-install").start();
    }

    /** The system answers an install request here: first with its confirm screen, which we have to open, then with the outcome. */
    public static class InstallResult extends BroadcastReceiver {
        @Override public void onReceive(Context c, Intent i) {
            int status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent confirm = i.getParcelableExtra(Intent.EXTRA_INTENT);
                if (confirm != null) c.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } else if (status != PackageInstaller.STATUS_SUCCESS && status != PackageInstaller.STATUS_FAILURE_ABORTED) {
                Log.w("JTVX", "install: " + status + " " + i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
                Toast.makeText(c, "Update failed. Try again later.", Toast.LENGTH_LONG).show();
            }
        }
    }

    // Stream the APK straight into a PackageInstaller session (no file provider needed), then let the system confirm.
    void downloadAndInstall(String url) {
        PackageInstaller pi = getPackageManager().getPackageInstaller();
        PackageInstaller.Session session = null;
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(true);
            c.setConnectTimeout(10000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "JioTVx-Updater");
            PackageInstaller.SessionParams sp = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            session = pi.openSession(pi.createSession(sp));
            byte[] buf = new byte[65536];
            int n;
            try (InputStream in = c.getInputStream(); OutputStream out = session.openWrite("jtvx", 0, -1)) {
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                session.fsync(out);
            }
            // Mutable: the system adds the result and the confirm screen to this intent.
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            session.commit(PendingIntent.getBroadcast(this, 0, new Intent(this, InstallResult.class), flags).getIntentSender());
            session.close();
        } catch (Exception e) {
            Log.w("JTVX", "update install failed", e);
            if (session != null) session.abandon();
            main.post(() -> { if (!destroyed) Toast.makeText(this, "Update failed. Try again later.", Toast.LENGTH_SHORT).show(); });
        }
    }

    /** The logo over one glow that fills the screen, whatever its shape. */
    View makeSplash() {
        DisplayMetrics m = getResources().getDisplayMetrics();
        GradientDrawable glow = new GradientDrawable();
        glow.setGradientType(GradientDrawable.RADIAL_GRADIENT);
        glow.setColors(new int[] {0xFF14224A, 0xFF070B16});
        glow.setGradientRadius(Math.max(m.widthPixels, m.heightPixels) * 0.5f);
        SpannableString name = new SpannableString("JioTVx");
        name.setSpan(new ForegroundColorSpan(0xFFFF6A2B), 5, 6, 0);
        TextView text = new TextView(this);
        text.setText(name);
        text.setTextColor(Color.WHITE);
        text.setTextSize(44);
        text.setTypeface(Typeface.DEFAULT_BOLD);
        text.setGravity(Gravity.CENTER);
        ImageView tv = new ImageView(this);
        tv.setImageResource(R.drawable.splash_tv);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackground(glow);
        box.addView(tv, new LinearLayout.LayoutParams(-2, -2));
        box.addView(text, new LinearLayout.LayoutParams(-2, -2));
        return box;
    }

    void hideSplash() {
        if (splash == null) return;
        root.removeView(splash);
        splash = null;
    }

    // ---- server

    /**
     * Every app on the TV can reach 127.0.0.1, and the server acts with the user's Jio login. So it only answers requests
     * that carry a random key, new at each launch and passed through its environment, which other apps can't read.
     */
    void runServer() {
        byte[] rnd = new byte[32];
        new SecureRandom().nextBytes(rnd);
        String key = hex(rnd);
        try {
            String proof = hex(MessageDigest.getInstance("SHA-256").digest(key.getBytes("UTF-8")));
            for (int i = 0; i < 10 && !destroyed; i++) {   // the port may still be held by the server of a run that just ended
                if (startServer(key, proof)) {
                    main.post(() -> openPage(key));
                    return;
                }
                Thread.sleep(500);
            }
        } catch (Exception e) { Log.e("JTVX", "server did not start", e); }
        main.post(() -> { if (!destroyed) Toast.makeText(this, "JioTVx could not start its server. Restart the device and try again.", Toast.LENGTH_LONG).show(); });
    }

    boolean startServer(String key, String proof) throws Exception {
        ProcessBuilder pb = new ProcessBuilder(new File(getApplicationInfo().nativeLibraryDir, "libjiotvgo.so").getPath(),
            "--skip-update-check", "serve", "--host", "127.0.0.1", "--port", String.valueOf(PORT));
        Map<String, String> env = pb.environment();
        env.put("HOME", getFilesDir().getPath());
        env.put("JTVZ_DNS", "8.8.8.8:53,1.1.1.1:53");
        env.put("JTVX_KEY", key);
        pb.directory(getFilesDir());
        pb.redirectErrorStream(true);
        Process p = pb.start();
        server = p;
        if (destroyed) { p.destroy(); return false; }
        new Thread(() -> {   // somebody has to read its output: a full pipe would freeze the server
            byte[] buf = new byte[4096];
            try (InputStream in = p.getInputStream()) { while (in.read(buf) >= 0) { } } catch (Exception ignored) { }
        }, "server-output").start();
        for (int i = 0; i < 100 && !destroyed; i++) {
            Thread.sleep(150);
            try { p.exitValue(); return false; } catch (IllegalThreadStateException running) { }
            // Only our server knows the answer. The key goes to nobody else who may be listening on this port.
            if (proof.equals(fetchProof())) return true;
        }
        p.destroy();
        return false;
    }

    static String fetchProof() {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(BASE + "/api/proof").openConnection();
            c.setConnectTimeout(1000);
            c.setReadTimeout(2000);
            byte[] b = new byte[64];
            new DataInputStream(c.getInputStream()).readFully(b);
            return new String(b, "UTF-8");
        } catch (Exception e) {
            return null;
        } finally { if (c != null) c.disconnect(); }
    }

    static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }

    /** Both the page and ExoPlayer send the key as a cookie. Cookies are tied to 127.0.0.1, so no other host ever gets it. */
    void openPage(String key) {
        if (destroyed) return;
        android.webkit.CookieManager.getInstance().setCookie(BASE, "jtvx=" + key + "; path=/; HttpOnly; SameSite=Strict");
        java.net.CookieManager jar = new java.net.CookieManager(null, CookiePolicy.ACCEPT_NONE);
        HttpCookie cookie = new HttpCookie("jtvx", key);
        cookie.setPath("/");
        cookie.setVersion(0);
        jar.getCookieStore().add(URI.create(BASE), cookie);
        CookieHandler.setDefault(jar);
        web.loadUrl(HOME);
    }

    // ---- player

    void js(String code) { main.post(() -> { if (!destroyed) web.evaluateJavascript(code, null); }); }

    void initPlayer() {
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true).setKeepPostFor302Redirects(true)
            .setConnectTimeoutMs(10000).setReadTimeoutMs(15000)
            .setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36");
        player = new ExoPlayer.Builder(this)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(http))
            .setLoadControl(new DefaultLoadControl.Builder().setBufferDurationsMs(15000, 30000, 2500, 4000).build())
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
            .build();
        player.setVideoSurfaceView(surface);
        player.addListener(new Player.Listener() {
            @Override public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_BUFFERING) js("window.onExoBuffering && window.onExoBuffering()");
            }
            @Override public void onIsPlayingChanged(boolean playing) {
                if (!playing) return;
                retried = false;
                hideSplash();
                applyBoost();
                js("window.onExoPlaying && window.onExoPlaying()");
            }
            @Override public void onVideoSizeChanged(VideoSize v) { applyResize(); }
            @Override public void onTracksChanged(Tracks tracks) { sendTracks(tracks); }
            @Override public void onPlayerError(PlaybackException e) {
                if (e.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW) { player.seekToDefaultPosition(); player.prepare(); return; }
                if (!retried && item != null) {
                    retried = true;
                    int seq = playSeq;
                    main.postDelayed(() -> { if (seq == playSeq && !destroyed) { player.setMediaItem(item); player.prepare(); } }, 250);
                    return;
                }
                String why = e.getCause() != null && e.getCause().getMessage() != null ? e.getCause().getMessage() : String.valueOf(e.getMessage());
                js("window.onExoError && window.onExoError(" + e.errorCode + "," + JSONObject.quote(why.length() > 120 ? why.substring(0, 120) : why) + ")");
            }
        });
    }

    void sendTracks(Tracks tracks) {
        JSONArray out = new JSONArray();
        List<Tracks.Group> groups = tracks.getGroups();
        for (int i = 0; i < groups.size(); i++) {
            Tracks.Group g = groups.get(i);
            if (g.getType() != C.TRACK_TYPE_AUDIO) continue;
            Format f = g.getTrackFormat(0);
            try {
                out.put(new JSONObject().put("id", i).put("lang", f.language == null || f.language.equals("und") ? "" : f.language)
                    .put("label", f.label == null ? "" : f.label).put("supported", g.isSupported()).put("active", g.isSelected()));
            } catch (JSONException ignored) { }
        }
        js("window.onExoTracks && window.onExoTracks(" + out + ")");
    }

    /** Fit: the surface gets the video's shape. Zoom and stretch: full screen, and the decoder crops or stretches. */
    void applyResize() {
        if (player == null) return;
        VideoSize v = player.getVideoSize();
        // On a phone in portrait the video sits in a 16:9 box at the top; touch.css leaves the same space.
        int w = root.getWidth(), h = portrait ? w * 9 / 16 : root.getHeight(), sw = -1, sh = portrait ? h : -1;
        if (resize.equals("fit") && v.width > 0 && v.height > 0 && w > 0 && h > 0) {
            float ratio = v.width * v.pixelWidthHeightRatio / v.height;
            if (Math.abs(ratio * h / w - 1) > 0.01f) { if (ratio * h > w) sh = Math.round(w / ratio); else sw = Math.round(h * ratio); }
        }
        player.setVideoScalingMode(resize.equals("zoom") ? C.VIDEO_SCALING_MODE_SCALE_TO_FIT_WITH_CROPPING : C.VIDEO_SCALING_MODE_SCALE_TO_FIT);
        FrameLayout.LayoutParams at = new FrameLayout.LayoutParams(sw, sh, portrait ? Gravity.TOP | Gravity.CENTER_HORIZONTAL : Gravity.CENTER);
        if (portrait) at.topMargin = (h - sh) / 2;
        surface.setLayoutParams(at);
    }

    void applyBoost() {
        if (enhancer != null) { enhancer.release(); enhancer = null; }
        if (!boost || player.getAudioSessionId() <= 0) return;
        try {
            enhancer = new LoudnessEnhancer(player.getAudioSessionId());
            enhancer.setTargetGain(500);
            enhancer.setEnabled(true);
        } catch (RuntimeException e) { Log.w("JTVX", "no volume boost on this device", e); }
    }

    /** Called by tv.js. */
    class Bridge {
        @JavascriptInterface public boolean isAvailable() { return true; }
        @JavascriptInterface public boolean isPhone() { return phone; }
        @JavascriptInterface public boolean isPortrait() { return portrait; }
        @JavascriptInterface public void setFullscreen(boolean on) { main.post(() -> { if (!destroyed && phone) turn(on); }); }
        @JavascriptInterface public void tick() { main.post(() -> { if (!destroyed) web.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK); }); }

        @JavascriptInterface public void play(String url, String license, String langs) {
            main.post(() -> {
                if (destroyed) return;
                String u = clean(url), lic = clean(license), low = u.toLowerCase();
                playSeq++;
                retried = false;
                MediaItem.Builder b = new MediaItem.Builder().setUri(u);
                if (!lic.isEmpty() || low.contains(".mpd")) b.setMimeType(MimeTypes.APPLICATION_MPD);
                else if (low.contains(".m3u8") || low.contains("hls") || low.contains("live")) b.setMimeType(MimeTypes.APPLICATION_M3U8);
                if (!lic.isEmpty()) b.setDrmConfiguration(new MediaItem.DrmConfiguration.Builder(C.WIDEVINE_UUID).setLicenseUri(lic).setMultiSession(true).build());
                item = b.build();
                player.stop();
                // Without this ExoPlayer falls back to the TV's own language, so an English TV plays English on a Hindi channel.
                player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon().clearOverridesOfType(C.TRACK_TYPE_AUDIO)
                    .setPreferredAudioLanguages(langs.isEmpty() ? new String[0] : langs.split(",")).build());
                player.setMediaItem(item);
                player.prepare();
                player.play();
            });
        }

        @JavascriptInterface public void setAudioTrack(int id) {
            main.post(() -> {
                List<Tracks.Group> groups = player.getCurrentTracks().getGroups();
                if (destroyed || id < 0 || id >= groups.size() || groups.get(id).getType() != C.TRACK_TYPE_AUDIO) return;
                Tracks.Group g = groups.get(id);
                List<Integer> playable = new ArrayList<>();
                for (int i = 0; i < g.length; i++) if (g.isTrackSupported(i)) playable.add(i);
                player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                    .setOverrideForType(new TrackSelectionOverride(g.getMediaTrackGroup(), playable)).build());
            });
        }

        @JavascriptInterface public void setPaused(boolean paused) { main.post(() -> { if (!destroyed) player.setPlayWhenReady(!paused); }); }
        @JavascriptInterface public void stop() { main.post(() -> { if (destroyed) return; playSeq++; item = null; player.stop(); player.clearMediaItems(); }); }
        @JavascriptInterface public void setResizeMode(String mode) { main.post(() -> { if (destroyed) return; resize = mode; applyResize(); }); }
        @JavascriptInterface public void setVolumeStabilizer(boolean on) { main.post(() -> { if (destroyed) return; boost = on; applyBoost(); }); }
    }

    static String clean(String url) {   // the page reads these out of HTML and script text
        return url.trim().replace("&amp;", "&").replace("\\u0026", "&").replace("\\/", "/").replace(BASE + "//", BASE + "/");
    }

    // ---- keys and lifecycle

    @Override public boolean dispatchKeyEvent(KeyEvent e) {
        if (e.getKeyCode() == KeyEvent.KEYCODE_BACK) {
            if (e.getAction() == KeyEvent.ACTION_UP) back();
            return true;
        }
        // Only a remote has an OK button. Keys sent by an on-screen keyboard have no device.
        if (phone && e.getKeyCode() == KeyEvent.KEYCODE_DPAD_CENTER && e.getDeviceId() > 0) {
            if (e.getAction() == KeyEvent.ACTION_UP) becomeTv();
            return true;
        }
        return web.dispatchKeyEvent(e) || super.dispatchKeyEvent(e);
    }

    /** The page closes what is open and answers true; anything else means leave the app. */
    void back() {
        web.evaluateJavascript("window.JioTVTV ? JioTVTV.handleKey('Back') : false", r -> { if (!"true".equals(r)) finish(); });
    }

    @Override protected void onPause() {
        super.onPause();
        // Stop audio the moment we leave the foreground (Home, another app, or screen off).
        // Some TVs keep the activity "visible" on power-off so onStop never fires, which left
        // the app playing audio on the Home screen after the TV came back on.
        resumePlayback = player.getPlayWhenReady() && item != null;
        player.pause();
    }

    @Override protected void onResume() {
        super.onResume();
        if (!resumePlayback) return;
        resumePlayback = false;
        player.seekToDefaultPosition();   // jump back to the live edge
        player.prepare();
        player.play();
    }

    @Override protected void onDestroy() {
        destroyed = true;
        main.removeCallbacksAndMessages(null);
        if (turned != null) turned.disable();
        if (enhancer != null) enhancer.release();
        player.release();
        if (server != null) server.destroy();
        web.destroy();
        super.onDestroy();
    }
}
