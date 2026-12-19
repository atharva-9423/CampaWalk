package com.campawalk.app

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Native Capacitor bridge connecting React UI to the background "Hey Campa"
 * wake-word Foreground Service and SYSTEM_ALERT_WINDOW floating mini overlay.
 */
@CapacitorPlugin(name = "CampaAssistant")
class CampaAssistantPlugin : Plugin() {

    @PluginMethod
    fun checkOverlayPermission(call: PluginCall) {
        val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(context)
        } else {
            true
        }
        val ret = JSObject()
        ret.put("granted", granted)
        call.resolve(ret)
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
    fun startWakeWord(call: PluginCall) {
        val apiBase = call.getString("apiBaseUrl") ?: ""
        val authToken = call.getString("idToken") ?: ""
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
        context.startService(intent)
        call.resolve()
    }

    @PluginMethod
    fun hideOverlay(call: PluginCall) {
        context.stopService(Intent(context, CampaOverlayService::class.java))
        call.resolve()
    }
}
