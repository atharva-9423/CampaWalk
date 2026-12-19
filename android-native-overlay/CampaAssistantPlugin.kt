package com.campawalk.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Native Capacitor bridge connecting React UI to:
 *   - Android Default Digital Assistant (`VoiceInteractionService` / `ASSIST` intent)
 *   - Background "Hey Campa" wake-word Foreground Service
 *   - Translucent floating assistant & live GPS voice guidance overlay
 */
@CapacitorPlugin(name = "CampaAssistant")
class CampaAssistantPlugin : Plugin() {

    @PluginMethod
    fun syncAuth(call: PluginCall) {
        val apiBase = call.getString("apiBaseUrl")
        val idToken = call.getString("idToken")
        val language = call.getString("language")
        CampaBackendClient.saveAuth(context, apiBase, idToken, language)
        call.resolve()
    }

    @PluginMethod
    fun setLanguage(call: PluginCall) {
        val language = call.getString("language")
        CampaBackendClient.saveLanguage(context, language)
        call.resolve(JSObject().apply { put("language", CampaBackendClient.getLanguage(context)) })
    }

    @PluginMethod
    fun getLanguage(call: PluginCall) {
        call.resolve(JSObject().apply { put("language", CampaBackendClient.getLanguage(context)) })
    }

    @PluginMethod
    fun isDefaultAssistant(call: PluginCall) {
        val assistant = Settings.Secure.getString(context.contentResolver, "assistant") ?: ""
        val voice = Settings.Secure.getString(context.contentResolver, "voice_interaction_service") ?: ""
        val isDefault = assistant.contains(context.packageName) || voice.contains(context.packageName)
        if (isDefault) {
            CampaBackendClient.markDefaultAssistantEverSet(context)
        }
        val everSet = isDefault || CampaBackendClient.wasDefaultAssistantEverSet(context)
        val ret = JSObject().apply {
            put("isDefault", isDefault)
            put("everSet", everSet)
        }
        call.resolve(ret)
    }

    @PluginMethod
    fun openDefaultAssistantSettings(call: PluginCall) {
        val candidates = listOf(
            Intent(Settings.ACTION_VOICE_INPUT_SETTINGS),
            Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS),
            Intent(Settings.ACTION_SETTINGS)
        )
        for (intent in candidates) {
            try {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(intent)
                call.resolve()
                return
            } catch (_: Exception) {
            }
        }
        call.reject("Could not open Android Default Assistant settings.")
    }

    @PluginMethod
    fun requestAssistantPermissions(call: PluginCall) {
        val perms = mutableListOf(
            Manifest.permission.RECORD_AUDIO,
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        val missing = perms.filter {
            ContextCompat.checkSelfPermission(context, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isEmpty()) {
            call.resolve(JSObject().apply { put("granted", true) })
            return
        }
        activity?.let { act ->
            ActivityCompat.requestPermissions(act, missing.toTypedArray(), 9202)
        }
        call.resolve(JSObject().apply { put("granted", false); put("requested", true) })
    }

    @PluginMethod
    fun checkPermissionsStatus(call: PluginCall) {
        val mic = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        val loc = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val overlay = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) Settings.canDrawOverlays(context) else true
        val ret = JSObject().apply {
            put("microphone", mic)
            put("location", loc)
            put("overlay", overlay)
        }
        call.resolve(ret)
    }

    @PluginMethod
    fun checkOverlayPermission(call: PluginCall) {
        val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(context)
        } else {
            true
        }
        call.resolve(JSObject().apply { put("granted", granted) })
    }

    @PluginMethod
    fun requestOverlayPermission(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:${context.packageName}")
            )
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
        }
        call.resolve()
    }

    @PluginMethod
    fun launchAssistantNow(call: PluginCall) {
        val apiBase = call.getString("apiBaseUrl")
        val idToken = call.getString("idToken")
        val language = call.getString("language")
        CampaBackendClient.saveAuth(context, apiBase, idToken, language)
        val intent = Intent(context, CampaAssistantActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            putExtra(CampaAssistantActivity.EXTRA_AUTO_LISTEN, true)
        }
        context.startActivity(intent)
        call.resolve()
    }

    @PluginMethod
    fun startWakeWord(call: PluginCall) {
        val apiBase = call.getString("apiBaseUrl") ?: ""
        val authToken = call.getString("idToken") ?: ""
        val language = call.getString("language")
        CampaBackendClient.saveAuth(context, apiBase, authToken, language)

        val micGranted = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (!micGranted) {
            call.reject("Microphone permission is required before starting 'Hey Campa' wake word.")
            return
        }

        val intent = Intent(context, CampaWakeService::class.java).apply {
            action = CampaWakeService.ACTION_START
            putExtra("apiBaseUrl", apiBase)
            putExtra("idToken", authToken)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(intent)
        } else {
            context.startService(intent)
        }
        call.resolve()
    }

    @PluginMethod
    fun stopWakeWord(call: PluginCall) {
        context.stopService(Intent(context, CampaWakeService::class.java))
        context.stopService(Intent(context, CampaOverlayService::class.java))
        call.resolve()
    }

    @PluginMethod
    fun showOverlay(call: PluginCall) {
        val message = call.getString("message") ?: "Hey Campa is listening..."
        val intent = Intent(context, CampaOverlayService::class.java).apply {
            putExtra("message", message)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(intent)
        } else {
            context.startService(intent)
        }
        call.resolve()
    }

    @PluginMethod
    fun hideOverlay(call: PluginCall) {
        context.stopService(Intent(context, CampaOverlayService::class.java))
        call.resolve()
    }
}
