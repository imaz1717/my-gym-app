package com.imaz.gymcoach;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.provider.DocumentsContract;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity implements SensorEventListener {
    private static final int REQ_CAMERA = 101;
    private static final int REQ_GALLERY = 102;
    private static final int REQ_OPEN = 103;
    private static final int REQ_TREE = 104;
    private static final int REQ_PERM = 201;
    private static final int REQ_HC = 202;

    private WebView web;
    private SensorManager sensors;
    private Sensor stepSensor;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private String pendingId;
    private Uri cameraUri;
    private long lastNotify = 0;

    public static boolean hasStepPermission(Context c) {
        return c.checkSelfPermission(Manifest.permission.ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(0xFF0D1110);
        getWindow().setNavigationBarColor(0xFF0F1513);

        web = new WebView(this);
        web.setBackgroundColor(0xFF0D1110);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setTextZoom(100);
        web.setWebViewClient(new WebViewClient());
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new Bridge(), "Native");
        WebView.setWebContentsDebuggingEnabled(true);
        setContentView(web);
        web.loadUrl("file:///android_asset/www/index.html");

        sensors = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        stepSensor = sensors == null ? null : sensors.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);

        final SharedPreferences sp = getSharedPreferences("app", MODE_PRIVATE);
        if (hasStepPermission(this)) StepJobService.schedule(this);
        // Prefer Health Connect (same numbers as the Pixel health app). Fall back to the raw step sensor.
        pool.execute(() -> {
            boolean hcAvail = false, hcOk = false;
            try { hcAvail = HealthSteps.isAvailable(this); hcOk = hcAvail && HealthSteps.hasPermission(this); } catch (Throwable ignored) { }
            final boolean avail = hcAvail, ok = hcOk;
            runOnUiThread(() -> {
                if (avail && !ok && !sp.getBoolean("askedHC", false)) {
                    sp.edit().putBoolean("askedHC", true).apply();
                    launchHealthPermission();
                } else if (!avail && stepSensor != null && !hasStepPermission(this) && !sp.getBoolean("askedSteps", false)) {
                    sp.edit().putBoolean("askedSteps", true).apply();
                    requestPermissions(new String[]{Manifest.permission.ACTIVITY_RECOGNITION}, REQ_PERM);
                }
            });
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        startSteps();
        refreshHealth();
        js("window.onNativeResume && window.onNativeResume()");
    }

    // ---------- Health Connect ----------
    private void launchHealthPermission() {
        String why;
        try {
            startActivityForResult(HealthSteps.permissionIntent(this), REQ_HC);
            return;
        } catch (Throwable e) {
            why = e.getClass().getSimpleName() + ": " + e.getMessage();
            android.util.Log.e("GymCoach", "Health Connect permission request failed", e);
        }
        // Fallback: open GymCoach's page inside Health Connect so Steps can be switched on by hand.
        String[] actions = {"android.health.connect.action.MANAGE_HEALTH_PERMISSIONS", "android.health.connect.action.HEALTH_HOME_SETTINGS", "androidx.health.ACTION_HEALTH_CONNECT_SETTINGS"};
        for (String a : actions) {
            try {
                Intent i = new Intent(a);
                if (a.endsWith("MANAGE_HEALTH_PERMISSIONS")) i.putExtra(Intent.EXTRA_PACKAGE_NAME, getPackageName());
                startActivity(i);
                Toast.makeText(this, "Turn on Steps for GymCoach, then come back", Toast.LENGTH_LONG).show();
                return;
            } catch (Throwable ignored) { }
        }
        Toast.makeText(this, "Couldn't open Health Connect (" + why + ")", Toast.LENGTH_LONG).show();
    }

    /** Reads the last 30 days of steps from Health Connect into a local cache, then tells the page. */
    private void refreshHealth() {
        pool.execute(() -> {
            SharedPreferences sp = getSharedPreferences("steps", MODE_PRIVATE);
            String status;
            try {
                int st = HealthSteps.sdkStatus(this);
                if (st == 3) {
                    if (HealthSteps.hasPermission(this)) {
                        JSONObject days = HealthSteps.readDays(this, 30);
                        sp.edit().putString("hcDays", days.toString()).apply();
                        status = "granted";
                    } else status = "available";
                } else status = st == 2 ? "update" : "unsupported";
            } catch (Throwable e) {
                status = sp.getString("hcStatus", "unsupported");
            }
            sp.edit().putString("hcStatus", status).apply();
            js("window.onNativeResume && window.onNativeResume()");
        });
    }

    private String stepsJson() {
        try {
            JSONObject base = new JSONObject(StepStore.json(getApplicationContext(), stepSensor != null, hasStepPermission(this)));
            SharedPreferences sp = getSharedPreferences("steps", MODE_PRIVATE);
            String status = sp.getString("hcStatus", "unsupported");
            base.put("hc", status);
            if ("granted".equals(status)) {
                JSONObject days = base.getJSONObject("days");
                JSONObject hc = new JSONObject(sp.getString("hcDays", "{}"));
                Iterator<String> it = hc.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    long v = hc.optLong(k, 0);
                    if (v > 0 || !days.has(k)) days.put(k, v);
                }
                base.put("available", true);
                base.put("granted", true);
                base.put("source", "hc");
            } else {
                base.put("source", "sensor");
            }
            return base.toString();
        } catch (Exception e) {
            return StepStore.json(getApplicationContext(), stepSensor != null, hasStepPermission(this));
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (sensors != null) sensors.unregisterListener(this);
    }

    private void startSteps() {
        if (sensors != null && stepSensor != null && hasStepPermission(this)) {
            sensors.registerListener(this, stepSensor, SensorManager.SENSOR_DELAY_UI);
        }
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        StepStore.record(getApplicationContext(), event.values[0]);
        long now = System.currentTimeMillis();
        if (now - lastNotify > 20000) {
            lastNotify = now;
            js("window.onNativeResume && window.onNativeResume()");
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) { }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_PERM && hasStepPermission(this)) {
            StepJobService.schedule(this);
            startSteps();
        }
        js("window.onNativeResume && window.onNativeResume()");
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("(window.appBack && window.appBack()) ? 'yes' : 'no'", value -> {
            if (value == null || !value.contains("yes")) super.onBackPressed();
        });
    }

    // ---------- JS helpers ----------
    private void js(final String code) {
        runOnUiThread(() -> { if (web != null) web.evaluateJavascript(code, null); });
    }

    private void reply(String id, boolean ok, String data) {
        if (id == null) return;
        js("window.__native(" + JSONObject.quote(id) + "," + ok + "," + JSONObject.quote(data == null ? "" : data) + ")");
    }

    // ---------- activity results ----------
    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_HC) {
            boolean ok = false;
            try { ok = HealthSteps.grantedFromResult(resultCode, data); } catch (Throwable ignored) { }
            if (!ok && stepSensor != null && !hasStepPermission(this)) {
                requestPermissions(new String[]{Manifest.permission.ACTIVITY_RECOGNITION}, REQ_PERM);
            }
            refreshHealth();
            return;
        }
        final String id = pendingId;
        pendingId = null;
        if (resultCode != RESULT_OK) {
            if (requestCode == REQ_CAMERA && cameraUri != null) {
                try { getContentResolver().delete(cameraUri, null, null); } catch (Exception ignored) { }
            }
            reply(id, false, "cancelled");
            return;
        }
        if (requestCode == REQ_CAMERA || requestCode == REQ_GALLERY) {
            final Uri uri = requestCode == REQ_CAMERA ? cameraUri : (data == null ? null : data.getData());
            final boolean deleteAfter = requestCode == REQ_CAMERA;
            if (uri == null) { reply(id, false, "No image"); return; }
            pool.execute(() -> {
                try {
                    String big = encodeImage(uri, 1024, 80);
                    String thumb = encodeImage(uri, 240, 70);
                    JSONObject o = new JSONObject();
                    o.put("b64", big);
                    o.put("thumb", thumb);
                    reply(id, true, o.toString());
                } catch (Exception e) {
                    reply(id, false, "Could not read photo: " + e.getMessage());
                } finally {
                    if (deleteAfter) {
                        try { getContentResolver().delete(uri, null, null); } catch (Exception ignored) { }
                    }
                }
            });
        } else if (requestCode == REQ_TREE) {
            final Uri tree = data == null ? null : data.getData();
            if (tree == null) { reply(id, false, "No folder"); return; }
            try {
                getContentResolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                getSharedPreferences("app", MODE_PRIVATE).edit().putString("backupTree", tree.toString()).apply();
                reply(id, true, folderName(tree));
            } catch (Exception e) {
                reply(id, false, "Can't use that folder: " + e.getMessage());
            }
        } else if (requestCode == REQ_OPEN) {
            final Uri uri = data == null ? null : data.getData();
            if (uri == null) { reply(id, false, "No file"); return; }
            pool.execute(() -> {
                try (InputStream in = getContentResolver().openInputStream(uri)) {
                    reply(id, true, readAll(in));
                } catch (Exception e) {
                    reply(id, false, "Could not read file: " + e.getMessage());
                }
            });
        }
    }

    private String encodeImage(Uri uri, int maxSide, int quality) throws Exception {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        try (InputStream in = getContentResolver().openInputStream(uri)) { BitmapFactory.decodeStream(in, null, bounds); }
        int sample = 1;
        while (Math.max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide) sample *= 2;
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inSampleSize = sample;
        Bitmap bmp;
        try (InputStream in = getContentResolver().openInputStream(uri)) { bmp = BitmapFactory.decodeStream(in, null, opts); }
        if (bmp == null) throw new Exception("unsupported image");
        int rotation = 0;
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            ExifInterface exif = new ExifInterface(in);
            int o = exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
            if (o == ExifInterface.ORIENTATION_ROTATE_90) rotation = 90;
            else if (o == ExifInterface.ORIENTATION_ROTATE_180) rotation = 180;
            else if (o == ExifInterface.ORIENTATION_ROTATE_270) rotation = 270;
        } catch (Exception ignored) { }
        float scale = Math.min(1f, (float) maxSide / Math.max(bmp.getWidth(), bmp.getHeight()));
        Matrix m = new Matrix();
        m.postScale(scale, scale);
        if (rotation != 0) m.postRotate(rotation);
        Bitmap out = Bitmap.createBitmap(bmp, 0, 0, bmp.getWidth(), bmp.getHeight(), m, true);
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        out.compress(Bitmap.CompressFormat.JPEG, quality, bos);
        if (out != bmp) out.recycle();
        bmp.recycle();
        return Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
    }

    // ---------- auto-backup into a folder the user picked (survives uninstall) ----------
    private static String folderName(Uri tree) {
        String id = DocumentsContract.getTreeDocumentId(tree);   // e.g. "primary:Documents/GymCoach"
        int c = id.indexOf(':');
        String path = c >= 0 ? id.substring(c + 1) : id;
        return path.isEmpty() ? "Phone storage" : path;
    }

    /** Finds a file by name directly inside the picked folder, or creates it. */
    private Uri findOrCreate(Uri tree, String name) throws Exception {
        String parentId = DocumentsContract.getTreeDocumentId(tree);
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId);
        try (Cursor c = getContentResolver().query(children,
                new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME}, null, null, null)) {
            while (c != null && c.moveToNext()) {
                if (name.equals(c.getString(1))) return DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0));
            }
        }
        Uri parent = DocumentsContract.buildDocumentUriUsingTree(tree, parentId);
        Uri created = DocumentsContract.createDocument(getContentResolver(), parent, "application/json", name);
        if (created == null) throw new Exception("could not create " + name);
        return created;
    }

    private void writeText(Uri doc, String text) throws Exception {
        try (OutputStream os = getContentResolver().openOutputStream(doc, "wt")) {
            if (os == null) throw new Exception("could not write");
            os.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }

    /** Keeps only the newest [keep] weekly copies. */
    private void pruneWeekly(Uri tree, int keep) {
        try {
            String parentId = DocumentsContract.getTreeDocumentId(tree);
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId);
            java.util.TreeMap<String, String> weekly = new java.util.TreeMap<>();
            try (Cursor c = getContentResolver().query(children,
                    new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME}, null, null, null)) {
                while (c != null && c.moveToNext()) {
                    String n = c.getString(1);
                    if (n != null && n.startsWith("GymCoach-week-")) weekly.put(n, c.getString(0));
                }
            }
            while (weekly.size() > keep) {
                String first = weekly.firstKey();
                DocumentsContract.deleteDocument(getContentResolver(), DocumentsContract.buildDocumentUriUsingTree(tree, weekly.remove(first)));
            }
        } catch (Exception ignored) { }
    }

    private static String readAll(InputStream in) throws Exception {
        StringBuilder sb = new StringBuilder();
        BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        char[] buf = new char[8192];
        int n;
        while ((n = r.read(buf)) > 0) sb.append(buf, 0, n);
        return sb.toString();
    }

    // ---------- the bridge exposed to JavaScript as window.Native ----------
    private class Bridge {
        @JavascriptInterface
        public String getSteps() {
            return stepsJson();
        }

        @JavascriptInterface
        public void requestHealthConnect() {
            runOnUiThread(() -> {
                String st = getSharedPreferences("steps", MODE_PRIVATE).getString("hcStatus", "");
                if ("update".equals(st)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.apps.healthdata&url=healthconnect%3A%2F%2Fonboarding")));
                    } catch (Exception e) {
                        Toast.makeText(MainActivity.this, "Install Health Connect from the Play Store", Toast.LENGTH_LONG).show();
                    }
                } else {
                    launchHealthPermission();
                }
            });
        }

        @JavascriptInterface
        public void requestStepPermission() {
            runOnUiThread(() -> {
                if (hasStepPermission(MainActivity.this)) return;
                if (shouldShowRequestPermissionRationale(Manifest.permission.ACTIVITY_RECOGNITION)
                        || !getSharedPreferences("app", MODE_PRIVATE).getBoolean("deniedTwice", false)) {
                    getSharedPreferences("app", MODE_PRIVATE).edit().putBoolean("deniedTwice", true).apply();
                    requestPermissions(new String[]{Manifest.permission.ACTIVITY_RECOGNITION}, REQ_PERM);
                } else {
                    Intent i = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.fromParts("package", getPackageName(), null));
                    startActivity(i);
                    Toast.makeText(MainActivity.this, "Permissions → Physical activity → Allow", Toast.LENGTH_LONG).show();
                }
            });
        }

        @JavascriptInterface
        public void vibrate() {
            Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null) v.vibrate(VibrationEffect.createOneShot(400, VibrationEffect.DEFAULT_AMPLITUDE));
        }

        @JavascriptInterface
        public void http(final String id, final String method, final String url, final String headersJson, final String body) {
            pool.execute(() -> {
                HttpURLConnection c = null;
                try {
                    c = (HttpURLConnection) new URL(url).openConnection();
                    c.setRequestMethod(method);
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(120000);
                    JSONObject h = new JSONObject(headersJson == null || headersJson.isEmpty() ? "{}" : headersJson);
                    Iterator<String> it = h.keys();
                    while (it.hasNext()) { String k = it.next(); c.setRequestProperty(k, h.getString(k)); }
                    if (body != null && !body.isEmpty()) {
                        c.setDoOutput(true);
                        try (OutputStream os = c.getOutputStream()) { os.write(body.getBytes(StandardCharsets.UTF_8)); }
                    }
                    int status = c.getResponseCode();
                    InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                    String text = in == null ? "" : readAll(in);
                    JSONObject o = new JSONObject();
                    o.put("status", status);
                    o.put("body", text);
                    reply(id, true, o.toString());
                } catch (Exception e) {
                    reply(id, false, "Network error: " + e.getMessage());
                } finally {
                    if (c != null) c.disconnect();
                }
            });
        }

        @JavascriptInterface
        public void pickImage(final String id, final String mode) {
            runOnUiThread(() -> {
                pendingId = id;
                try {
                    if ("camera".equals(mode)) {
                        ContentValues v = new ContentValues();
                        v.put(MediaStore.Images.Media.DISPLAY_NAME, "meal_" + System.currentTimeMillis() + ".jpg");
                        v.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                        v.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/GymCoach");
                        cameraUri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                        Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                        i.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
                        i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        startActivityForResult(i, REQ_CAMERA);
                    } else {
                        Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                        i.setType("image/*");
                        i.addCategory(Intent.CATEGORY_OPENABLE);
                        startActivityForResult(Intent.createChooser(i, "Choose meal photo"), REQ_GALLERY);
                    }
                } catch (ActivityNotFoundException e) {
                    pendingId = null;
                    reply(id, false, "No camera/gallery app found");
                } catch (Exception e) {
                    pendingId = null;
                    reply(id, false, e.getMessage());
                }
            });
        }

        @JavascriptInterface
        public void saveFile(final String id, final String name, final String content) {
            pool.execute(() -> {
                try {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                    v.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
                    v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    if (uri == null) throw new Exception("could not create file");
                    try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                        os.write(content.getBytes(StandardCharsets.UTF_8));
                    }
                    reply(id, true, "ok");
                } catch (Exception e) {
                    reply(id, false, "Backup failed: " + e.getMessage());
                }
            });
        }

        @JavascriptInterface
        public void openFile(final String id) {
            runOnUiThread(() -> {
                pendingId = id;
                try {
                    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("*/*");
                    startActivityForResult(i, REQ_OPEN);
                } catch (Exception e) {
                    pendingId = null;
                    reply(id, false, e.getMessage());
                }
            });
        }

        @JavascriptInterface
        public void pickBackupFolder(final String id) {
            runOnUiThread(() -> {
                pendingId = id;
                try {
                    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                            | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
                    startActivityForResult(i, REQ_TREE);
                    Toast.makeText(MainActivity.this, "Pick or create a folder, e.g. Documents/GymCoach, then tap Use this folder", Toast.LENGTH_LONG).show();
                } catch (Exception e) {
                    pendingId = null;
                    reply(id, false, e.getMessage());
                }
            });
        }

        @JavascriptInterface
        public void autoBackup(final String id, final String content) {
            pool.execute(() -> {
                String t = getSharedPreferences("app", MODE_PRIVATE).getString("backupTree", null);
                if (t == null) { reply(id, false, "No backup folder chosen"); return; }
                Uri tree = Uri.parse(t);
                try {
                    writeText(findOrCreate(tree, "GymCoach-backup.json"), content);
                    java.util.Calendar cal = java.util.Calendar.getInstance();
                    String week = String.format(java.util.Locale.US, "GymCoach-week-%d-%02d.json", cal.get(java.util.Calendar.YEAR), cal.get(java.util.Calendar.WEEK_OF_YEAR));
                    writeText(findOrCreate(tree, week), content);
                    pruneWeekly(tree, 4);
                    reply(id, true, "ok");
                } catch (SecurityException e) {
                    getSharedPreferences("app", MODE_PRIVATE).edit().remove("backupTree").apply();
                    reply(id, false, "Backup folder access was lost, choose the folder again");
                } catch (Exception e) {
                    reply(id, false, "Backup failed: " + e.getMessage());
                }
            });
        }

        @JavascriptInterface
        public String version() {
            return BuildConfig.VERSION_NAME;
        }
    }

    @Override
    protected void onDestroy() {
        pool.shutdown();
        super.onDestroy();
    }
}
