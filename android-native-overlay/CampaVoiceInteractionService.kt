package com.campawalk.app

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService
import android.service.voice.VoiceInteractionService
import android.speech.RecognitionService

/**
 * Registers CAMPA WALK as a real Android Default Digital Assistant app.
 *
 * Once the user picks CAMPA WALK in:
 *   Settings → Apps → Default apps → Digital assistant app
 * holding the Home button, Power button, or corner swipe triggers
 * `CampaVoiceInteractionSession.onShow()`, which launches the floating
 * `CampaAssistantActivity` hands-free co-pilot over any app.
 */
class CampaVoiceInteractionService : VoiceInteractionService()

class CampaVoiceInteractionSessionService : VoiceInteractionSessionService() {
    override fun onNewSession(args: Bundle?): VoiceInteractionSession {
        return CampaVoiceInteractionSession(this)
    }
}

class CampaVoiceInteractionSession(context: android.content.Context) : VoiceInteractionSession(context) {
    override fun onShow(args: Bundle?, showFlags: Int) {
        super.onShow(args, showFlags)
        val launch = Intent(context, CampaAssistantActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            putExtra(CampaAssistantActivity.EXTRA_AUTO_LISTEN, true)
        }
        context.startActivity(launch)
        hide()
    }
}

/**
 * Companion RecognitionService required by Android's `voice_interaction_service` metadata.
 */
class CampaRecognitionService : RecognitionService() {
    override fun onStartListening(recognizerIntent: Intent?, listener: Callback?) {
        // Primary listening runs directly via SpeechRecognizer inside CampaAssistantActivity / CampaWakeService
        listener?.error(android.speech.SpeechRecognizer.ERROR_CLIENT)
    }

    override fun onCancel(listener: Callback?) {}
    override fun onStopListening(listener: Callback?) {}
}
