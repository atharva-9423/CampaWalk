import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Home,
  Loader2,
  LocateFixed,
  Mic,
  MicOff,
  Navigation,
  Orbit,
  Send,
  Smartphone,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { auth } from '../services/firebase';
import { haversineMeters } from '../utils/formatters';
import { requestFastLocation } from '../utils/geolocation';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

async function getFreshIdToken() {
  try {
    if (auth?.currentUser) {
      return await auth.currentUser.getIdToken();
    }
  } catch {
    // ignore
  }
  return '';
}

function hasWakePhrase(text) {
  const lower = String(text || '').toLowerCase();
  return [
    'hey campa', 'ok campa', 'okay campa', 'hi campa',
    'hey camper', 'ok camper', 'hi camper',
    'hey kampa', 'ok kampa', 'hi kampa',
    'hey compass', 'a campa', 'hey campus',
    'हे कॅम्पा', 'हे कैंपा', 'अरे कैंपा', 'अरे कॅम्पा',
    'हॅलो कॅम्पा', 'हेलो कैंपा', 'ओके कैंपा', 'ओके कॅम्पा', 'हे चंपा',
  ].some((p) => lower.includes(p));
}

const LANG_STORAGE_KEY = 'cw_assistant_lang';
const LANG_OPTIONS = [
  { code: 'en-IN', label: 'English', short: 'EN', sample: 'Take me to Wardha Road' },
  { code: 'hi-IN', label: 'हिंदी', short: 'हिं', sample: 'मुझे वर्धा रोड ले चलो' },
  { code: 'mr-IN', label: 'मराठी', short: 'मरा', sample: 'मला वर्धा रोडला घेऊन जा' },
];

function getInitialLang() {
  try {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem(LANG_STORAGE_KEY) : '';
    if (saved === 'hi-IN' || saved === 'mr-IN' || saved === 'en-IN') return saved;
  } catch {
    // ignore
  }
  return 'en-IN';
}

function getDefaultGreeting(lang) {
  if (lang === 'hi-IN') {
    return 'Speak दबाएं या लिखें: "घर ले चलो", "मुझे वर्धा रोड ले चलो", या "आगे कोई खतरा है?"';
  }
  if (lang === 'mr-IN') {
    return 'Speak दाबा किंवा लिहा: "घरी घेऊन जा", "मला वर्धा रोडला घेऊन जा", किंवा "पुढे काही धोका आहे का?"';
  }
  return 'Tap Speak or type: "Take me home", "Go to Wardha Road", or "Any hazards ahead?"';
}

function pickVoiceForLang(lang) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  const prefix = lang.split('-')[0].toLowerCase();
  return (
    voices.find((v) => v.lang?.toLowerCase() === lang.toLowerCase()) ||
    voices.find((v) => v.lang?.toLowerCase().startsWith(prefix)) ||
    null
  );
}

let _activeAudio = null;
let _activeAudioUrl = '';

