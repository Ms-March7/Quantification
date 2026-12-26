package cn.guanlan.research;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

/** A private, read-only asset origin. External pages never gain access to the bridge. */
public final class MainActivity extends Activity {
    private static final int EXPORT = 10, IMPORT = 11;
    private WebView web;
    private TabBar bar;
    private LinearLayout root;
    private String pendingExport;
    private ValueCallback<Uri[]> pendingImport;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        web = new WebView(this);
        bar = new TabBar(this, key -> web.evaluateJavascript("window.glNavigate?.('" + key + "')", null));
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        root.addView(bar, new LinearLayout.LayoutParams(-1, -2));
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets space = insets.getInsets(WindowInsets.Type.systemBars() |
                    WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                view.setPadding(space.left, space.top, space.right, space.bottom);
                return WindowInsets.CONSUMED;
            });
            root.requestApplyInsets();
        }
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }
        setColors(false);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        web.setWebViewClient(new LocalContent());
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback,
                                                        FileChooserParams params) {
                if (pendingImport != null) pendingImport.onReceiveValue(null);
                pendingImport = callback;
                Intent open = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                open.addCategory(Intent.CATEGORY_OPENABLE);
                open.setType("*/*");
                open.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain"});
                try { startActivityForResult(open, IMPORT); }
                catch (ActivityNotFoundException e) {
                    pendingImport = null;
                    callback.onReceiveValue(null);
                    note("没有可用的文件选择器");
                }
                return true;
            }
        });
        web.addJavascriptInterface(new Host(), "GuanlanHost");
        web.loadUrl(Feeds.SITE + "index.html#live");
    }

    private void setColors(boolean dark) {
        int background = dark ? 0xff171d2a : 0xffffffff;
        root.setBackgroundColor(background);
        web.setBackgroundColor(dark ? 0xff0e121b : 0xfff3f5f9);
        if (Build.VERSION.SDK_INT >= 30) {
            int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) c.setSystemBarsAppearance(dark ? 0 : mask, mask);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(dark ? 0 :
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            getWindow().setStatusBarColor(background);
            getWindow().setNavigationBarColor(background);
        }
    }

    private final class LocalContent extends WebViewClient {
        private WebResourceResponse reply(String type, InputStream data, int status) {
            return new WebResourceResponse(type, type.startsWith("application/octet") ? null : "utf-8",
                status, status == 200 ? "OK" : "Unavailable",
                Collections.singletonMap("Cache-Control", "no-store"), data);
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            String address = req.getUrl().toString();
            if ("GET".equals(req.getMethod()) && address.startsWith(Feeds.SITE)) {
                String path = address.substring(Feeds.SITE.length()).split("#", 2)[0];
                try {
                    String type = Feeds.mime(path);
                    if (type != null) return reply(type, getAssets().open(path), 200);
                    if (path.startsWith("feed/") && !req.isForMainFrame()) {
                        byte[] data = Feeds.read(path);
                        return reply("application/octet-stream", new ByteArrayInputStream(data), 200);
                    }
                } catch (IOException ignored) {
                    return reply("text/plain", new ByteArrayInputStream(new byte[0]), 503);
                }
            }
            return reply("text/plain", new ByteArrayInputStream(new byte[0]), 404);
        }

        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
            String address = req.getUrl().toString();
            return !address.startsWith(Feeds.SITE + "index.html#") && !address.equals(Feeds.SITE + "index.html");
        }
    }

    public final class Host {
        @JavascriptInterface public void state(String tab, boolean dark, boolean hide) {
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                setColors(dark);
                bar.render(tab, dark, hide);
            });
        }

        @JavascriptInterface public void openLink(String url) {
            if (url == null || url.length() > 2048 || !url.startsWith("https://")) return;
            Uri uri = Uri.parse(url);
            if (uri.getHost() == null || uri.getUserInfo() != null) return;
            runOnUiThread(() -> {
                try { startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)); }
                catch (ActivityNotFoundException e) { note("请安装可打开链接的浏览器"); }
            });
        }

        @JavascriptInterface public void save(String name, String text) {
            if (name == null || text == null || name.length() > 96 || text.length() > 3*1024*1024
                || !name.matches("[^/\\\\\\p{Cntrl}]+\\.(csv|json)")) return;
            runOnUiThread(() -> {
                if (pendingExport != null || isFinishing() || isDestroyed()) return;
                pendingExport = text;
                Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                save.addCategory(Intent.CATEGORY_OPENABLE);
                save.setType(name.endsWith(".csv") ? "text/csv" : "application/json");
                save.putExtra(Intent.EXTRA_TITLE, name);
                try { startActivityForResult(save, EXPORT); }
                catch (ActivityNotFoundException e) {
                    pendingExport = null;
                    note("没有可用的文件选择器");
                }
            });
        }
    }

    @Override protected void onActivityResult(int req, int result, Intent data) {
        super.onActivityResult(req, result, data);
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (uri != null && !"content".equals(uri.getScheme())) uri = null;
        if (req == IMPORT && pendingImport != null) {
            pendingImport.onReceiveValue(uri == null ? null : new Uri[]{uri});
            pendingImport = null;
        } else if (req == EXPORT) {
            String text = pendingExport;
            pendingExport = null;
            final Uri file = uri;
            if (file == null || text == null) return;
            new Thread(() -> {
                try (OutputStream stream = getContentResolver().openOutputStream(file, "wt")) {
                    if (stream == null) throw new IOException("No file");
                    stream.write(text.getBytes(StandardCharsets.UTF_8));
                } catch (IOException | SecurityException e) {
                    runOnUiThread(() -> note("导出失败，请换一个保存位置"));
                    return;
                }
                runOnUiThread(() -> note("已保存"));
            }, "guanlan-export").start();
        }
    }

    private void note(String text) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show();
    }

    private void goBack() {
        web.evaluateJavascript("window.glBack?.() === true", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }

    @Override public void onBackPressed() { goBack(); }
    @Override protected void onPause() { web.onPause(); super.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }

    @Override protected void onDestroy() {
        if (pendingImport != null) pendingImport.onReceiveValue(null);
        web.removeJavascriptInterface("GuanlanHost");
        root.removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
