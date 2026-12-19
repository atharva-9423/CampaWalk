package com.campawalk.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.util.Log
import java.util.Locale

/**
 * Background Android 14+ Foreground Microphone Service for "Hey Campa" wake-word triggering.
 *
 * Production upgrade path:
 * - Swap the continuous Android SpeechRecognizer loop below with an offline Vosk
 *   small-en-in grammar model (`["hey campa", "[unk]"]`) or Picovoice Porcupine `.ppn`
 *   model for ultra-low battery always-on wake-word spotting.
 */
class CampaWakeService : Service(), TextToSpeech.OnInitListener {

    companion object {
        const val ACTION_START = "com.campawalk.app.START_WAKE"
        private const val TAG = "CampaWakeService"
        private const val CHANNEL_ID = "campa_wake_channel"
    }

    private var recognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private var isActive = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        tts = TextToSpeech(this, this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForegroundNotification()
        if (!isActive) {
            isActive = true
            mainHandler.post { startListeningLoop() }
        }
        return START_STICKY
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            tts?.language = Locale("en", "IN")
        }
    }

    private fun startForegroundNotification() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val mgr = getSystemService(NotificationManager::class.java)
            mgr?.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID,
                    "Hey Campa Wake Word",
                    NotificationManager.IMPORTANCE_LOW
                )
            )
            val note = Notification.Builder(this, CHANNEL_ID)
                .setContentTitle("CAMPA WALK is listening")
                .setContentText("Say \"Hey Campa\" for hands-free route & hazard alerts.")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setOngoing(true)
                .build()
            startForeground(4101, note)
        }
    }

    private fun startListeningLoop() {
        if (!isActive || !SpeechRecognizer.isRecognitionAvailable(this)) return

        recognizer?.destroy()
        recognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onPartialResults(partialResults: Bundle?) {}
                override fun onEvent(eventType: Int, params: Bundle?) {}

                override fun onError(error: Int) {
                    if (isActive) {
                        mainHandler.postDelayed({ startListeningLoop() }, 900)
                    }
                }

                override fun onResults(results: Bundle?) {
                    val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    val heard = matches?.firstOrNull()?.lowercase(Locale.ROOT) ?: ""
                    Log.d(TAG, "Heard: $heard")
                    if (heard.contains("hey campa") || heard.contains("ok campa")) {
                        showOverlayAndAcknowledge(heard)
                    }
                    if (isActive) {
                        mainHandler.postDelayed({ startListeningLoop() }, 400)
                    }
                }
            })
        }

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN")
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        }
        recognizer?.startListening(intent)
    }

    private fun showOverlayAndAcknowledge(command: String) {
        val overlayIntent = Intent(this, CampaOverlayService::class.java).apply {
            putExtra("message", "Heard: \"$command\"\nOpening CAMPA WALK guidance...")
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(overlayIntent)
        } else {
            startService(overlayIntent)
        }
        tts?.speak("I'm listening. Keep your eyes on the road.", TextToSpeech.QUEUE_FLUSH, null, "campa_ack")
    }

    override fun onDestroy() {
        isActive = false
        mainHandler.removeCallbacksAndMessages(null)
        recognizer?.destroy()
        tts?.shutdown()
        super.onDestroy()
    }
}