function stopActiveSpeech() {
  if (_activeAudio) {
    try {
      _activeAudio.pause();
    } catch {
      // ignore
    }
    _activeAudio = null;
  }
  if (_activeAudioUrl) {
    URL.revokeObjectURL(_activeAudioUrl);
    _activeAudioUrl = '';
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

function speakDeviceFallback(text, muted, lang = 'en-IN') {
  if (muted || typeof window === 'undefined' || !('speechSynthesis' in window) || !text) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.0;
    utter.pitch = 1.0;
    utter.lang = lang;
    const match = pickVoiceForLang(lang);
    if (match) utter.voice = match;
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech engine unavailability
  }
}

async function speakText(text, muted, lang = 'en-IN', onProviderStatus = null, onTtsError = null) {
  if (muted || !text) return;
  stopActiveSpeech();
  try {
    const blob = await api.synthesizeAssistantVoice({ text, language: lang });
    if (blob && blob.size > 256) {
      const url = URL.createObjectURL(blob);
      _activeAudioUrl = url;
      const audio = new Audio(url);
      _activeAudio = audio;
      audio.onended = () => {
        if (_activeAudioUrl === url) {
          URL.revokeObjectURL(url);
          _activeAudioUrl = '';
          _activeAudio = null;
        }
      };
      audio.onerror = () => {
        if (_activeAudioUrl === url) {
          URL.revokeObjectURL(url);
          _activeAudioUrl = '';
          _activeAudio = null;
        }
        onTtsError?.('Audio playback failed in browser; fell back to device voice.');
        speakDeviceFallback(text, muted, lang);
      };
      onProviderStatus?.('elevenlabs');
      onTtsError?.('');
      await audio.play();
      return;
    }
  } catch (err) {
    if (err?.status === 503) {
      onProviderStatus?.('fallback_unconfigured');
      onTtsError?.('ELEVENLABS_API_KEY is not set on this backend yet.');
    } else {
      onProviderStatus?.('fallback_error');
      onTtsError?.(err?.message || 'ElevenLabs TTS failed; using device voice.');
    }
  }
  speakDeviceFallback(text, muted, lang);
}

function getNativeCampaPlugin() {
  if (typeof window === 'undefined') return null;
  return window.Capacitor?.Plugins?.CampaAssistant || null;
}

export function CampaVoiceAssistant({ embedded = false, syncOnly = false } = {}) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(embedded);
  const [listening, setListening] = useState(false);
  const [wakeMode, setWakeMode] = useState(false);
  const [muted, setMuted] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [textInput, setTextInput] = useState('');
  const [language, setLanguage] = useState(getInitialLang);
  const [reply, setReply] = useState(() => getDefaultGreeting(getInitialLang()));
  const [activeRoute, setActiveRoute] = useState(null);
  const [steps, setSteps] = useState([]);
  const [hazardsAhead, setHazardsAhead] = useState([]);
  const [matchedPanorama, setMatchedPanorama] = useState(null);
  const [home, setHome] = useState(null);
  const [homeLabelInput, setHomeLabelInput] = useState('');
  const [savingHome, setSavingHome] = useState(false);
  const [nativeWakeActive, setNativeWakeActive] = useState(false);
  const [isDefaultAssistant, setIsDefaultAssistant] = useState(false);
  const [permStatus, setPermStatus] = useState({ microphone: null, location: null, overlay: null });
  const [voiceProvider, setVoiceProvider] = useState('checking'); // 'elevenlabs' | 'fallback_unconfigured' | 'fallback_error' | 'checking'
  const [ttsErrorNote, setTtsErrorNote] = useState('');
  const [statusNote, setStatusNote] = useState('');

  const recRef = useRef(null);
  const preWarnedStepsRef = useRef(new Set());
  const spokenStepsRef = useRef(new Set());
  const spokenHazardsRef = useRef(new Set());
  const currentStepIdxRef = useRef(0);
  const nativePlugin = getNativeCampaPlugin();
  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

  // Sync Firebase ID token + Render backend URL to native Android SharedPreferences
  // so holding Power/Home or saying "Hey Campa" works even when the app UI is closed.
  const syncNativeAuth = useCallback(async (overrideLang = null) => {
    if (!nativePlugin) return '';
    const token = await getFreshIdToken();
    const activeLang = overrideLang || language;
    try {
      await nativePlugin.syncAuth({ apiBaseUrl: API_BASE, idToken: token, language: activeLang });
    } catch {
      // ignore
    }
    try {
      const def = await nativePlugin.isDefaultAssistant();
      setIsDefaultAssistant(Boolean(def?.isDefault));
    } catch {
      // ignore
    }
    try {
      const perms = await nativePlugin.checkPermissionsStatus();
      if (perms) {
        setPermStatus({
          microphone: Boolean(perms.microphone),
          location: Boolean(perms.location),
          overlay: Boolean(perms.overlay),
        });
      }
    } catch {
      // ignore
    }
    return token;
  }, [nativePlugin, language]);

  const handleLanguageChange = useCallback(
    async (nextLang) => {
      setLanguage(nextLang);
      setReply(getDefaultGreeting(nextLang));
      try {
        window.localStorage.setItem(LANG_STORAGE_KEY, nextLang);
      } catch {
        // ignore
      }
      if (nativePlugin) {
        try {
          await nativePlugin.setLanguage({ language: nextLang });
        } catch {
          // ignore
        }
        syncNativeAuth(nextLang);
      }
      const label = LANG_OPTIONS.find((o) => o.code === nextLang)?.label || nextLang;
      setStatusNote(`Voice assistant language set to ${label}.`);
    },
    [nativePlugin, syncNativeAuth]
  );

  useEffect(() => {
    if (!nativePlugin) return undefined;
    syncNativeAuth();
    // Re-check immediately when returning from Android Default Assistant Settings
    const onFocus = () => syncNativeAuth();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncNativeAuth();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    // Refresh stored native token periodically (Firebase tokens expire every ~60 min)
    const id = window.setInterval(syncNativeAuth, 35 * 60 * 1000);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(id);
    };
  }, [nativePlugin, syncNativeAuth]);

  useEffect(() => {
    if (syncOnly) return;
    if (!embedded && !open) return;
    syncNativeAuth();
    api
      .getHomeLocation()
      .then((res) => setHome(res?.home || null))
      .catch(() => {});
    fetch(`${API_BASE}/api/v1/health`)
      .then((r) => r.json())
      .then((j) => {
        setVoiceProvider(
          j?.integrations?.voice_tts?.elevenlabs_configured
            ? 'elevenlabs'
            : 'fallback_unconfigured'
        );
      })
      .catch(() => {});
  }, [syncOnly, embedded, open, syncNativeAuth]);

  const sendCommand = useCallback(
    async (rawText) => {
      const cleaned = rawText.trim();
      if (!cleaned) return;
      setTranscript(cleaned);
      setThinking(true);
      setStatusNote('');

      const runQuery = async (lat = null, lng = null) => {
        try {
          const res = await api.queryAssistant({
            query: cleaned,
            current_lat: lat,
            current_lng: lng,
            language,
          });
          setReply(res.spoken_reply || 'Done.');
          setSteps(res.steps || []);
          setHazardsAhead(res.hazards_ahead || []);
          setActiveRoute(res.route || null);
          setMatchedPanorama(
            res.intent === 'CAMPUS_360_LOCATION' && res.panorama_id
              ? { panoId: res.panorama_id, title: res.destination_label, pathTitles: res.path_titles || [] }
              : null
          );
          preWarnedStepsRef.current.clear();
          spokenStepsRef.current.clear();
          spokenHazardsRef.current.clear();
          currentStepIdxRef.current = 0;
          speakText(res.spoken_reply, muted, language, setVoiceProvider, setTtsErrorNote);
        } catch (err) {
          const msg = err.message || 'Could not reach the Campa voice assistant backend.';
          setReply(msg);
          speakText(msg, muted, language, setVoiceProvider, setTtsErrorNote);
        } finally {
          setThinking(false);
        }
      };

      requestFastLocation(
        ({ lat, lng }) => runQuery(lat, lng),
        () => runQuery(null, null)
      );
    },
    [muted, language]
  );

  // Live GPS co-pilot announcements when a voice route is active
  useEffect(() => {
    if (!activeRoute || (!steps.length && !hazardsAhead.length) || !navigator.geolocation) {
      return undefined;
    }
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const uLat = pos.coords.latitude;
        const uLng = pos.coords.longitude;

        // Announce upcoming verified hazards within 120 m once each
        hazardsAhead.forEach((h) => {
          if (!h.report_id || spokenHazardsRef.current.has(h.report_id)) return;
          const dist = haversineMeters(uLat, uLng, h.latitude, h.longitude);
          if (dist <= 120) {
            spokenHazardsRef.current.add(h.report_id);
            const warn =
              language === 'hi-IN'
                ? `सावधान! आगे ${Math.round(dist)} मीटर पर वेरिफाइड ${h.label} है।`
                : language === 'mr-IN'
                ? `सावधान! पुढे ${Math.round(dist)} मीटरवर तपासलेला ${h.label} आहे.`
                : `Caution! Verified ${h.label} ${Math.round(dist)} meters ahead.`;
            setReply(warn);
            speakText(warn, muted, language);
          }
        });

        // Sequential live turn-by-turn lookahead (pre-turn 40-160m + chained double-turn + execute <=35m)
        const idx = currentStepIdxRef.current;
        if (idx >= steps.length) return;
        const st = steps[idx];
        if (st?.lat == null || st?.lng == null || !st?.instruction) return;
        const dist = haversineMeters(uLat, uLng, st.lat, st.lng);

        let secondTurnNote = '';
        if (idx + 1 < steps.length) {
          const next = steps[idx + 1];
          if (next?.lat != null && next?.lng != null && next?.instruction) {
            const gap = Math.round(haversineMeters(st.lat, st.lng, next.lat, next.lng));
            if (gap >= 10 && gap <= 140) {
              secondTurnNote =
                language === 'hi-IN'
                  ? ` फिर ${gap} मीटर बाद, ${next.instruction}।`
                  : language === 'mr-IN'
                  ? ` त्यानंतर ${gap} मीटरवर, ${next.instruction}.`
                  : ` Then in ${gap} meters, ${next.instruction}.`;
            }
          }
        }

        if (idx === steps.length - 1 && dist <= 30 && !spokenStepsRef.current.has(idx)) {
          spokenStepsRef.current.add(idx);
          currentStepIdxRef.current = steps.length;
          const doneMsg =
            language === 'hi-IN'
              ? 'आप अपनी मंजिल पर पहुँच गए हैं।'
              : language === 'mr-IN'
              ? 'तुम्ही तुमच्या गंतव्यस्थानी पोहोचला आहात.'
              : 'You have arrived at your destination.';
          setReply(doneMsg);
          speakText(doneMsg, muted, language, setVoiceProvider, setTtsErrorNote);
          return;
        }

        if (dist >= 40 && dist <= 160 && !preWarnedStepsRef.current.has(idx)) {
          preWarnedStepsRef.current.add(idx);
          const preCue =
            language === 'hi-IN'
              ? `${Math.round(dist)} मीटर बाद, ${st.instruction}।${secondTurnNote}`
              : language === 'mr-IN'
              ? `${Math.round(dist)} मीटरवर, ${st.instruction}.${secondTurnNote}`
              : `In ${Math.round(dist)} meters, ${st.instruction}.${secondTurnNote}`;
          setReply(preCue);
          speakText(preCue, muted, language, setVoiceProvider, setTtsErrorNote);
        } else if (dist <= 35 && !spokenStepsRef.current.has(idx)) {
          spokenStepsRef.current.add(idx);
          currentStepIdxRef.current = idx + 1;
          const cue =
            language === 'hi-IN'
              ? `अब: ${st.instruction}।${secondTurnNote}`
              : language === 'mr-IN'
              ? `आता: ${st.instruction}.${secondTurnNote}`
              : `Now: ${st.instruction}.${secondTurnNote}`;
          setReply(cue);
          speakText(cue, muted, language, setVoiceProvider, setTtsErrorNote);
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [activeRoute, steps, hazardsAhead, muted, language]);

  const stopListening = useCallback(() => {
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    recRef.current = null;
    setListening(false);
    setWakeMode(false);
  }, []);

  const startVoice = useCallback(
    (continuousWake = false) => {
      if (!speechSupported) {
        setStatusNote('Speech recognition is unavailable in this browser — type a command below.');
        return;
      }
      stopListening();
      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      const rec = new SpeechRec();
      rec.lang = language;
      rec.interimResults = false;
      rec.continuous = continuousWake;
      rec.onresult = (event) => {
        const last = event.results[event.results.length - 1];
        const spoken = last?.[0]?.transcript || '';
        if (!spoken) return;
        if (continuousWake) {
          if (hasWakePhrase(spoken)) {
            setOpen(true);
            sendCommand(spoken);
          }
        } else {
          sendCommand(spoken);
        }
      };
      rec.onerror = () => {
        setListening(false);
      };
      rec.onend = () => {
        setListening(false);
        if (continuousWake && recRef.current === rec) {
          try {
            rec.start();
            setListening(true);
          } catch {
            setWakeMode(false);
          }
        }
      };
      recRef.current = rec;
      try {
        rec.start();
        setListening(true);
        setWakeMode(continuousWake);
        setStatusNote(
          continuousWake
            ? 'Listening for "Hey Campa..." while this tab stays open.'
            : 'Listening... speak your command now.'
        );
      } catch {
        setStatusNote('Could not start microphone. Check browser mic permission.');
      }
    },
    [speechSupported, stopListening, sendCommand, language]
  );

  useEffect(() => () => stopListening(), [stopListening]);

  const handleSaveHomeFromGps = () => {
    setSavingHome(true);
    setStatusNote('');
    requestFastLocation(
      async ({ lat, lng }) => {
        try {
          const res = await api.saveHomeLocation({
            label: homeLabelInput.trim() || 'Home',
            latitude: lat,
            longitude: lng,
          });
          setHome(res.home);
          setStatusNote('Saved your current GPS position as Home.');
          speakText('Home location saved.', muted);
        } catch (err) {
          setStatusNote(err.message || 'Could not save Home.');
        } finally {
          setSavingHome(false);
        }
      },
      (errMsg) => {
        setSavingHome(false);
        setStatusNote(errMsg);
      }
    );
  };

  const handleSetDefaultAssistant = async () => {
    if (!nativePlugin) return;
    try {
      await syncNativeAuth();
      await nativePlugin.openDefaultAssistantSettings();
      setStatusNote(
        'Select "CAMPA WALK Assistant" under Digital assistant app. Then holding Power or Home opens Hey Campa!'
      );
    } catch (err) {
      setStatusNote(err?.message || 'Could not open Default Assistant settings.');
    }
  };

  const handleLaunchNativeAssistant = async () => {
    if (!nativePlugin) return;
    try {
      const token = await syncNativeAuth();
      await nativePlugin.launchAssistantNow({ apiBaseUrl: API_BASE, idToken: token, language });
    } catch (err) {
      setStatusNote(err?.message || 'Could not launch native Hey Campa assistant.');
    }
  };

  const handleToggleNativeAndroidWake = async () => {
    if (!nativePlugin) return;
    try {
      if (nativeWakeActive) {
        await nativePlugin.stopWakeWord();
        setNativeWakeActive(false);
        setStatusNote('Stopped background "Hey Campa" Android service.');
      } else {
        const token = await syncNativeAuth();
        if (!token) {
          setStatusNote('Sign in as a student first so Hey Campa can access your routes.');
          return;
        }
        // Check & request runtime mic/location/notification permissions first (required Android 14+)
        const status = await nativePlugin.checkPermissionsStatus();
        if (!status?.microphone || !status?.location) {
          await nativePlugin.requestAssistantPermissions();
          setStatusNote('Allow Microphone, Location, and Notifications, then tap Enable again.');
          return;
        }
        if (!status?.overlay) {
          await nativePlugin.requestOverlayPermission();
          setStatusNote('Enable "Display over other apps" for CAMPA WALK, then tap Enable again.');
          return;
        }
        await nativePlugin.startWakeWord({ apiBaseUrl: API_BASE, idToken: token, language });
        setNativeWakeActive(true);
        setStatusNote('Listening in background: say "Hey Campa, take me to Wardha Road".');
      }
    } catch (err) {
      setStatusNote(err?.message || 'Could not toggle native Android assistant.');
    }
  };

  // Invisible background mode used by StudentLayout to keep Firebase ID token synced for Android
  if (syncOnly) {
    return null;
  }

  // Embedded Settings Panel mode used inside Student Profile
  if (embedded) {
    return (
      <section className="cw-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-full bg-[#1A1A1A] text-[#F7D15C] flex items-center justify-center shrink-0">
              <Mic className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-lg font-black text-bordeaux leading-tight">
                Hey Campa Assistant Settings
              </h3>
              <p className="text-xs font-medium text-charcoal-light">
                {thinking
                  ? 'Analyzing live route & verified hazards...'
                  : 'Configure default assistant trigger, wake word, Home address, and voice test.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full px-3 py-1 text-[10px] font-bold ${
                voiceProvider === 'elevenlabs'
                  ? 'bg-[#C7DE74] text-[#1A1A1A]'
                  : 'bg-[#FCF1C9] text-[#1A1A1A]'
              }`}
              title={
                voiceProvider === 'elevenlabs'
                  ? 'Natural multilingual voice via ElevenLabs'
                  : 'Add ELEVENLABS_API_KEY in backend/.env and Render to enable ElevenLabs voice'
              }
            >
              {voiceProvider === 'elevenlabs' ? 'Voice: ElevenLabs' : 'Voice: Device Fallback'}
            </span>
            {nativePlugin && (
              <span
                className={`rounded-full px-3 py-1 text-[11px] font-bold ${
                  isDefaultAssistant
                    ? 'bg-[#C7DE74] text-[#1A1A1A]'
                    : 'bg-[#F2F1E8] border border-[#D7D4C5] text-[#5D5B54]'
                }`}
              >
                {isDefaultAssistant ? 'Default: ON' : 'Not Default'}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                if (!muted) stopActiveSpeech();
                setMuted((m) => !m);
              }}
              className="w-9 h-9 rounded-full bg-[#F2F1E8] border border-[#D7D4C5] text-[#1A1A1A] flex items-center justify-center hover:bg-[#F7D15C] transition-colors"
              aria-label={muted ? 'Unmute voice' : 'Mute voice'}
              title={muted ? 'Unmute voice responses' : 'Mute voice responses'}
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Voice Language Selector (English / हिंदी / मराठी) */}
        <div className="rounded-2xl bg-[#F2F1E8] border border-[#D7D4C5] p-3.5 flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#5D5B54]">
              Assistant Language
            </p>
            <p className="text-[11px] font-medium text-[#66635A]">
              Speech recognition &amp; voice replies sync to both Web and Android APK.
            </p>
          </div>
          <div className="inline-flex rounded-full bg-white border border-[#D7D4C5] p-1 gap-1">
            {LANG_OPTIONS.map((opt) => {
              const active = language === opt.code;
              return (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => handleLanguageChange(opt.code)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors ${
                    active
                      ? 'bg-[#1A1A1A] text-[#F7D15C]'
                      : 'text-[#5D5B54] hover:text-[#1A1A1A]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Native Android Assistant Controls */}
        {nativePlugin ? (
          <div className="rounded-2xl bg-[#F2F1E8] border border-[#D7D4C5] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-wider text-[#6E46F4] flex items-center gap-1.5">
                <Smartphone className="w-4 h-4" />
                Android System Integration
              </p>
              <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
                <span
                  className={`rounded-full px-2 py-0.5 ${
                    permStatus.microphone ? 'bg-[#C7DE74] text-[#1A1A1A]' : 'bg-white border border-[#D7D4C5] text-[#5D5B54]'
                  }`}
                >
                  Mic: {permStatus.microphone ? 'OK' : 'Off'}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 ${
                    permStatus.location ? 'bg-[#C7DE74] text-[#1A1A1A]' : 'bg-white border border-[#D7D4C5] text-[#5D5B54]'
                  }`}
                >
                  GPS: {permStatus.location ? 'OK' : 'Off'}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 ${
                    permStatus.overlay ? 'bg-[#C7DE74] text-[#1A1A1A]' : 'bg-white border border-[#D7D4C5] text-[#5D5B54]'
                  }`}
                >
                  Overlay: {permStatus.overlay ? 'OK' : 'Off'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleSetDefaultAssistant}
                className="cw-pill-btn w-full py-2.5 text-xs bg-[#1A1A1A] text-[#F7D15C]"
              >
                {isDefaultAssistant
                  ? 'Default Assistant Settings (Power/Home)'
                  : 'Set CAMPA as Default Assistant'}
              </button>

              <button
                type="button"
                onClick={handleToggleNativeAndroidWake}
                className={`cw-pill-btn w-full py-2.5 text-xs ${
                  nativeWakeActive ? 'bg-[#D05B50] text-white' : 'bg-[#6E46F4] text-white'
                }`}
              >
                <Mic className="w-3.5 h-3.5" />
                {nativeWakeActive ? 'Stop "Hey Campa" Wake Word' : 'Enable "Hey Campa" Wake Word'}
              </button>
            </div>

            <button
              type="button"
              onClick={handleLaunchNativeAssistant}
              className="cw-pill-btn w-full py-2 text-xs bg-white border border-[#D7D4C5] text-[#1A1A1A]"
            >
              Test Floating Voice Overlay
            </button>

            <p className="text-[11px] font-medium text-[#5D5B54] leading-snug">
              Once CAMPA WALK Assistant is selected as your default digital assistant, holding the
              Power or Home button opens only the floating overlay over any app without launching
              the full app.
            </p>
          </div>
        ) : (
          <div className="rounded-2xl bg-[#F2F1E8] border border-[#D7D4C5] px-4 py-3 text-xs font-medium text-[#5D5B54]">
            System-level Default Assistant (Power/Home button) and background &ldquo;Hey Campa&rdquo;
            wake word are available in the <strong>Android APK</strong>. You can still configure Home
            and test voice commands below.
          </div>
        )}

        {/* Saved Home Address for "Take me home" */}
        <div className="rounded-2xl bg-[#FCF1C9] p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-[#1A1A1A] flex items-center gap-1.5">
              <Home className="w-4 h-4 shrink-0" />
              {home ? `Saved Home: ${home.label}` : 'Home address not saved yet'}
            </p>
            <button
              type="button"
              disabled={savingHome}
              onClick={handleSaveHomeFromGps}
              className="rounded-full bg-[#1A1A1A] text-white px-3 py-1.5 text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
            >
              {savingHome ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LocateFixed className="w-3.5 h-3.5" />}
              Set Current GPS as Home
            </button>
          </div>
          <input
            type="text"
            value={homeLabelInput}
            onChange={(e) => setHomeLabelInput(e.target.value)}
            placeholder="Optional Home label (e.g., My Hostel, Dharampeth Home)"
            className="cw-input text-xs py-2 bg-white"
          />
        </div>

        {/* Status Feedback */}
        {ttsErrorNote && (
          <p className="rounded-2xl bg-[#F8E3E0] border border-[#D05B50]/40 px-3.5 py-2 text-xs font-bold text-[#872E26]">
            {ttsErrorNote}
          </p>
        )}
        {statusNote && (
          <p className="rounded-2xl bg-[#EDE8FE] px-3.5 py-2 text-xs font-bold text-[#4A28B8]">
            {statusNote}
          </p>
        )}

        {/* In-Profile Quick Voice / Text Test */}
        <div className="rounded-2xl bg-[#F2F1E8] border border-[#D7D4C5] p-4 space-y-3">
          <p className="text-xs font-bold uppercase tracking-wider text-[#5D5B54]">
            Quick Assistant Test
          </p>

          {transcript && (
            <div className="rounded-2xl bg-[#EDE8FE] px-3.5 py-2 text-xs font-bold text-[#4A28B8]">
              You: &ldquo;{transcript}&rdquo;
            </div>
          )}

          <div className="rounded-2xl bg-white border border-[#D7D4C5] p-3.5 text-xs sm:text-sm font-medium text-[#1A1A1A] leading-relaxed">
            {thinking ? (
              <span className="inline-flex items-center gap-2 text-[#6E46F4] font-bold">
                <Loader2 className="w-4 h-4 animate-spin" />
                Checking OpenRouteService &amp; verified hazards...
              </span>
            ) : (
              reply
            )}
          </div>

          {matchedPanorama && (
            <button
              type="button"
              onClick={() => navigate(`/student/360?dest=${encodeURIComponent(matchedPanorama.panoId)}`)}
              className="cw-pill-btn w-full py-2.5 text-xs bg-[#C7DE74] text-[#1A1A1A] border border-[#1A1A1A]"
            >
              <Orbit className="w-4 h-4" />
              Open &ldquo;{matchedPanorama.title}&rdquo; in 360° Guided View
            </button>
          )}

          {hazardsAhead.length > 0 && (
            <div className="rounded-2xl bg-[#F8E3E0] border border-[#D05B50]/40 p-3 space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#872E26] flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                Verified Hazards ({hazardsAhead.length})
              </p>
              {hazardsAhead.slice(0, 3).map((h, i) => (
                <p key={h.report_id || i} className="text-xs font-semibold text-[#1A1A1A]">
                  • {h.label}
                  {h.distance_from_user_meters != null
                    ? ` — ${Math.round(h.distance_from_user_meters)} m`
                    : h.distance_meters != null
                    ? ` — ${Math.round(h.distance_meters)} m`
                    : ''}
                </p>
              ))}
            </div>
          )}

          {steps.length > 0 && (
            <div className="rounded-2xl bg-white border border-[#D7D4C5] p-3 space-y-1 max-h-40 overflow-y-auto">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#6E46F4] flex items-center gap-1">
                <Navigation className="w-3.5 h-3.5" />
                Spoken Route Steps ({steps.length})
              </p>
              {steps.slice(0, 8).map((s, idx) => (
                <div key={idx} className="text-xs text-[#1A1A1A] flex justify-between gap-2">
                  <span className="truncate">{idx + 1}. {s.instruction}</span>
                  <span className="text-[#66635A] font-semibold whitespace-nowrap">
                    {Math.round(s.distance_meters)} m
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() =>
                nativePlugin
                  ? handleLaunchNativeAssistant()
                  : listening && !wakeMode
                  ? stopListening()
                  : startVoice(false)
              }
              className={`cw-pill-btn flex-1 py-2.5 text-xs ${
                listening && !wakeMode
                  ? 'bg-[#D05B50] text-white'
                  : 'bg-[#1A1A1A] text-white hover:bg-[#6E46F4]'
              }`}
            >
              {listening && !wakeMode ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4 text-[#F7D15C]" />}
              {listening && !wakeMode ? 'Stop' : 'Speak'}
            </button>

            <button
              type="button"
              onClick={() =>
                nativePlugin
                  ? handleToggleNativeAndroidWake()
                  : wakeMode
                  ? stopListening()
                  : startVoice(true)
              }
              className={`cw-pill-btn flex-1 py-2.5 text-xs ${
                (nativePlugin ? nativeWakeActive : wakeMode)
                  ? 'bg-[#C7DE74] text-[#1A1A1A]'
                  : 'bg-white border border-[#D7D4C5] text-[#1A1A1A]'
              }`}
            >
              {(nativePlugin ? nativeWakeActive : wakeMode) ? 'Wake: ON' : 'Wake Mode'}
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!textInput.trim()) return;
              sendCommand(textInput);
              setTextInput('');
            }}
            className="flex gap-1.5"
          >
            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder={`Type: "${LANG_OPTIONS.find((o) => o.code === language)?.sample || 'Take me to Wardha Road'}"`}
              className="cw-input text-xs py-2 bg-white flex-1"
            />
            <button
              type="submit"
              disabled={thinking || !textInput.trim()}
              className="w-9 h-9 rounded-full bg-[#1A1A1A] text-white flex items-center justify-center shrink-0 disabled:opacity-40"
              aria-label="Send command"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      </section>
    );
  }

  return (
    <>
      {/* Floating Launch Pill */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-24 lg:bottom-6 right-4 z-40 rounded-full bg-[#1A1A1A] text-white border border-white/20 px-4 py-3 inline-flex items-center gap-2 text-xs font-bold shadow-nb-md hover:bg-[#6E46F4] transition-colors"
          aria-label="Open Hey Campa Voice Assistant"
        >
          <Mic className="w-4 h-4 text-[#F7D15C]" />
          <span>Hey Campa</span>
        </button>
      )}

      {/* Compact Floating Assistant Card */}
      {open && (
        <div
          className="fixed bottom-20 lg:bottom-6 right-3 sm:right-6 z-50 w-[calc(100%-1.5rem)] sm:w-[370px] max-h-[82dvh] rounded-[1.75rem] bg-[#F2F1E8] border border-[#D7D4C5] shadow-nb-lg flex flex-col overflow-hidden"
          role="dialog"
          aria-label="Hey Campa Voice Assistant"
        >
          {/* Header */}
          <div className="bg-[#1A1A1A] text-white px-4 py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-full bg-[#F7D15C] text-[#1A1A1A] flex items-center justify-center shrink-0">
                <Mic className="w-4 h-4" />
              </span>
              <div className="min-w-0 leading-tight">
                <p className="font-display text-sm font-bold truncate">Hey Campa</p>
                <p className="text-[10px] text-white/70 truncate">
                  {thinking
                    ? 'Analyzing live route & hazards...'
                    : wakeMode
                    ? 'Wake-word listening active'
                    : 'Hands-free voice co-pilot'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  if (!muted && 'speechSynthesis' in window) window.speechSynthesis.cancel();
                  setMuted((m) => !m);
                }}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
                aria-label={muted ? 'Unmute voice' : 'Mute voice'}
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  stopListening();
                  setOpen(false);
                }}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
                aria-label="Close assistant"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="p-3.5 space-y-3 overflow-y-auto">
            {transcript && (
              <div className="rounded-2xl bg-[#EDE8FE] px-3.5 py-2 text-xs font-bold text-[#4A28B8]">
                You: &ldquo;{transcript}&rdquo;
              </div>
            )}

            <div className="rounded-2xl bg-white border border-[#D7D4C5] p-3.5 text-xs sm:text-sm font-medium text-[#1A1A1A] leading-relaxed">
              {thinking ? (
                <span className="inline-flex items-center gap-2 text-[#6E46F4] font-bold">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Checking OpenRouteService &amp; verified hazards...
                </span>
              ) : (
                reply
              )}
            </div>

            {/* Verified Hazards Ahead */}
            {matchedPanorama && (
            <button
              type="button"
              onClick={() => navigate(`/student/360?dest=${encodeURIComponent(matchedPanorama.panoId)}`)}
              className="cw-pill-btn w-full py-2.5 text-xs bg-[#C7DE74] text-[#1A1A1A] border border-[#1A1A1A]"
            >
              <Orbit className="w-4 h-4" />
              Open &ldquo;{matchedPanorama.title}&rdquo; in 360° Guided View
            </button>
          )}

          {hazardsAhead.length > 0 && (
              <div className="rounded-2xl bg-[#F8E3E0] border border-[#D05B50]/40 p-3 space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#872E26] flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Verified Hazards ({hazardsAhead.length})
                </p>
                {hazardsAhead.slice(0, 3).map((h, i) => (
                  <p key={h.report_id || i} className="text-xs font-semibold text-[#1A1A1A]">
                    • {h.label}
                    {h.distance_from_user_meters != null
                      ? ` — ${Math.round(h.distance_from_user_meters)} m`
                      : h.distance_meters != null
                      ? ` — ${Math.round(h.distance_meters)} m`
                      : ''}
                  </p>
                ))}
              </div>
            )}

            {/* Turn-by-Turn Steps */}
            {steps.length > 0 && (
              <div className="rounded-2xl bg-white border border-[#D7D4C5] p-3 space-y-1.5 max-h-40 overflow-y-auto">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#6E46F4] flex items-center gap-1">
                  <Navigation className="w-3.5 h-3.5" />
                  Spoken Route Steps ({steps.length})
                </p>
                {steps.slice(0, 8).map((s, idx) => (
                  <div key={idx} className="text-xs text-[#1A1A1A] flex justify-between gap-2">
                    <span className="truncate">{idx + 1}. {s.instruction}</span>
                    <span className="text-[#66635A] font-semibold whitespace-nowrap">
                      {Math.round(s.distance_meters)} m
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Save Home Quick Bar */}
            <div className="rounded-2xl bg-[#FCF1C9] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold text-[#1A1A1A] flex items-center gap-1.5 truncate">
                  <Home className="w-3.5 h-3.5 shrink-0" />
                  {home ? `Home: ${home.label}` : 'Home not saved yet'}
                </p>
                <button
                  type="button"
                  disabled={savingHome}
                  onClick={handleSaveHomeFromGps}
                  className="rounded-full bg-[#1A1A1A] text-white px-2.5 py-1 text-[10px] font-bold inline-flex items-center gap-1 shrink-0 disabled:opacity-50"
                >
                  {savingHome ? <Loader2 className="w-3 h-3 animate-spin" /> : <LocateFixed className="w-3 h-3" />}
                  Set GPS as Home
                </button>
              </div>
              <input
                type="text"
                value={homeLabelInput}
                onChange={(e) => setHomeLabelInput(e.target.value)}
                placeholder="Optional Home label (e.g., My Hostel)"
                className="cw-input text-xs py-1.5 bg-white"
              />
            </div>

            {/* Native Android APK Default Assistant + Background Wake Word Setup */}
            {nativePlugin && (
              <div className="rounded-2xl bg-white border border-[#D7D4C5] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[#6E46F4] flex items-center gap-1">
                    <Smartphone className="w-3.5 h-3.5" />
                    Android Voice Assistant
                  </p>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      isDefaultAssistant
                        ? 'bg-[#C7DE74] text-[#1A1A1A]'
                        : 'bg-[#F2F1E8] text-[#5D5B54]'
                    }`}
                  >
                    {isDefaultAssistant ? 'Default: ON' : 'Not Default'}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleSetDefaultAssistant}
                  className="cw-pill-btn w-full py-2 text-xs bg-[#1A1A1A] text-[#F7D15C]"
                >
                  {isDefaultAssistant
                    ? 'Default Assistant Settings (Power/Home)'
                    : 'Set CAMPA as Default Assistant'}
                </button>

                <button
                  type="button"
                  onClick={handleToggleNativeAndroidWake}
                  className={`cw-pill-btn w-full py-2 text-xs ${
                    nativeWakeActive ? 'bg-[#D05B50] text-white' : 'bg-[#6E46F4] text-white'
                  }`}
                >
                  <Mic className="w-3.5 h-3.5" />
                  {nativeWakeActive
                    ? 'Stop "Hey Campa" Wake Word'
                    : 'Enable "Hey Campa" Wake Word'}
                </button>

                <button
                  type="button"
                  onClick={handleLaunchNativeAssistant}
                  className="cw-pill-btn w-full py-1.5 text-[11px] bg-[#F2F1E8] border border-[#D7D4C5] text-[#1A1A1A]"
                >
                  Test Floating Voice Overlay
                </button>

                <p className="text-[10px] text-[#5D5B54] leading-snug">
                  Hold Power / Home button after setting CAMPA as default assistant, or keep Wake Word
                  on to say &ldquo;Hey Campa, take me to Wardha Road&rdquo;.
                </p>
              </div>
            )}

            {statusNote && (
              <p className="text-[11px] font-semibold text-[#5D5B54] px-1">{statusNote}</p>
            )}

            {/* Quick Voice & Wake Controls */}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  nativePlugin
                    ? handleLaunchNativeAssistant()
                    : listening && !wakeMode
                    ? stopListening()
                    : startVoice(false)
                }
                className={`cw-pill-btn flex-1 py-2.5 text-xs ${
                  listening && !wakeMode
                    ? 'bg-[#D05B50] text-white'
                    : 'bg-[#1A1A1A] text-white hover:bg-[#6E46F4]'
                }`}
              >
                {listening && !wakeMode ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4 text-[#F7D15C]" />}
                {listening && !wakeMode ? 'Stop' : 'Speak'}
              </button>

              <button
                type="button"
                onClick={() =>
                  nativePlugin
                    ? handleToggleNativeAndroidWake()
                    : wakeMode
                    ? stopListening()
                    : startVoice(true)
                }
                className={`cw-pill-btn flex-1 py-2.5 text-xs ${
                  (nativePlugin ? nativeWakeActive : wakeMode)
                    ? 'bg-[#C7DE74] text-[#1A1A1A]'
                    : 'bg-white border border-[#D7D4C5] text-[#1A1A1A]'
                }`}
              >
                {(nativePlugin ? nativeWakeActive : wakeMode) ? 'Wake: ON' : 'Wake Mode'}
              </button>
            </div>

            {/* Text Command Fallback */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!textInput.trim()) return;
                sendCommand(textInput);
                setTextInput('');
              }}
              className="flex gap-1.5"
            >
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder='Type: "take me home" or "hazards ahead"'
                className="cw-input text-xs py-2 bg-white flex-1"
              />
              <button
                type="submit"
                disabled={thinking || !textInput.trim()}
                className="w-9 h-9 rounded-full bg-[#1A1A1A] text-white flex items-center justify-center shrink-0 disabled:opacity-40"
                aria-label="Send command"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
