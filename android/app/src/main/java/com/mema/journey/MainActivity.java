package com.mema.journey;

import android.Manifest;
import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.GeolocationPermissions;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

public final class MainActivity extends Activity {
    private WebView web;
    private TextView message;
    private String pendingOrigin;
    private GeolocationPermissions.Callback pendingLocation;
    private boolean loadFailed;
    static boolean trusted(Uri uri) {
        return uri != null && "https".equals(uri.getScheme()) && "journey-london.ademola-584.workers.dev".equals(uri.getHost()) && uri.getPort() == -1 && uri.getUserInfo() == null;
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout root = NativeUi.column(this), bar = new LinearLayout(this); bar.setGravity(android.view.Gravity.CENTER_VERTICAL);
        TextView title = NativeUi.text(this, "  Journey", 20, 0xff10253f); bar.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
        Button browser = new Button(this); browser.setText("Browser"); browser.setTextSize(12); browser.setOnClickListener(v -> external(Uri.parse(WidgetData.APP_URL))); bar.addView(browser); root.addView(bar);
        message = NativeUi.text(this, "", 12, 0xff815500); message.setVisibility(android.view.View.GONE); root.addView(message);
        web = new WebView(this); WebSettings settings = web.getSettings(); settings.setJavaScriptEnabled(true); settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false); settings.setAllowContentAccess(false); settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false); settings.setSupportMultipleWindows(false); settings.setGeolocationEnabled(true);
        settings.setSafeBrowsingEnabled(true); settings.setUserAgentString(settings.getUserAgentString() + " JourneyAndroid/" + BuildConfig.VERSION_NAME);
        web.setWebViewClient(new WebViewClient() {
            @Override public android.webkit.WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!BuildConfig.STAGED_JOURNEY || !trusted(uri) || !"GET".equals(request.getMethod())) return null;
                String file = uri.getPath();
                if ("/".equals(file)) file = "/index.html";
                // Keep a staged QA build pinned to its packaged files, including after restart.
                if ("/app-updates.js".equals(file)) return new android.webkit.WebResourceResponse(
                    "application/javascript", "UTF-8", new java.io.ByteArrayInputStream(new byte[0]));
                if (file == null || !file.matches("/[a-zA-Z0-9_-]+[.](html|js|css|json|png|svg)")) return null;
                String mime = java.net.URLConnection.guessContentTypeFromName(file);
                if (file.endsWith(".js")) mime = "application/javascript";
                if (file.endsWith(".css")) mime = "text/css";
                if (file.endsWith(".json")) mime = "application/json";
                if (file.endsWith(".svg")) mime = "image/svg+xml";
                try {
                    return new android.webkit.WebResourceResponse(mime, "UTF-8", getAssets().open(file.substring(1)));
                } catch (java.io.IOException missing) {
                    return new android.webkit.WebResourceResponse("text/plain", "UTF-8", null);
                }
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) { loadFailed = false; }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (trusted(request.getUrl())) return false;
                if (request.isForMainFrame()) external(request.getUrl());
                return true;
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) { loadFailed = true; message.setText("Journey could not load. Check your connection. Tap here to retry."); message.setVisibility(android.view.View.VISIBLE); message.setOnClickListener(v -> web.loadUrl(startUrl())); }
            }
            @Override public void onPageFinished(WebView view, String url) { if (!loadFailed && trusted(Uri.parse(url))) message.setVisibility(android.view.View.GONE); }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (!trusted(Uri.parse(origin)) || !trusted(Uri.parse(web.getUrl())) || pendingLocation != null) { callback.invoke(origin, false, false); return; }
                if (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) callback.invoke(origin, true, false);
                else { pendingOrigin = origin; pendingLocation = callback; requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, 7); }
            }
            @Override public void onGeolocationPermissionsHidePrompt() { denyPendingLocation(); }
        });
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1)); setContentView(root); web.loadUrl(startUrl());
    }
    private String startUrl() {
        int id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1);
        if (!DeparturesWidget.owns(this, id)) return WidgetData.APP_URL;
        WidgetStore store = new WidgetStore(this); WidgetKind kind = DeparturesWidget.kind(this, id);
        if (kind == WidgetKind.LINE) return WidgetData.lineLink(store.read(id, "config").optString("lineId"));
        if (kind == WidgetKind.HOME && store.read(id, "config").optBoolean("phone")) return WidgetData.homeLink(store.station(id, "destination"));
        return WidgetData.link(store.station(id, "station"), store.station(id, "destination"));
    }
    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); setIntent(intent); web.loadUrl(startUrl()); }
    private void external(Uri uri) {
        if (uri == null || !("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))) return;
        try { startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)); } catch (android.content.ActivityNotFoundException ignored) { Toast.makeText(this, "No browser is available.", Toast.LENGTH_LONG).show(); }
    }
    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(code, permissions, grants);
        if (code == 7 && pendingLocation != null) {
            boolean granted = false; for (int grant : grants) if (grant == PackageManager.PERMISSION_GRANTED) granted = true;
            pendingLocation.invoke(pendingOrigin, granted, false); pendingLocation = null; pendingOrigin = null;
        }
    }
    private void denyPendingLocation() { if (pendingLocation != null) pendingLocation.invoke(pendingOrigin, false, false); pendingLocation = null; pendingOrigin = null; }
    @Override public void onDestroy() { denyPendingLocation(); web.destroy(); super.onDestroy(); }
}
