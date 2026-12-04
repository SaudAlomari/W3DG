package io.github.saudalomari.w3dg;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.PointerIcon;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

/**
 * The whole app: a full-screen WebView showing the live game page.
 *
 * The gamepad reaches the page through the browser Gamepad API: WebView
 * reads pad buttons and sticks itself while it has focus, so this class
 * only has to keep the focus on it and not eat the pad's key events.
 */
public class MainActivity extends Activity {

    static final String GAME_URL = "https://saudalomari.github.io/W3DG/";

    private FrameLayout root;
    private WebView web;
    private View customView;            // the page's element fullscreen, if any
    private WebChromeClient.CustomViewCallback customViewCallback;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String pageUrl = GAME_URL;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        // For the automated emulator test only: a page on localhost.
        String extra = getIntent().getStringExtra("url");
        if (extra != null && extra.startsWith("http://localhost")) pageUrl = extra;

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);           // localStorage (saves, settings, login)
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        // Lets the game know it is inside the TV app.
        s.setUserAgentString(s.getUserAgentString() + " W3DG-TV/1");

        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        if (Build.VERSION.SDK_INT >= 24) {
            web.setPointerIcon(PointerIcon.getSystemIcon(this, PointerIcon.TYPE_NULL));
        }

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                // The game and its own pages stay inside the app; anything
                // else (a link out) goes to whatever app handles it.
                if ("saudalomari.github.io".equals(u.getHost()) || "localhost".equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) showOffline();
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            // The game's Full screen button: show the element full screen.
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) { callback.onCustomViewHidden(); return; }
                customView = view;
                customViewCallback = callback;
                root.addView(view, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                view.setFocusable(true);
                view.requestFocus();
            }

            @Override
            public void onHideCustomView() {
                if (customView == null) return;
                root.removeView(customView);
                customView = null;
                if (customViewCallback != null) customViewCallback.onCustomViewHidden();
                customViewCallback = null;
                web.requestFocus();
            }

            // Multiplayer uses WebRTC data channels only, which need no
            // camera or microphone, so nothing is ever granted.
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                request.deny();
            }
        });

        if (state == null || web.restoreState(state) == null) web.loadUrl(pageUrl);
        web.requestFocus();
        hideSystemBars();
    }

    /** No connection: a plain black page that tries again every 5 seconds. */
    private void showOffline() {
        String html = "<html><body style='background:#000;color:#aaa;font:24px monospace;"
                + "display:flex;align-items:center;justify-content:center;height:100vh;margin:0'>"
                + "No connection. Trying again&hellip;</body></html>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
        handler.removeCallbacksAndMessages(null);
        handler.postDelayed(() -> web.loadUrl(pageUrl), 5000);
    }

    @SuppressWarnings("deprecation")
    private void hideSystemBars() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }

    private static boolean fromPad(KeyEvent e) {
        int src = e.getSource();
        return (src & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD
                || (src & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK;
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        // Android turns a pad's B (and some pads' Back/Select) into "Back"
        // when the page doesn't claim it, which would close the app mid-game.
        // The game reads those buttons through the Gamepad API anyway, so a
        // Back that comes from a pad is dropped here.
        if (e.getKeyCode() == KeyEvent.KEYCODE_BACK && fromPad(e)) {
            Log.d("W3DG", "pad Back dropped " + e);
            return true;
        }
        boolean used = super.dispatchKeyEvent(e);
        if (fromPad(e)) Log.d("W3DG", "pad key " + KeyEvent.keyCodeToString(e.getKeyCode()) + " action=" + e.getAction() + " used=" + used);
        return used;
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        // Back on the TV remote: leave the page's full screen first, then the
        // app (the game keeps its saves; it is a single page, no history).
        if (customView != null) { exitCustom(); return; }
        super.onBackPressed();
    }

    /** Asks the page to leave element full screen (it then calls onHideCustomView). */
    private void exitCustom() {
        web.evaluateJavascript("document.exitFullscreen && document.exitFullscreen()", null);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            hideSystemBars();
            (customView != null ? customView : web).requestFocus();
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        web.resumeTimers();
    }

    @Override
    protected void onPause() {
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        web.destroy();
        super.onDestroy();
    }
}
