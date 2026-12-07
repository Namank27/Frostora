package com.frostora.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int NOTIFICATION_PERMISSION_REQUEST = 1001;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered BEFORE super.onCreate():
        // BridgeActivity builds the bridge from bridgeBuilder inside
        // onCreate, and registerPlugin only adds to that builder.
        registerPlugin(FrostoraAudioPlugin.class);
        super.onCreate(savedInstanceState);
        // Frostora streams YouTube Music: allow media without a tap.
        android.webkit.WebSettings ws = this.bridge.getWebView().getSettings();
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setDomStorageEnabled(true);
        ws.setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        // v1.0.1: the background-audio foreground service shows its
        // Now Playing notification through this permission (Android
        // 13+). Without it the service still runs, but the
        // notification — and with it the lock-screen controls —
        // may not appear.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(
                    this,
                    new String[] { Manifest.permission.POST_NOTIFICATIONS },
                    NOTIFICATION_PERMISSION_REQUEST);
        }
    }

    /* v1.0.4: keep the WebView's audio alive when the app is
     * minimised or the screen locks.
     *
     * Why this is needed: the v1.0.1 foreground service keeps the
     * process alive, but the music still stopped the INSTANT the app
     * was minimised (reported 22 Nov 20:26 IST). The WebView's media
     * pipeline is paused with the Activity even though Capacitor
     * itself never pauses the WebView (KeepRunning defaults true).
     * Re-resuming the WebView right after the pause — only while a
     * track is actually playing — is the standard WebView-music-app
     * workaround: the foreground service holds the process, and the
     * resumed WebView keeps the YouTube audio decoding. When nothing
     * is playing we do NOT resume it, so a paused app stays cheap. */
    @Override
    protected void onPause() {
        super.onPause();
        if (getBridge() != null && MediaPlaybackService.isPlaying()) {
            ((android.webkit.WebView) getBridge().getWebView()).onResume();
        }
    }
}
