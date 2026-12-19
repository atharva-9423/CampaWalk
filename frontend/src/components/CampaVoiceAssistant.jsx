import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Home,
  Loader2,
  LocateFixed,
  Mic,
  MicOff,
  Navigation,
  Send,
  Smartphone,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { haversineMeters } from '../utils/formatters';
import { requestFastLocation } from '../utils/geolocation';

function speakText(text, muted) {
  if (muted || typeof window === 'undefined' || !('speechSynthesis' in window) || !text) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.0;
    utter.pitch = 1.0;
    utter.lang = 'en-IN';
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech engine unavailability
  }
}

function getNativeCampaPlugin() {
  if (typeof window === 'undefined') return null;
  return window.Capacitor?.Plugins?.CampaAssistant || null;
}

export function CampaVoiceAssistant() {
  const [open, setOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [wakeMode, setWakeMode] = useState(false);
  const [muted, setMuted] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [textInput, setTextInput] = useState('');
  const [reply, setReply] = useState(
    'Tap the mic or type: "Take me home", "Go to Sitabuldi", or "Any hazards ahead?"'
  );
  const [activeRoute, setActiveRoute] = useState(null);
  const [steps, setSteps] = useState([]);
  const [hazardsAhead, setHazardsAhead] = useState([]);
  const [home, setHome] = useState(null);
  const [homeLabelInput, setHomeLabelInput] = useState('');
  const [savingHome, setSavingHome] = useState(false);
  const [nativeWakeActive, setNativeWakeActive] = useState(false);
  const [statusNote, setStatusNote] = useState('');

  const recRef = useRef(null);
  const spokenStepsRef = useRef(new Set());
  const spokenHazardsRef = useRef(new Set());
  const nativePlugin = getNativeCampaPlugin();
  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

  useEffect(() => {
    if (!open) return;
    api
      .getHomeLocation()
      .then((res) => setHome(res?.home || null))
      .catch(() => {});
  }, [open]);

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
          });
          setReply(res.spoken_reply || 'Done.');
          setSteps(res.steps || []);
          setHazardsAhead(res.hazards_ahead || []);
          setActiveRoute(res.route || null);
          spokenStepsRef.current.clear();
          spokenHazardsRef.current.clear();
          speakText(res.spoken_reply, muted);
        } catch (err) {
          const msg = err.message || 'Could not reach the Campa voice assistant backend.';
          setReply(msg);
          speakText(msg, muted);
        } finally {
          setThinking(false);
        }
      };

      requestFastLocation(
        ({ lat, lng }) => runQuery(lat, lng),
        () => runQuery(null, null)
      );
    },
    [muted]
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
            const warn = `Caution! Verified ${h.label} ${Math.round(dist)} meters ahead.`;
            setReply(warn);
            speakText(warn, muted);
          }
        });

        // Announce upcoming ORS turn instruction within 55 m once each
        steps.forEach((st, idx) => {
          if (st.lat == null || st.lng == null || !st.instruction) return;
          if (spokenStepsRef.current.has(idx)) return;
          const dist = haversineMeters(uLat, uLng, st.lat, st.lng);
          if (dist <= 55) {
            spokenStepsRef.current.add(idx);
            const cue = `Now: ${st.instruction}`;
            setReply(cue);
            speakText(cue, muted);
          }
        });
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [activeRoute, steps, hazardsAhead, muted]);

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
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.continuous = continuousWake;
      rec.onresult = (event) => {
        const last = event.results[event.results.length - 1];
        const spoken = last?.[0]?.transcript || '';
        if (!spoken) return;
        if (continuousWake) {
          const lower = spoken.toLowerCase();
          if (lower.includes('hey campa') || lower.includes('ok campa') || lower.includes('hi campa')) {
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
    [speechSupported, stopListening, sendCommand]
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

  const handleToggleNativeAndroidWake = async () => {
    if (!nativePlugin) return;
    try {
      if (nativeWakeActive) {
        await nativePlugin.stopWakeWord();
        setNativeWakeActive(false);
        setStatusNote('Stopped background "Hey Campa" Android service.');
      } else {
        const perm = await nativePlugin.checkOverlayPermission();
        if (!perm?.granted) {
          await nativePlugin.requestOverlayPermission();
          setStatusNote('Enable "Display over other apps" for CAMPA WALK, then tap again.');
          return;
        }
        await nativePlugin.startWakeWord();
        setNativeWakeActive(true);
        setStatusNote('Android background "Hey Campa" wake-word & floating overlay started.');
      }
    } catch (err) {
      setStatusNote(err?.message || 'Could not toggle native Android assistant.');
    }
  };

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

            {/* Native Android APK Background Service Toggle */}
            {nativePlugin && (
              <button
                type="button"
                onClick={handleToggleNativeAndroidWake}
                className={`cw-pill-btn w-full py-2 text-xs ${
                  nativeWakeActive ? 'bg-[#D05B50] text-white' : 'bg-[#6E46F4] text-white'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                {nativeWakeActive
                  ? 'Stop Background "Hey Campa" Overlay'
                  : 'Enable Background "Hey Campa" Overlay'}
              </button>
            )}

            {statusNote && (
              <p className="text-[11px] font-semibold text-[#5D5B54] px-1">{statusNote}</p>
            )}

            {/* Quick Voice & Wake Controls */}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => (listening && !wakeMode ? stopListening() : startVoice(false))}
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
                onClick={() => (wakeMode ? stopListening() : startVoice(true))}
                className={`cw-pill-btn flex-1 py-2.5 text-xs ${
                  wakeMode
                    ? 'bg-[#C7DE74] text-[#1A1A1A]'
                    : 'bg-white border border-[#D7D4C5] text-[#1A1A1A]'
                }`}
              >
                {wakeMode ? 'Wake: ON' : 'Wake Mode'}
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
