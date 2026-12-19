# CAMPA WALK — "Hey Campa" Android APK & Floating Voice Assistant

This guide explains how **Hey Campa** works today (both live in the browser and wrapped as a real Android APK) and how to build the installable `.apk` for free without installing Android Studio locally.

## 1. What Works Right Now (Live Web + Backend)
- **Backend Voice Brain** (`POST /api/v1/assistant/query`):
  - Parses real road-safety commands: `"Take me home"`, `"Go to <place>"`, `"Any hazards ahead?"`, `"Help"`.
  - Saves/loads each student's **Home** location in Firebase RTDB (`GET / PUT /api/v1/assistant/home`).
  - Fetches **real OpenRouteService v2 turn-by-turn steps** (`instructions: true`).
  - Matches live **institution-verified hazards** (`VERIFIED` / `ACTION_ASSIGNED`) along the route and computes real GeoJSON `avoid_polygons` detours when available.
  - Rejects out-of-domain questions honestly and never invents fake turns or fake roadblocks.
- **In-App Hands-Free UI** (`CampaVoiceAssistant.jsx`):
  - Tap the **`Hey Campa`** floating button inside the Student Portal.
  - Supports **Speak** (Web Speech API STT + `speechSynthesis` TTS), **Wake Mode** (`"Hey Campa"` while tab is open), **Text fallback**, and live **GPS turn-by-turn + hazard proximity voice alerts** (`watchPosition`).

## 2. Native Android Overlay & Wake-Word Code (`android-native-overlay/`)
- `CampaAssistantPlugin.kt`: Capacitor plugin bridge (`checkOverlayPermission`, `requestOverlayPermission`, `startWakeWord`, `stopWakeWord`, `showOverlay`, `hideOverlay`).
- `CampaWakeService.kt`: Android 14+ `FOREGROUND_SERVICE_MICROPHONE` service listening for `"Hey Campa"` and acknowledging via Android `TextToSpeech`.
- `CampaOverlayService.kt`: draggable `SYSTEM_ALERT_WINDOW` floating mini pill drawn over other apps (styled in Cream Paper / Charcoal / Mustard Gold).
- `MainActivity.kt`: registers `CampaAssistantPlugin` with Capacitor's bridge.

## 3. Build the Android APK (Free via GitHub Actions)
Because JDK 17 and the Android SDK are not installed on this Windows machine, a ready-to-run cloud workflow is included at `.github/workflows/build-android-apk.yml`:
1. Commit and push this repo to GitHub (`atharva-9423/CampaWalk`).
2. Open **GitHub → Actions → Build CAMPA WALK Android APK → Run workflow**.
3. Enter your deployed HTTPS backend URL (e.g., your hosted FastAPI URL) and click **Run workflow**.
4. Once green, download the **`campawalk-hey-campa-debug-apk`** artifact and install `app-debug.apk` on your Android phone.

## 4. Required Android Permissions (On First Launch)
1. **Microphone (`RECORD_AUDIO`)** — for wake-word & voice queries.
2. **Display over other apps (`SYSTEM_ALERT_WINDOW`)** — enables the floating mini pill over Maps/other apps (one-time toggle in Android Settings).
3. **Precise Location (`ACCESS_FINE_LOCATION`)** — enables live turn & hazard distance cues.
4. **Notifications (`POST_NOTIFICATIONS`)** — required by Android 13+ for the foreground microphone service notification.

## 5. Honest Production Notes
- `CampaWakeService.kt` currently uses Android's `SpeechRecognizer` loop as a zero-key prototype. For **all-day low-battery offline wake-word detection**, swap that loop for:
  - **Vosk** (`en-in` small offline model with grammar `["hey campa", "[unk]"]`, free/open-source), or
  - **Picovoice Porcupine** (custom `"Hey Campa"` `.ppn` keyword file trained on Picovoice Console).
- Android does not allow third-party apps to replace Google Assistant's privileged hardware DSP hotword silently; a Foreground Service with persistent notification is the official supported path.
- **Safety:** Always position Campa as an **assistive audio aid** — keep eyes on the road and follow traffic laws.
