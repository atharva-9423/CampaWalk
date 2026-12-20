package com.campawalk.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.util.Log
import androidx.core.content.ContextCompat
import java.util.Locale

/**
 * Always-on Android 14+ Foreground Microphone Service for hands-free "Hey Campa" voice control.
 *
 * Two-stage flow:
 *   1. WAITING_FOR_WAKE: listens for "Hey Campa" (plus common STT variants like "hey camper/kampa").
 *      - Single-breath command ("Hey Campa take me to Wardha Road") executes immediately!
 *      - Wake-word only ("Hey Campa") opens the floating pill, asks "Yes? Where would you like to go?",
 *        and transitions to WAITING_FOR_COMMAND.
 *   2. WAITING_FOR_COMMAND: sends the spoken query + real GPS to `/api/v1/assistant/query`,
 *      speaks the answer aloud, and starts live GPS turn/hazard announcements in `CampaOverlayService`.
 *
 * Note on Android OS limits: true screen-off DSP hotword spotting requires OEM/system-signed apps.
 * This third-party APK uses a visible foreground microphone notification per Android 14+ rules.
 */
class CampaWakeService : Service(), TextToSpeech.OnInitListener {

    companion object {
        const val ACTION_START = "com.campawalk.app.START_WAKE"
        private const val TAG = "CampaWakeService"
        private const val CHANNEL_ID = "campa_wake_channel"
    }

    private enum class Mode { WAITING_FOR_WAKE, WAITING_FOR_COMMAND }

