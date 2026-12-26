package me.champdev.jtvx;

import android.app.Activity;
import android.content.pm.ApplicationInfo;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.media.audiofx.LoudnessEnhancer;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.SurfaceView;
import android.view.View;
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

import java.io.DataInputStream;
import java.io.File;
import java.io.InputStream;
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
    static final String HOME = BASE + "/static/tv/index.html?v=68";

    final Handler main = new Handler(Looper.getMainLooper());
    FrameLayout root;
    SurfaceView surface;
    WebView web;
    ImageView splash;
    ExoPlayer player;
    volatile Process server;
    volatile boolean destroyed;

    MediaItem item;
    String resize = "fit";
    boolean retried, resumePlayback, boost;
    int playSeq;
    LoudnessEnhancer enhancer;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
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

        splash = new ImageView(this);
        splash.setImageResource(R.drawable.banner);
        splash.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        splash.setBackgroundColor(0xFF070B16);
        root.addView(splash, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        web.requestFocus();
        main.postDelayed(this::hideSplash, 12000);

        initPlayer();
        new Thread(this::runServer, "server").start();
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
        main.post(() -> { if (!destroyed) Toast.makeText(this, "JTVX could not start its server. Restart the TV and try again.", Toast.LENGTH_LONG).show(); });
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
        int w = root.getWidth(), h = root.getHeight(), sw = -1, sh = -1;
        if (resize.equals("fit") && v.width > 0 && v.height > 0 && w > 0 && h > 0) {
            float ratio = v.width * v.pixelWidthHeightRatio / v.height;
            if (Math.abs(ratio * h / w - 1) > 0.01f) { if (ratio * h > w) sh = Math.round(w / ratio); else sw = Math.round(h * ratio); }
        }
        player.setVideoScalingMode(resize.equals("zoom") ? C.VIDEO_SCALING_MODE_SCALE_TO_FIT_WITH_CROPPING : C.VIDEO_SCALING_MODE_SCALE_TO_FIT);
        surface.setLayoutParams(new FrameLayout.LayoutParams(sw, sh, Gravity.CENTER));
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
        if (enhancer != null) enhancer.release();
        player.release();
        if (server != null) server.destroy();
        web.destroy();
        super.onDestroy();
    }
}
