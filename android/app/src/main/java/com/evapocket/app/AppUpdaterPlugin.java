package com.evapocket.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String TAG = "AppUpdaterPlugin";

    @PluginMethod
    public void canRequestPackageInstalls(PluginCall call) {
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            boolean canInstall = getContext().getPackageManager().canRequestPackageInstalls();
            ret.put("canInstall", canInstall);
        } else {
            ret.put("canInstall", true);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
                call.resolve();
            } else {
                call.resolve();
            }
        } catch (Exception e) {
            Log.e(TAG, "Error opening settings", e);
            call.reject("Error al abrir ajustes de instalación: " + e.getMessage());
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String apkUrl = call.getString("url");
        if (apkUrl == null || apkUrl.trim().isEmpty()) {
            call.reject("URL del APK no proporcionada");
            return;
        }

        // Ejecutar en hilo de fondo para no bloquear la UI
        new Thread(() -> {
            HttpURLConnection connection = null;
            InputStream input = null;
            OutputStream output = null;
            try {
                // Notificar inicio
                notifyProgress(0, 0, "Descargando actualización...");

                URL url = new URL(apkUrl.trim());
                int redirectCount = 0;
                while (redirectCount < 5) {
                    connection = (HttpURLConnection) url.openConnection();
                    connection.setInstanceFollowRedirects(true);
                    connection.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android " + Build.VERSION.RELEASE + "; EvaPocket)");
                    connection.setConnectTimeout(15000);
                    connection.setReadTimeout(30000);
                    connection.connect();

                    int responseCode = connection.getResponseCode();
                    if (responseCode == HttpURLConnection.HTTP_MOVED_PERM ||
                        responseCode == HttpURLConnection.HTTP_MOVED_TEMP ||
                        responseCode == 307 || responseCode == 308) {
                        String newLocation = connection.getHeaderField("Location");
                        connection.disconnect();
                        if (newLocation == null || newLocation.isEmpty()) {
                            throw new Exception("Redirección HTTP sin cabecera Location");
                        }
                        url = new URL(newLocation);
                        redirectCount++;
                        continue;
                    }

                    if (responseCode != HttpURLConnection.HTTP_OK) {
                        throw new Exception("Servidor devolvió código HTTP " + responseCode);
                    }
                    break;
                }

                int fileLength = connection.getContentLength();
                input = new BufferedInputStream(connection.getInputStream());

                File cacheDir = getContext().getExternalCacheDir();
                if (cacheDir == null) {
                    cacheDir = getContext().getCacheDir();
                }
                File apkFile = new File(cacheDir, "evapocket-update.apk");
                if (apkFile.exists()) {
                    apkFile.delete();
                }

                output = new FileOutputStream(apkFile);
                byte[] data = new byte[8192];
                long total = 0;
                int count;
                long lastProgressTime = 0;

                while ((count = input.read(data)) != -1) {
                    total += count;
                    output.write(data, 0, count);

                    long now = System.currentTimeMillis();
                    if (now - lastProgressTime > 200 && fileLength > 0) {
                        lastProgressTime = now;
                        int percent = (int) (total * 100 / fileLength);
                        notifyProgress(percent, (int) total, "Descargando... " + percent + "%");
                    }
                }

                output.flush();
                output.close();
                output = null;
                input.close();
                input = null;

                notifyProgress(100, (int) total, "Descarga completada. Iniciando instalador...");

                // Lanzar instalador
                launchInstaller(apkFile, call);

            } catch (Exception e) {
                Log.e(TAG, "Error descargando o instalando APK", e);
                new Handler(Looper.getMainLooper()).post(() -> {
                    call.reject("Error durante la actualización: " + e.getMessage());
                });
            } finally {
                try {
                    if (output != null) output.close();
                    if (input != null) input.close();
                    if (connection != null) connection.disconnect();
                } catch (Exception ignored) {}
            }
        }).start();
    }

    private void notifyProgress(int percent, int downloadedBytes, String status) {
        JSObject event = new JSObject();
        event.put("percent", percent);
        event.put("downloadedBytes", downloadedBytes);
        event.put("status", status);
        notifyListeners("downloadProgress", event);
    }

    private void launchInstaller(File apkFile, PluginCall call) {
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                Context context = getContext();
                Uri apkUri = FileProvider.getUriForFile(
                        context,
                        context.getPackageName() + ".fileprovider",
                        apkFile
                );

                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

                context.startActivity(intent);

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("message", "Instalador iniciado");
                call.resolve(res);
            } catch (Exception e) {
                Log.e(TAG, "Error al lanzar intent de instalación", e);
                call.reject("Error al iniciar el instalador de Android: " + e.getMessage());
            }
        });
    }
}