    private var recognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private var isActive = false
    private var mode = Mode.WAITING_FOR_WAKE
    private var handlingCommand = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        tts = TextToSpeech(this, this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Save fresh auth/URL/language when provided by Capacitor plugin
        val apiBase = intent?.getStringExtra("apiBaseUrl")
        val idToken = intent?.getStringExtra("idToken")
        val language = intent?.getStringExtra("language")
        CampaBackendClient.saveAuth(this, apiBase, idToken, language)

        // Android 14+ throws SecurityException if starting microphone FGS without RECORD_AUDIO
        val micGranted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        if (!micGranted) {
            Log.w(TAG, "RECORD_AUDIO not granted; stopping wake service cleanly.")
            stopSelf()
            return START_NOT_STICKY
        }

        startForegroundNotification()
        if (!isActive) {
            isActive = true
            mode = Mode.WAITING_FOR_WAKE
            mainHandler.post { startListeningLoop() }
        }
        return START_STICKY
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            tts?.language = Locale("en", "IN")
            ttsReady = true
        }
    }

    private fun speak(text: String) {
        if (text.isBlank()) return
        CampaBackendClient.speakWithElevenLabs(this, text) {
            if (ttsReady) {
                tts?.language = CampaBackendClient.getLocale(CampaBackendClient.getLanguage(this))
                tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "campa_wake_tts")
            }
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
                .setContentText("Say \"Hey Campa\" followed by your route or hazard question.")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setOngoing(true)
                .build()

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(4101, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(4101, note)
            }
        }
    }

    private fun scheduleRestart(delayMs: Long) {
        mainHandler.removeCallbacksAndMessages(null)
        if (!isActive || handlingCommand) return
        mainHandler.postDelayed({ startListeningLoop() }, delayMs)
    }

    private fun startListeningLoop() {
        if (!isActive || handlingCommand) return
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            Log.e(TAG, "SpeechRecognizer unavailable on this device.")
            stopSelf()
            return
        }

        try {
            recognizer?.destroy()
        } catch (_: Exception) {
        }

        recognizer = SpeechRecognizer.createSpeechRecognizer(this).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onEvent(eventType: Int, params: Bundle?) {}

                override fun onPartialResults(partialResults: Bundle?) {
                    if (mode == Mode.WAITING_FOR_WAKE) {
                        val partial = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: ""
                        if (CampaBackendClient.hasWakePhrase(partial)) {
                            updateOverlay("Listening... say your route or hazard question.")
                        }
                    }
                }

                override fun onError(error: Int) {
                    val delay = when (error) {
                        SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> 1500L
                        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> {
                            stopSelf()
                            return
                        }
                        else -> 800L
                    }
                    // If user timed out after saying only "Hey Campa", return to wake mode quietly
                    if (mode == Mode.WAITING_FOR_COMMAND &&
                        (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT)
                    ) {
                        mode = Mode.WAITING_FOR_WAKE
                    }
                    scheduleRestart(delay)
                }

                override fun onResults(results: Bundle?) {
                    val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    val heard = matches?.firstOrNull()?.trim() ?: ""
                    Log.d(TAG, "Mode=$mode Heard=\"$heard\"")

                    if (heard.isBlank()) {
                        scheduleRestart(500L)
                        return
                    }

                    if (mode == Mode.WAITING_FOR_WAKE) {
                        if (CampaBackendClient.hasWakePhrase(heard)) {
                            val inlineCmd = CampaBackendClient.stripWakePhrase(heard)
                            if (inlineCmd.length >= 3) {
                                executeVoiceCommand(inlineCmd)
                            } else {
                                // Wake-word only — acknowledge in active language & wait for command
                                val lang = CampaBackendClient.getLanguage(this@CampaWakeService)
                                val ask = CampaBackendClient.localized(
                                    lang,
                                    "Yes? Where would you like to go?",
                                    "जी बोलिए, कहाँ जाना है?",
                                    "हो बोला, कुठे जायचे आहे?"
                                )
                                mode = Mode.WAITING_FOR_COMMAND
                                updateOverlay(ask)
                                speak(ask)
                                scheduleRestart(1800L)
                            }
                        } else {
                            scheduleRestart(400L)
                        }
                    } else {
                        mode = Mode.WAITING_FOR_WAKE
                        val cleaned = if (CampaBackendClient.hasWakePhrase(heard)) {
                            CampaBackendClient.stripWakePhrase(heard).ifBlank { heard }
                        } else {
                            heard
                        }
                        executeVoiceCommand(cleaned)
                    }
                }
            })
        }

        val activeLang = CampaBackendClient.getLanguage(this)
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, activeLang)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, activeLang)
            putExtra(RecognizerIntent.EXTRA_ONLY_RETURN_LANGUAGE_PREFERENCE, false)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
        }
        try {
            recognizer?.startListening(intent)
        } catch (e: Exception) {
            Log.e(TAG, "startListening failed", e)
            scheduleRestart(1200L)
        }
    }

    private fun updateOverlay(message: String, destination: String = "", stepsJson: String = "", hazardsJson: String = "") {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            return
        }
        val overlayIntent = Intent(this, CampaOverlayService::class.java).apply {
            putExtra("message", message)
            if (destination.isNotBlank()) putExtra("destination", destination)
            if (stepsJson.isNotBlank()) putExtra("steps_json", stepsJson)
            if (hazardsJson.isNotBlank()) putExtra("hazards_json", hazardsJson)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(overlayIntent)
        } else {
            startService(overlayIntent)
        }
    }

    private fun executeVoiceCommand(command: String) {
        handlingCommand = true
        updateOverlay("Checking: \"$command\"...")

        CampaBackendClient.queryAssistant(this, command) { res ->
            if (res.hasRoute) {
                updateOverlay(
                    message = res.spokenReply,
                    destination = res.destinationLabel,
                    stepsJson = CampaBackendClient.stepsToJson(res.steps),
                    hazardsJson = CampaBackendClient.hazardsToJson(res.hazardsAhead)
                )
            } else {
                updateOverlay(res.spokenReply)
            }
            speak(res.spokenReply)
            handlingCommand = false
            // Pause briefly so TTS doesn't trigger the mic itself
            val waitMs = (res.spokenReply.length * 48L).coerceIn(2200L, 9000L)
            scheduleRestart(waitMs)
        }
    }

    override fun onDestroy() {
        isActive = false
        handlingCommand = false
        mainHandler.removeCallbacksAndMessages(null)
        recognizer?.destroy()
        tts?.shutdown()
        super.onDestroy()
    }
}
