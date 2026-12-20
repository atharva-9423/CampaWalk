from collections import OrderedDict
import re
from typing import Any, Dict, List, Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.core.constants import HAZARD_CATEGORY_LABELS, HazardCategory, TravelCategory, VERIFIED_MAP_STATUSES
from app.core.firebase import FirebaseUnavailableError, require_firebase_db
from app.core.security import AuthenticatedUser, require_student
from app.repositories.firebase_repo import FirebaseRepository
from app.services.routing_service import (
    RoutingServiceError,
    UnsupportedProfileError,
    fetch_ors_route_with_instructions,
    geocode_place,
    reverse_geocode_city,
)
from app.utils.geo import (
    build_avoid_multipolygon,
    haversine_distance_meters,
    min_distance_to_polyline_meters,
    utc_now_iso,
)

router = APIRouter(prefix="/assistant", tags=["Hey Campa Voice Co-Pilot"])
repo = FirebaseRepository()


class HomeLocationRequest(BaseModel):
    label: str = Field(..., min_length=2, max_length=180)
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)


class AssistantQueryRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=500)
    current_lat: Optional[float] = Field(None, ge=-90.0, le=90.0)
    current_lng: Optional[float] = Field(None, ge=-180.0, le=180.0)
    travel_category: Optional[TravelCategory] = None
    language: Optional[str] = Field("en-IN", max_length=16)


class AssistantTtsRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=1200)
    language: Optional[str] = Field("en-IN", max_length=16)


# Bounded in-memory cache so repeated prompts/alerts are instant and save ElevenLabs quota
_TTS_CACHE: "OrderedDict[tuple[str, str], bytes]" = OrderedDict()
_TTS_CACHE_MAX = 40


_HAZARD_LABELS_HI = {
    "pothole": "गड्ढा",
    "damaged_road": "खराब सड़क",
    "poor_lighting": "कम रोशनी",
    "unsafe_crossing": "असुरक्षित क्रॉसिंग",
    "waterlogging": "जलभराव",
    "road_obstruction": "सड़क रुकावट",
    "dangerous_condition": "खतरनाक सड़क स्थिति",
    "other": "सड़क खतरा",
}

_HAZARD_LABELS_MR = {
    "pothole": "खड्डा",
    "damaged_road": "खराब रस्ता",
    "poor_lighting": "कमी प्रकाश",
    "unsafe_crossing": "असुरक्षित क्रॉसिंग",
    "waterlogging": "पाणी साचणे",
    "road_obstruction": "रस्त्यात अडथळा",
    "dangerous_condition": "धोकादायक रस्ता स्थिती",
    "other": "रस्त्यावरील धोका",
}


def _resolve_lang(requested: Optional[str], text: str) -> str:
    """Resolve response language ('en' | 'hi' | 'mr') from explicit setting or script hint."""
    req = (requested or "").strip().lower()
    if req.startswith("mr"):
        return "mr"
    if req.startswith("hi"):
        return "hi"
    # Auto-detect Marathi/Hindi when Devanagari script or unmistakable markers appear
    if re.search(r"[\u0900-\u097F]", text):
        if re.search(r"(ळ|घरी|घेऊन जा|जायचे|जायचं|धोका|खड्डा|अडथळा|पुढे|मदत|रस्ता|माझ्या|मला|कुठे|कॅम्पा)", text):
            return "mr"
        return "hi"
    return "en"


def _fmt_distance(meters: float, lang: str = "en") -> str:
    if meters >= 1000:
        km = f"{meters / 1000:.1f}"
        if lang == "hi":
            return f"{km} किलोमीटर"
        if lang == "mr":
            return f"{km} किलोमीटर"
        return f"{km} kilometers"
    m = int(round(meters))
    if lang == "hi":
        return f"{m} मीटर"
    if lang == "mr":
        return f"{m} मीटर"
    return f"{m} meters"


def _fmt_duration(seconds: float, lang: str = "en") -> str:
    mins = max(1, int(round(seconds / 60)))
    if mins >= 60:
        hrs = mins // 60
        rem = mins % 60
        if lang == "hi":
            return f"{hrs} घंटे" + (f" और {rem} मिनट" if rem else "")
        if lang == "mr":
            return f"{hrs} तास" + (f" आणि {rem} मिनिटे" if rem else "")
        return f"{hrs} hour{'s' if hrs > 1 else ''}" + (f" and {rem} minutes" if rem else "")
    if lang == "hi":
        return f"{mins} मिनट"
    if lang == "mr":
        return f"{mins} मिनिटे"
    return f"{mins} minute{'s' if mins > 1 else ''}"


def _hazard_label(cat: str, lang: str = "en") -> str:
    key = (cat or "").strip().lower()
    if lang == "hi":
        return _HAZARD_LABELS_HI.get(key, "सड़क खतरा")
    if lang == "mr":
        return _HAZARD_LABELS_MR.get(key, "रस्त्यावरील धोका")
    try:
        return HAZARD_CATEGORY_LABELS.get(HazardCategory(cat), "road hazard")
    except ValueError:
        return "road hazard"


def _strip_wake_prefix(q: str) -> str:
    patterns = [
        r"^(?:hey|hi|ok|okay|a)\s+(?:campa|camper|kampa|compass|campus)[,\s.]*",
        r"^(?:हे|अरे|हॅलो|हेलो|ओके)\s*(?:कॅम्पा|कैंपा|कम्पा|चंपा)[,\s.]*",
    ]
    out = q
    for p in patterns:
        out = re.sub(p, "", out, flags=re.IGNORECASE).strip()
    return out


_GENERIC_PLACE_WORDS_HI_MR = {
    "रोड": "road",
    "मार्ग": "road",
    "रस्ता": "road",
    "रेल्वे": "railway",
    "रेलवे": "railway",
    "स्टेशन": "station",
    "कॉलेज": "college",
    "महाविद्यालय": "college",
    "हॉस्पिटल": "hospital",
    "अस्पताल": "hospital",
    "मार्केट": "market",
    "बाजार": "bazaar",
    "चौक": "chowk",
    "स्क्वेअर": "square",
    "सर्कल": "circle",
    "नगर": "nagar",
    "पेठ": "peth",
    "एअरपोर्ट": "airport",
    "एयरपोर्ट": "airport",
    "बस": "bus",
    "स्टॉप": "stop",
    "मेट्रो": "metro",
    "गार्डन": "garden",
    "पार्क": "park",
    "गेट": "gate",
    "मॉल": "mall",
    "मंदिर": "temple",
    "हॉटेल": "hotel",
    "होटल": "hotel",
    "स्कूल": "school",
    "शाळा": "school",
    "बँक": "bank",
    "बैंक": "bank",
    "कॅम्पस": "campus",
    "कैंपस": "campus",
    "पॅलोटी": "pallotti",
    "पलोटी": "pallotti",
    "वर्धा": "wardha",
    "सीताबर्डी": "sitabuldi",
    "नागपूर": "nagpur",
    "नागपुर": "nagpur",
}

_DEVA_CONSONANTS = {
    "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "ng",
    "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "ny",
    "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
    "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
    "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
    "य": "y", "र": "r", "ल": "l", "ळ": "l", "व": "v",
    "श": "sh", "ष": "sh", "स": "s", "ह": "h",
    "क़": "q", "ख़": "kh", "ग़": "gh", "ज़": "z", "ड़": "r", "ढ़": "rh", "फ़": "f",
}
_DEVA_VOWELS = {
    "अ": "a", "आ": "a", "इ": "i", "ई": "i", "उ": "u", "ऊ": "u",
    "ऋ": "ri", "ए": "e", "ऐ": "ai", "ऑ": "o", "ओ": "o", "औ": "au",
}
_DEVA_MATRAS = {
    "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u",
    "ृ": "ri", "े": "e", "ै": "ai", "ॉ": "o", "ो": "o", "ौ": "au",
}


def _devanagari_word_to_latin(word: str) -> str:
    if word in _GENERIC_PLACE_WORDS_HI_MR:
        return _GENERIC_PLACE_WORDS_HI_MR[word]
    if not re.search(r"[\u0900-\u097F]", word):
        return word

    chars = list(word)
    out: List[str] = []
    n = len(chars)
    i = 0
    while i < n:
        ch = chars[i]
        # Handle nukta digraphs
        if i + 1 < n and chars[i + 1] == "़" and (ch + "़") in _DEVA_CONSONANTS:
            cons = _DEVA_CONSONANTS[ch + "़"]
            i += 2
        elif ch in _DEVA_CONSONANTS:
            cons = _DEVA_CONSONANTS[ch]
            i += 1
        elif ch in _DEVA_VOWELS:
            out.append(_DEVA_VOWELS[ch])
            i += 1
            continue
        elif ch in ("ं", "ँ"):
            out.append("n")
            i += 1
            continue
        elif ch == "ः":
            out.append("h")
            i += 1
            continue
        elif ch == "्":
            i += 1
            continue
        else:
            out.append(ch)
            i += 1
            continue

        out.append(cons)
        if i < n and chars[i] == "्":
            i += 1
        elif i < n and chars[i] in _DEVA_MATRAS:
            out.append(_DEVA_MATRAS[chars[i]])
            i += 1
        elif i < n and chars[i] in ("ं", "ँ"):
            out.append("an")
            i += 1
        elif i < n:
            out.append("a")
    return "".join(out)


def _transliterate_place_candidates(text: str) -> List[str]:
    """Produce ordered search variants so Devanagari street names match English OSM indexes."""
    if not re.search(r"[\u0900-\u097F]", text):
        return []
    words = text.strip().split()
    latin = " ".join(_devanagari_word_to_latin(w) for w in words).strip()
    out: List[str] = []
    if latin:
        out.append(latin)
        # In Indian English OSM naming, 'v' and 'w' are frequently swapped (e.g., Vardha -> Wardha)
        w_variant = re.sub(r"\bv", "w", latin)
        if w_variant != latin:
            out.append(w_variant)
    return out


# Cache resolved ElevenLabs voice name -> voice_id
_VOICE_NAME_CACHE: Dict[str, str] = {}


def _clean_destination(raw: str) -> str:
    """Trim leading/trailing English/Hindi/Marathi filler words so geocoding gets the clean place name."""
    dest = raw.strip(" .,!?।")
    # Strip repeated leading filler words (e.g., "to the nearest ", "the ", "a ", "my ", "मुझे ")
    for _ in range(3):
        next_dest = re.sub(
            r"^(?:मुझे|हमें|हमको|मला|आम्हाला|कृपया|plz|please|mujhe\w*|mujhko|hame\w*|humko|mala|amhala|the|a|an|my|our|nearest|closest|near|to|toward|towards|for|location|place)\s+",
            "",
            dest,
            flags=re.IGNORECASE,
        ).strip(" .,!?।")
        if next_dest == dest:
            break
        dest = next_dest
    # Strip repeated trailing filler / transport / postposition phrases
    for _ in range(3):
        next_dest = re.sub(
            r"\s+(?:from\s+here|right\s+now|now|here|there|today|please|plz|by\s+car|by\s+bike|by\s+bus|on\s+foot|walking|cycling|driving|location|place|area|ले\s*चलो|लेकर\s*चलो|ले\s*जाओ|ले\s*जा|जाना\s*है|जाना|जाये|जाएं|चलो|का\s*रास्ता|का\s*मार्ग|के\s*लिए\s*रास्ता|जाने\s*का\s*रास्ता|जाने\s*का\s*मार्ग|कैसे\s*जाऊं|कैसे\s*जाऊँ|कैसे\s*जाऊ|किधर\s*है|कहाँ\s*है|कहा\s*है|तक\s*पहुंचना\s*है|तक\s*पहुँचना\s*है|की\s*तरफ|तक|पे|पर|को|बताओ|बताइए|दिखाओ|बताना|घेऊन\s*जा|ला\s*घेऊन\s*जा|ला\s*जायचे\s*आहे|ला\s*जायचं\s*आहे|ला\s*जायचे|ला\s*जायचं|ला\s*जायचय|जायचे\s*आहे|जायचं\s*आहे|जायचे|जायचं|जायचय|कसे\s*जाऊ|कसं\s*जायचं|कसा\s*जाऊ|कुठे\s*आहे|पर्यंत\s*ने|पर्यंत\s*पोहोचायचे\s*आहे|कडे\s*ने|कडे\s*जायचे|चा\s*रस्ता|चा\s*मार्ग|दाखवा|सांगा|ने|चल|जा|le\s*chalo|le\s*jao|le\s*ja|jana\s*hai|jana|chalo|ka\s*rasta|ka\s*marg|kaise\s*jau|kaise\s*jaun|kahan\s*hai|kidhar\s*hai|tak|pe|la\s*gheun\s*ja|la\s*jayche\s*aahe|la\s*jayche|la\s*jaych|la\s*jaychay|gheun\s*ja|jayche\s*aahe|jayche|jaych|kase\s*jau|kasa\s*jaych|kuthe\s*ahe|cha\s*rasta|cha\s*marg|dakhva|sanga)$",
            "",
            dest,
            flags=re.IGNORECASE,
        ).strip(" .,!?।")
        if next_dest == dest:
            break
        dest = next_dest
    dest = re.sub(r"(?:ला|पर्यंत|कडे|मध्ये|वर|च्या|चे|ची)$", "", dest).strip(" .,!?।")
    return dest


def _parse_intent(text: str) -> tuple[str, str]:
    """Deterministic multilingual intent parser (English, Hindi, Marathi + mixed Hinglish/Marathinglish)."""
    q = " ".join(text.strip().lower().split())
    q = _strip_wake_prefix(q)
    # Strip trailing polite words & punctuation
    q = re.sub(r"[?.!,।]+$", "", q).strip()
    if not q:
        return "HELP", ""

    # 1) Home intents (EN / HI / MR + natural speech variants)
    home_patterns = [
        r"\b(go home|take me home|navigate home|route home|back home|head home|way home|my home|to home)\b",
        r"(घर\s*जाना|घर\s*ले\s*चलो|घर\s*ले\s*जा|घर\s*चलो|घर\s*का\s*रास्ता|घर\s*का\s*मार्ग|घर\s*कैसे\s*जा|घर\s*किधर|मेरा\s*घर|मेरे\s*घर)",
        r"\b(ghar\s*jana|ghar\s*le\s*chalo|ghar\s*chalo|ghar\s*ka\s*rasta|ghar\s*ka\s*marg|ghar\s*le\s*jao|ghar\s*leja|ghar\s*kaise|mere\s*ghar)\b",
        r"(घरी\s*जायच|घरी\s*घेऊन\s*जा|घरी\s*ने|घरी\s*न्यायच|घरचा\s*रस्ता|घरचा\s*मार्ग|घरी\s*चल|घरी\s*कसे\s*जा|घरी\s*कसं\s*जा|माझ्या\s*घरी|माझं\s*घर|माझे\s*घर)",
        r"\b(ghari\s*jaych\w*|ghari\s*gheun\s*ja|ghari\s*ne|ghari\s*chal|gharcha\s*rasta|ghari\s*kas\w*\s*ja|mazhya\s*ghari|majhya\s*ghari)\b",
    ]
    if any(re.search(p, q) for p in home_patterns):
        return "GO_HOME", ""

    # 2) Hazard check intents (EN / HI / MR — check before generic destination matching)
    hazard_patterns = [
        r"\b(hazard|pothole|block|roadblock|obstacle|waterlog|danger|safe|alert|ahead|near me|around me|bad road|broken road)\b",
        r"(खतर|गड्ढ|जाम|रुकावट|पानी|आगे\s+कोई|सुरक्षित|असुरक्षित|रास्ता\s*बंद|सावधान|खराब\s*सड़क|सड़क\s*कैसी|रास्ता\s*कैसा|रोड\s*कैसा)",
        r"(धोका|खड्ड|अडथळ|पाणी|पुढे\s+काही|रस्ता\s*बंद|खराब\s*रस्ता|रस्ता\s*कसा|रस्ता\s*चांगला|रोड\s*कसा|धोके)",
        r"\b(khatr\w*|gaddh\w*|rukawat|paani|rasta\s*band|aage\s+koi|dhok\w*|khadd\w*|adthal\w*|pudhe\s+kahi|surakshit|rasta\s*kasa|rasta\s*changla|road\s*kaisa)\b",
    ]
    if any(re.search(p, q) for p in hazard_patterns):
        return "HAZARDS_AHEAD", ""

    # 3) Help intents (EN / HI / MR)
    help_patterns = [
        r"\b(help|what can you do|commands|who are you|madad|madat)\b",
        r"(मदद|सहायता|मदत|क्या\s*कर\s*सकते|काय\s*करू|कैसे\s*काम\s*करते|कसं\s*वापरायचं)",
    ]
    if any(re.search(p, q) for p in help_patterns):
        return "HELP", ""

    # 4) Destination intents (EN / HI / MR + mixed English place names inside HI/MR sentences)
    dest_patterns = [
        r"(?:i want to go to|want to go to|take me to|go to|navigate to|route to|directions to|how do i get to|way to|head to|take me|show route to|route for|directions for)\s+(.+)",
        r"(?:मुझे|हमें|हमको)\s+(.+?)\s+(?:ले\s*चलो|लेकर\s*चलो|ले\s*जाओ|ले\s*जा|जाना\s*है|जाना|चलो|का\s*रास्ता|का\s*मार्ग|के\s*लिए\s*रास्ता|तक|कैसे\s*जाऊं|कैसे\s*जाऊ|किधर|की\s*तरफ|पे\s*ले)",
        r"(.+?)\s+(?:ले\s*चलो|लेकर\s*चलो|ले\s*जाओ|ले\s*जा|जाना\s*है|जाने\s*का\s*रास्ता|का\s*रास्ता(?:\s*(?:बताओ|बताइए|दिखाओ|बताना))?|का\s*मार्ग(?:\s*(?:बताओ|बताइए|दिखाओ|बताना))?|के\s*लिए\s*रास्ता|कैसे\s*जाऊं|कैसे\s*जाऊँ|कैसे\s*जाऊ|किधर\s*है|कहाँ\s*है|कहा\s*है|की\s*तरफ\s*ले\s*चलो|तक\s*पहुंचना\s*है|तक\s*पहुँचना\s*है|चलो)$",
        r"(?:मला|आम्हाला)\s+(.+?)\s+(?:ला\s*घेऊन\s*जा|ला\s*जायचे|ला\s*जायचं|ला\s*जायचय|घेऊन\s*जा|जायचे|जायचं|जायचय|पर्यंत\s*ने|कडे\s*ने|कडे\s*जायचे|चा\s*रस्ता|चा\s*मार्ग|कसे\s*जाऊ|कसं\s*जायचं|ने|दाखवा)",
        r"(.+?)\s+(?:ला\s*घेऊन\s*जा|ला\s*जायचे\s*आहे|ला\s*जायचं\s*आहे|ला\s*जायचे|ला\s*जायचं|ला\s*जायचय|घेऊन\s*जा|जायचे\s*आहे|जायचं\s*आहे|जायचे|जायचं|जायचय|कसे\s*जाऊ|कसं\s*जायचं|कसा\s*जाऊ|कुठे\s*आहे|पर्यंत\s*ने|कडे\s*ने|चा\s*रस्ता|चा\s*मार्ग|दाखवा|ने\s*मला)$",
        r"(?:mujhe\w*|mujhko|hame\w*|humko)\s+(.+?)\s+(?:le\s*chalo|le\s*jao|le\s*ja|jana\s*hai|jana|chalo|ka\s*rasta|ka\s*marg|kaise\s*jau|tak)",
        r"(?:mala|amhala)\s+(.+?)\s+(?:la\s*gheun\s*ja|la\s*jaych\w*|gheun\s*ja|jaych\w*|kase\s*jau|kasa\s*jaych\w*|ne|cha\s*rasta|cha\s*marg|dakhva)",
        r"(.+?)\s+(?:le\s*chalo|le\s*jao|le\s*ja|jana\s*hai|ka\s*rasta|ka\s*marg|kaise\s*jau|kaise\s*jaun|la\s*gheun\s*ja|la\s*jaych\w*|la\s*ja|gheun\s*ja|jaych\w*|kase\s*jau|kasa\s*jaych\w*|cha\s*rasta|cha\s*marg)$",
        # Handle short direct "destination la / destination tak" commands
        r"^(.{2,60}?)(?:ला|पर्यंत|कडे)$",
    ]
    for pattern in dest_patterns:
        m = re.search(pattern, q)
        if m:
            dest = _clean_destination(m.group(1))
            if not dest:
                continue
            if dest in ("home", "my home", "my house", "घर", "घरी", "ghar", "ghari", "माझ्या घरी", "मेरे घर", "माझं घर", "मेरा घर"):
                return "GO_HOME", ""
            return "GO_DESTINATION", dest

    return "OUT_OF_DOMAIN", q


def _t(lang: str, en: str, hi: str, mr: str) -> str:
    if lang == "hi":
        return hi
    if lang == "mr":
        return mr
    return en


def _match_campus_panorama(query: str, panoramas: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Fuzzy-match internal 360° campus locations (rooms, lobbies, gates not on public maps)."""
    q = " ".join(re.sub(r"[^\w\u0900-\u097F\s]", " ", query.lower()).split())
    if not q or not panoramas:
        return None
    q_tokens = {tok for tok in q.split() if len(tok) >= 2}

    best_node = None
    best_score = 0.0
    for node in panoramas:
        title = " ".join(re.sub(r"[^\w\u0900-\u097F\s]", " ", str(node.get("title") or "").lower()).split())
        desc = " ".join(re.sub(r"[^\w\u0900-\u097F\s]", " ", str(node.get("description") or "").lower()).split())
        if not title:
            continue
        if q == title:
            return node
        score = 0.0
        if q in title or title in q:
            overlap = min(len(q), len(title)) / max(1, max(len(q), len(title)))
            score = max(score, 0.78 + 0.2 * overlap)
        elif q_tokens:
            t_tokens = {tok for tok in f"{title} {desc}".split() if len(tok) >= 2}
            common = q_tokens & t_tokens
            if common:
                score = max(score, len(common) / max(len(q_tokens), len(title.split())))
        if score > best_score:
            best_score = score
            best_node = node

    return best_node if best_score >= 0.5 else None


_CAMPUS_HAZARD_PENALTY = {
    "pothole": 140.0,
    "waterlogging": 150.0,
    "road_obstruction": 170.0,
    "damaged_road": 130.0,
    "dangerous_condition": 160.0,
    "poor_lighting": 110.0,
    "unsafe_crossing": 150.0,
    "other": 100.0,
}


def _find_safest_campus_path_py(
    panoramas: List[Dict[str, Any]],
    hazards: List[Dict[str, Any]],
    start_id: str,
    dest_id: str,
) -> Optional[List[Dict[str, Any]]]:
    """Weighted Dijkstra over the 360° campus graph combining distance + verified hazard penalties."""
    by_id = {str(p.get("panoId")): p for p in panoramas if p.get("panoId")}
    if start_id not in by_id or dest_id not in by_id:
        return None
    if start_id == dest_id:
        return [by_id[start_id]]

    dist = {pid: float("inf") for pid in by_id}
    prev: Dict[str, str] = {}
    visited = set()
    dist[start_id] = 0.0

    while len(visited) < len(by_id):
        curr = min((pid for pid in by_id if pid not in visited), key=lambda k: dist[k], default=None)
        if curr is None or dist[curr] == float("inf") or curr == dest_id:
            break
        visited.add(curr)
        node = by_id[curr]

        neighbors: List[tuple[str, float]] = []
        seen = set()
        for hs in node.get("hotspots") or []:
            tid = str(hs.get("targetPanoId") or "")
            if tid and tid in by_id and tid != curr and tid not in seen:
                seen.add(tid)
                neighbors.append((tid, float(hs.get("distanceMeters") or 25.0)))
        for tid in node.get("linkedPanoIds") or []:
            tid = str(tid)
            if tid in by_id and tid != curr and tid not in seen:
                seen.add(tid)
                neighbors.append((tid, 25.0))

        for tid, base_m in neighbors:
            if tid in visited:
                continue
            tnode = by_id[tid]
            penalty = 0.0
            if tnode.get("latitude") is not None and tnode.get("longitude") is not None:
                tlat, tlng = float(tnode["latitude"]), float(tnode["longitude"])
                for h in hazards:
                    try:
                        d_haz = haversine_distance_meters(tlat, tlng, float(h["latitude"]), float(h["longitude"]))
                    except (KeyError, TypeError, ValueError):
                        continue
                    if d_haz <= 45.0:
                        penalty += _CAMPUS_HAZARD_PENALTY.get(str(h.get("category") or "other").lower(), 100.0)
            alt = dist[curr] + max(5.0, base_m) + penalty
            if alt < dist[tid]:
                dist[tid] = alt
                prev[tid] = curr

    if dest_id not in prev:
        return None
    order: List[Dict[str, Any]] = []
    cur = dest_id
    while cur:
        order.append(by_id[cur])
        if cur == start_id:
            break
        cur = prev.get(cur, "")
    order.reverse()
    return order


def _verified_hazards_for_institute(institute_id: str) -> List[Dict[str, Any]]:
    verified_set = {s.value for s in VERIFIED_MAP_STATUSES}
    reports = repo.list_reports_by_institute(institute_id)
    return [r for r in reports if str(r.get("status", "")) in verified_set]


def _get_saved_home(uid: str) -> Optional[Dict[str, Any]]:
    db = require_firebase_db()
    home = db.reference(f"students/{uid}/homeLocation").get()
    return home if isinstance(home, dict) and "latitude" in home and "longitude" in home else None


@router.get("/home")
def get_home_location(user: AuthenticatedUser = Depends(require_student)):
    try:
        home = _get_saved_home(user.uid)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    return {"home": home}


@router.put("/home")
def save_home_location(
    payload: HomeLocationRequest,
    user: AuthenticatedUser = Depends(require_student),
):
    doc = {
        "label": payload.label.strip(),
        "latitude": round(payload.latitude, 6),
        "longitude": round(payload.longitude, 6),
        "updatedAt": utc_now_iso(),
    }
    try:
        db = require_firebase_db()
        db.reference(f"students/{user.uid}/homeLocation").set(doc)
    except FirebaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    return {"home": doc}


@router.post("/tts")
async def synthesize_elevenlabs_tts(
    payload: AssistantTtsRequest,
    user: AuthenticatedUser = Depends(require_student),
):
    """
    Proxy ElevenLabs Multilingual v2 TTS through the backend so the API key stays private.
    Returns natural `audio/mpeg` bytes for English, Hindi, and Marathi.
    """
    settings = get_settings()
    if not settings.is_elevenlabs_configured:
        raise HTTPException(
            status_code=503,
            detail=(
                "ElevenLabs voice is not configured on the server yet. "
                "Add ELEVENLABS_API_KEY in backend/.env and Render environment variables."
            ),
        )

    text = payload.text.strip()
    raw_voice = settings.ELEVENLABS_VOICE_ID.strip() or "pFZP5JQG7iQjIQuC4Bku"
    model_id = settings.ELEVENLABS_MODEL_ID.strip() or "eleven_multilingual_v2"
    api_key = settings.ELEVENLABS_API_KEY.strip()

    # Allow configuring ELEVENLABS_VOICE_ID by either 20-char ID OR display name (e.g. "Bunty - Angry Young Man")
    voice_id = raw_voice
    if " " in raw_voice or "-" in raw_voice or len(raw_voice) < 15:
        cached_vid = _VOICE_NAME_CACHE.get(raw_voice.lower())
        if cached_vid:
            voice_id = cached_vid
        else:
            try:
                async with httpx.AsyncClient(timeout=10.0) as client:
                    vresp = await client.get(
                        "https://api.elevenlabs.io/v1/voices",
                        headers={"xi-api-key": api_key},
                    )
                if vresp.status_code == 200:
                    target = raw_voice.lower()
                    for v in (vresp.json() or {}).get("voices") or []:
                        name = str(v.get("name") or "").lower()
                        if target == name or target in name:
                            voice_id = str(v.get("voice_id") or raw_voice)
                            _VOICE_NAME_CACHE[target] = voice_id
                            break
            except httpx.HTTPError:
                pass

    cache_key = (voice_id, text)

    cached = _TTS_CACHE.get(cache_key)
    if cached:
        _TTS_CACHE.move_to_end(cache_key)
        return Response(content=cached, media_type="audio/mpeg", headers={"X-TTS-Cache": "hit"})

    url = f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}"
    req_body = {
        "text": text,
        "model_id": model_id,
        "voice_settings": {
            "stability": 0.42,
            "similarity_boost": 0.82,
            "style": 0.35,
            "use_speaker_boost": True,
        },
    }
    headers = {
        "xi-api-key": api_key,
        "Content-Type": "application/json",
        "Accept": "audio/mpeg",
    }

    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(url, json=req_body, headers=headers)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Could not reach ElevenLabs TTS: {exc}")

    if resp.status_code != 200 or not resp.content:
        el_msg = ""
        try:
            j = resp.json()
            d = j.get("detail")
            if isinstance(d, dict):
                el_msg = str(d.get("message") or d.get("status") or "")
            elif isinstance(d, str):
                el_msg = d
        except Exception:
            el_msg = (resp.text or "")[:180]
        raise HTTPException(
            status_code=502,
            detail=(
                f"ElevenLabs HTTP {resp.status_code}: {el_msg}"
                if el_msg
                else f"ElevenLabs TTS error ({resp.status_code}). Check your API key, voice ID, and quota."
            ),
        )

    audio_bytes = resp.content
    _TTS_CACHE[cache_key] = audio_bytes
    while len(_TTS_CACHE) > _TTS_CACHE_MAX:
        _TTS_CACHE.popitem(last=False)

    return Response(content=audio_bytes, media_type="audio/mpeg", headers={"X-TTS-Cache": "miss"})


@router.post("/query")
async def query_campa_assistant(
    payload: AssistantQueryRequest,
    user: AuthenticatedUser = Depends(require_student),
):
    """
    Domain-grounded multilingual voice co-pilot endpoint (English, Hindi, Marathi).
    Never fabricates routes, turn instructions, or roadblocks.
    """
    lang = _resolve_lang(payload.language, payload.query)
    intent, arg = _parse_intent(payload.query)

    if intent == "HELP":
        return {
            "intent": "HELP",
            "language": lang,
            "spoken_reply": _t(
                lang,
                "Hi, I am Campa, your road safety co-pilot. You can ask me: Take me home, Navigate to a place, or Are there any hazards ahead?",
                "नमस्ते, मैं कैंपा हूँ, आपका रोड सेफ्टी को-पायलट। आप बोल सकते हैं: मुझे घर ले चलो, वर्धा रोड ले चलो, या आगे कोई खतरा है?",
                "नमस्कार, मी कॅम्पा आहे, तुमचा रोड सेफ्टी को-पायलट. तुम्ही म्हणू शकता: मला घरी घेऊन जा, वर्धा रोडला घेऊन जा, किंवा पुढे काही धोका आहे का?",
            ),
            "steps": [],
            "hazards_ahead": [],
            "route": None,
        }

    if intent == "OUT_OF_DOMAIN":
        return {
            "intent": "OUT_OF_DOMAIN",
            "language": lang,
            "spoken_reply": _t(
                lang,
                "I can only help with CAMPA WALK road safety, route navigation, and verified hazard alerts. Try saying: Take me home, or Any hazards ahead?",
                "मैं केवल CAMPA WALK रोड सेफ्टी, रूट नेविगेशन और वेरिफाइड खतरों में मदद कर सकता हूँ। बोलकर देखें: घर ले चलो, या आगे कोई खतरा है?",
                "मी फक्त CAMPA WALK रस्ता सुरक्षा, मार्ग मार्गदर्शन आणि तपासलेल्या धोक्यांसाठी मदत करू शकतो. म्हणून पहा: मला घरी घेऊन जा, किंवा पुढे काही धोका आहे का?",
            ),
            "steps": [],
            "hazards_ahead": [],
            "route": None,
        }

    if intent == "HAZARDS_AHEAD":
        try:
            verified = _verified_hazards_for_institute(user.institute_id)
        except FirebaseUnavailableError as exc:
            raise HTTPException(status_code=503, detail=str(exc))

        if payload.current_lat is None or payload.current_lng is None:
            count = len(verified)
            msg = _t(
                lang,
                f"I don't have your GPS location yet, so I cannot measure exact distance. There are currently {count} verified active hazard report{'s' if count != 1 else ''} recorded by your institution.",
                f"अभी मुझे आपकी GPS लोकेशन नहीं मिली है, इसलिए सही दूरी नहीं बता सकता। आपके संस्थान में अभी {count} वेरिफाइड खतरे दर्ज हैं।",
                f"अजून तुमचे GPS लोकेशन मिळाले नाही, त्यामुळे अचूक अंतर सांगता येत नाही. तुमच्या संस्थेत सध्या {count} तपासलेले धोके नोंदवलेले आहेत.",
            )
            return {
                "intent": "HAZARDS_AHEAD",
                "language": lang,
                "spoken_reply": msg,
                "steps": [],
                "hazards_ahead": [],
                "route": None,
            }

        nearby = []
        for h in verified:
            try:
                d = haversine_distance_meters(
                    payload.current_lat,
                    payload.current_lng,
                    float(h["latitude"]),
                    float(h["longitude"]),
                )
            except (KeyError, TypeError, ValueError):
                continue
            if d <= 1000.0:
                nearby.append(
                    {
                        "report_id": h.get("reportId"),
                        "category": h.get("category"),
                        "label": _hazard_label(str(h.get("category")), lang),
                        "location_label": h.get("locationLabel") or "",
                        "latitude": float(h["latitude"]),
                        "longitude": float(h["longitude"]),
                        "distance_meters": round(d, 1),
                    }
                )
        nearby.sort(key=lambda x: x["distance_meters"])

        if not nearby:
            spoken = _t(
                lang,
                "No verified hazards are reported within 1 kilometer of your current position. Please remain alert, as unverified or unreported hazards may still exist.",
                "आपकी लोकेशन से 1 किलोमीटर के अंदर कोई वेरिफाइड खतरा दर्ज नहीं है। कृपया फिर भी सावधान रहें, क्योंकि बिना दर्ज खतरे हो सकते हैं।",
                "तुमच्या ठिकाणापासून 1 किलोमीटरच्या आत कोणताही तपासलेला धोका नोंदवलेला नाही. तरीही काळजीपूर्वक प्रवास करा, कारण न नोंदवलेले धोके असू शकतात.",
            )
        else:
            top = nearby[:3]
            if lang == "hi":
                parts = [
                    f"{item['label']} {_fmt_distance(item['distance_meters'], lang)} दूर"
                    + (f" ({item['location_label']})" if item["location_label"] else "")
                    for item in top
                ]
                spoken = f"सावधान: आपके पास {len(nearby)} वेरिफाइड खतरे हैं। " + "; ".join(parts) + "। सड़क पर ध्यान रखें।"
            elif lang == "mr":
                parts = [
                    f"{item['label']} {_fmt_distance(item['distance_meters'], lang)} वर"
                    + (f" ({item['location_label']})" if item["location_label"] else "")
                    for item in top
                ]
                spoken = f"सावधान: तुमच्या जवळ {len(nearby)} तपासलेले धोके आहेत. " + "; ".join(parts) + ". रस्त्यावर लक्ष ठेवा."
            else:
                parts = [
                    f"{item['label']} {_fmt_distance(item['distance_meters'], lang)} away"
                    + (f" near {item['location_label']}" if item["location_label"] else "")
                    for item in top
                ]
                spoken = (
                    f"Caution: I found {len(nearby)} verified hazard{'s' if len(nearby) != 1 else ''} nearby. "
                    + "; ".join(parts)
                    + ". Keep your eyes on the road."
                )

        return {
            "intent": "HAZARDS_AHEAD",
            "language": lang,
            "spoken_reply": spoken,
            "steps": [],
            "hazards_ahead": nearby,
            "route": None,
        }

    # Route intents: GO_HOME or GO_DESTINATION
    # First check internal 360° campus locations (which are often NOT on public OpenStreetMap!)
    if intent == "GO_DESTINATION":
        clean_arg = _clean_destination(arg) or arg.strip()
        try:
            panoramas = repo.list_panoramas_by_institute(user.institute_id)
        except Exception:
            panoramas = []
        matched_pano = _match_campus_panorama(clean_arg, panoramas)
        if matched_pano:
            try:
                verified_campus = _verified_hazards_for_institute(user.institute_id)
            except Exception:
                verified_campus = []

            pano_id = str(matched_pano.get("panoId") or "")
            pano_title = str(matched_pano.get("title") or clean_arg)
            start_pano = None
            if payload.current_lat is not None and payload.current_lng is not None:
                best_d = float("inf")
                for p in panoramas:
                    if p.get("latitude") is None or p.get("longitude") is None:
                        continue
                    try:
                        d_p = haversine_distance_meters(
                            payload.current_lat, payload.current_lng, float(p["latitude"]), float(p["longitude"])
                        )
                    except (TypeError, ValueError):
                        continue
                    if d_p < best_d:
                        best_d = d_p
                        start_pano = p
            if not start_pano and panoramas:
                start_pano = panoramas[0]

            path_nodes = (
                _find_safest_campus_path_py(panoramas, verified_campus, str(start_pano.get("panoId")), pano_id)
                if start_pano
                else None
            )
            path_titles = [str(n.get("title") or "") for n in path_nodes] if path_nodes else []
            if len(path_titles) >= 2:
                chain = " → ".join(path_titles)
                spoken = _t(
                    lang,
                    f"I found {pano_title} inside your 360 degree campus view. It is an internal campus location not shown on public maps. Follow the easiest and safest path: {chain}.",
                    f"मुझे {pano_title} आपके 360 डिग्री कैंपस व्यू में मिला है। यह कैंपस के अंदर की जगह है। सबसे आसान और सुरक्षित रास्ता: {chain}।",
                    f"मला {pano_title} तुमच्या 360 डिग्री कॅम्पस व्ह्यूमध्ये सापडले आहे. हे कॅम्पसच्या आतील ठिकाण आहे. सर्वात सोपा आणि सुरक्षित मार्ग: {chain}.",
                )
            else:
                spoken = _t(
                    lang,
                    f"I found {pano_title} inside your 360 degree campus view. It is an internal campus location not shown as a public map road. Open the 360 degree guide to view it.",
                    f"मुझे {pano_title} आपके 360 डिग्री कैंपस व्यू में मिला है। यह सामान्य मैप पर नहीं है। इसे देखने के लिए 360 डिग्री गाइड खोलें।",
                    f"मला {pano_title} तुमच्या 360 डिग्री कॅम्पस व्ह्यूमध्ये सापडले आहे. हे सामान्य नकाशावर नाही. पाहण्यासाठी 360 डिग्री गाइड उघडा.",
                )

            return {
                "intent": "CAMPUS_360_LOCATION",
                "language": lang,
                "destination_label": pano_title,
                "panorama_id": pano_id,
                "path_titles": path_titles,
                "detour_used": False,
                "spoken_reply": spoken,
                "steps": [],
                "hazards_ahead": [],
                "route": None,
            }

    if payload.current_lat is None or payload.current_lng is None:
        return {
            "intent": intent,
            "language": lang,
            "spoken_reply": _t(
                lang,
                "I need your live GPS location before I can calculate your route. Please enable location permission and ask again.",
                "रूट बताने के लिए मुझे आपकी लाइव GPS लोकेशन चाहिए। कृपया लोकेशन परमिशन चालू करके दोबारा बोलें।",
                "मार्ग सांगण्यासाठी मला तुमचे लाइव्ह GPS लोकेशन हवे आहे. कृपया लोकेशन परवानगी सुरू करून पुन्हा बोला.",
            ),
            "steps": [],
            "hazards_ahead": [],
            "route": None,
        }

    if intent == "GO_HOME":
        try:
            home = _get_saved_home(user.uid)
        except FirebaseUnavailableError as exc:
            raise HTTPException(status_code=503, detail=str(exc))

        if not home:
            return {
                "intent": "GO_HOME_MISSING",
                "language": lang,
                "spoken_reply": _t(
                    lang,
                    "You have not saved your Home address yet. Please open your Profile and save your Home location first.",
                    "आपने अभी तक अपना घर सेव नहीं किया है। कृपया पहले प्रोफाइल में जाकर अपनी घर की लोकेशन सेव करें।",
                    "तुम्ही अजून तुमचे घर सेव्ह केलेले नाही. कृपया आधी प्रोफाइलमध्ये जाऊन तुमचे घराचे लोकेशन सेव्ह करा.",
                ),
                "steps": [],
                "hazards_ahead": [],
                "route": None,
            }
        dest_lat = float(home["latitude"])
        dest_lng = float(home["longitude"])
        dest_label = home.get("label") or _t(lang, "Home", "घर", "घर")
    else:
        clean_arg = _clean_destination(arg) or arg.strip()
        try:
            city = await reverse_geocode_city(payload.current_lat, payload.current_lng)
            # Build ordered candidates: prefer Latin transliteration first because OSM indexes
            # Indian streets far more accurately in English (avoids e.g. "वर्धा रोड" -> Wardha district 83 km away!)
            latin_variants = _transliterate_place_candidates(clean_arg)
            base_terms: List[str] = []
            for term in [*latin_variants, clean_arg]:
                if term and term.lower() not in [t.lower() for t in base_terms]:
                    base_terms.append(term)

            candidates: List[str] = []
            for term in base_terms:
                if city and city.lower() not in term.lower():
                    candidates.append(f"{term}, {city}")
                candidates.append(term)

            best_place: Optional[Dict[str, Any]] = None
            best_dist = float("inf")
            seen_coords = set()

            for cand in candidates:
                hits = await geocode_place(
                    cand,
                    limit=8,
                    focus_lat=payload.current_lat,
                    focus_lng=payload.current_lng,
                    country_codes="in",
                )
                for h in hits:
                    key = (round(h["lat"], 4), round(h["lng"], 4))
                    if key in seen_coords:
                        continue
                    seen_coords.add(key)
                    d_m = haversine_distance_meters(
                        payload.current_lat, payload.current_lng, h["lat"], h["lng"]
                    )
                    # Prefer results matching the user's real city/district when distances are close
                    d_score = d_m
                    if city and city.lower() in str(h.get("display_name") or "").lower():
                        d_score -= 5000.0
                    if d_score < best_dist:
                        best_dist = d_score
                        best_place = h
                # Stop early once we have a genuine local match within 25 km
                if best_place is not None:
                    actual_d = haversine_distance_meters(
                        payload.current_lat, payload.current_lng, best_place["lat"], best_place["lng"]
                    )
                    if actual_d <= 25000.0:
                        break

            # Final fallback without country filter if nothing matched in India
            if best_place is None:
                fallback_hits = await geocode_place(
                    base_terms[0],
                    limit=5,
                    focus_lat=payload.current_lat,
                    focus_lng=payload.current_lng,
                )
                if fallback_hits:
                    best_place = min(
                        fallback_hits,
                        key=lambda h: haversine_distance_meters(
                            payload.current_lat, payload.current_lng, h["lat"], h["lng"]
                        ),
                    )
            places = [best_place] if best_place else []
        except RoutingServiceError as exc:
            return {
                "intent": "ERROR",
                "language": lang,
                "spoken_reply": _t(
                    lang,
                    f"I could not look up {clean_arg} right now. {exc}",
                    f"अभी {clean_arg} को खोज नहीं पा रहा हूँ। कृपया थोड़ी देर बाद प्रयास करें।",
                    f"सध्या {clean_arg} शोधता येत नाही. कृपया थोड्या वेळाने पुन्हा प्रयत्न करा.",
                ),
                "steps": [],
                "hazards_ahead": [],
                "route": None,
            }
        if not places:
            return {
                "intent": "NOT_FOUND",
                "language": lang,
                "spoken_reply": _t(
                    lang,
                    f"I could not find a location called {clean_arg}. Please try a clearer place name.",
                    f"मुझे {clean_arg} नाम की कोई जगह नहीं मिली। कृपया साफ नाम बताएं।",
                    f"मला {clean_arg} नावाचे ठिकाण सापडले नाही. कृपया स्पष्ट नाव सांगा.",
                ),
                "steps": [],
                "hazards_ahead": [],
                "route": None,
            }
        dest_lat = float(places[0]["lat"])
        dest_lng = float(places[0]["lng"])
        dest_label = places[0].get("display_name", clean_arg).split(",")[0]

    category = payload.travel_category
    if category is None:
        try:
            category = TravelCategory(user.preferred_travel_category or "pedestrian")
        except ValueError:
            category = TravelCategory.PEDESTRIAN

    try:
        route = await fetch_ors_route_with_instructions(
            origin_lat=payload.current_lat,
            origin_lng=payload.current_lng,
            dest_lat=dest_lat,
            dest_lng=dest_lng,
            travel_category=category,
        )
    except UnsupportedProfileError:
        return {
            "intent": "UNSUPPORTED_PROFILE",
            "language": lang,
            "spoken_reply": _t(
                lang,
                f"OpenRouteService does not provide a dedicated voice routing profile for {category.value.replace('_', ' ')}. Please switch to pedestrian, cyclist, or car mode.",
                "अभी चुने गए वाहन प्रकार के लिए अलग वॉइस रूट उपलब्ध नहीं है। कृपया पैदल, साइकिल या कार मोड चुनें।",
                "सध्या निवडलेल्या प्रवास प्रकारासाठी स्वतंत्र व्हॉइस मार्ग उपलब्ध नाही. कृपया पायी, सायकल किंवा कार मोड निवडा.",
            ),
            "steps": [],
            "hazards_ahead": [],
            "route": None,
        }
    except RoutingServiceError as exc:
        return {
            "intent": "ERROR",
            "language": lang,
            "spoken_reply": _t(
                lang,
                f"I could not fetch a live route right now. {exc}",
                "अभी लाइव रूट नहीं मिल पा रहा है। कृपया थोड़ी देर बाद दोबारा कोशिश करें।",
                "सध्या लाइव्ह मार्ग मिळत नाही. कृपया थोड्या वेळाने पुन्हा प्रयत्न करा.",
            ),
            "steps": [],
            "hazards_ahead": [],
            "route": None,
        }

    verified = _verified_hazards_for_institute(user.institute_id)
    polyline = route["coordinates"]
    on_route_hazards: List[Dict[str, Any]] = []
    for h in verified:
        try:
            hlat, hlng = float(h["latitude"]), float(h["longitude"])
        except (KeyError, TypeError, ValueError):
            continue
        dist_to_line = min_distance_to_polyline_meters(hlat, hlng, polyline)
        if dist_to_line <= 150.0:
            dist_from_user = haversine_distance_meters(
                payload.current_lat, payload.current_lng, hlat, hlng
            )
            on_route_hazards.append(
                {
                    "report_id": h.get("reportId"),
                    "category": h.get("category"),
                    "label": _hazard_label(str(h.get("category")), lang),
                    "location_label": h.get("locationLabel") or "",
                    "latitude": hlat,
                    "longitude": hlng,
                    "distance_from_route_meters": round(dist_to_line, 1),
                    "distance_from_user_meters": round(dist_from_user, 1),
                }
            )
    on_route_hazards.sort(key=lambda x: x["distance_from_user_meters"])

    detour_used = False
    if on_route_hazards:
        avoid_poly, _ = build_avoid_multipolygon(
            [
                {
                    "report_id": x["report_id"],
                    "status": "VERIFIED",
                    "latitude": x["latitude"],
                    "longitude": x["longitude"],
                }
                for x in on_route_hazards
                if x["distance_from_route_meters"] <= 85.0
            ],
            origin_lat=payload.current_lat,
            origin_lng=payload.current_lng,
            dest_lat=dest_lat,
            dest_lng=dest_lng,
        )
        if avoid_poly:
            try:
                detour_route = await fetch_ors_route_with_instructions(
                    origin_lat=payload.current_lat,
                    origin_lng=payload.current_lng,
                    dest_lat=dest_lat,
                    dest_lng=dest_lng,
                    travel_category=category,
                    avoid_polygons=avoid_poly,
                )
                route = detour_route
                detour_used = True
            except RoutingServiceError:
                detour_used = False

    dist_text = _fmt_distance(route["distance_meters"], lang)
    dur_text = _fmt_duration(route["duration_seconds"], lang)
    first_step = route["steps"][0]["instruction"] if route["steps"] else ""

    if detour_used:
        first_haz = on_route_hazards[0]
        spoken = _t(
            lang,
            f"Caution: there is a verified {first_haz['label']} along the normal path, so I rerouted you around it to {dest_label}. Distance is {dist_text}, about {dur_text}.",
            f"सावधान: सामान्य रास्ते पर वेरिफाइड {first_haz['label']} है, इसलिए मैंने आपको {dest_label} के लिए वैकल्पिक रास्ते से मोड़ा है। दूरी {dist_text} है, समय लगभग {dur_text} लगेगा।",
            f"सावधान: नेहमीच्या रस्त्यावर तपासलेला {first_haz['label']} आहे, म्हणून मी तुम्हाला {dest_label} साठी पर्यायी मार्ग दिला आहे. अंतर {dist_text} आहे, सुमारे {dur_text} लागतील.",
        )
    elif on_route_hazards:
        first_haz = on_route_hazards[0]
        spoken = _t(
            lang,
            f"Route to {dest_label} is {dist_text}, about {dur_text}. Warning: {len(on_route_hazards)} verified hazard{'s are' if len(on_route_hazards) != 1 else ' is'} near your path, starting with {first_haz['label']} {_fmt_distance(first_haz['distance_from_user_meters'], lang)} away.",
            f"{dest_label} की दूरी {dist_text} है, लगभग {dur_text} लगेंगे। चेतावनी: रास्ते पर {len(on_route_hazards)} वेरिफाइड खतरे हैं, पहला {first_haz['label']} {_fmt_distance(first_haz['distance_from_user_meters'], lang)} आगे है।",
            f"{dest_label} चे अंतर {dist_text} आहे, सुमारे {dur_text} लागतील. चेतावणी: मार्गावर {len(on_route_hazards)} तपासलेले धोके आहेत, पहिला {first_haz['label']} {_fmt_distance(first_haz['distance_from_user_meters'], lang)} पुढे आहे.",
        )
    else:
        spoken = _t(
            lang,
            f"Route to {dest_label} is {dist_text}, about {dur_text}. No verified hazards are reported on this path.",
            f"{dest_label} की दूरी {dist_text} है, लगभग {dur_text} लगेंगे। इस रास्ते पर कोई वेरिफाइड खतरा दर्ज नहीं है।",
            f"{dest_label} चे अंतर {dist_text} आहे, सुमारे {dur_text} लागतील. या मार्गावर कोणताही तपासलेला धोका नोंदवलेला नाही.",
        )

    if first_step:
        spoken += _t(
            lang,
            f" First step: {first_step}.",
            f" पहला निर्देश: {first_step}।",
            f" पहिली सूचना: {first_step}.",
        )

    return {
        "intent": intent,
        "language": lang,
        "destination_label": dest_label,
        "detour_used": detour_used,
        "spoken_reply": spoken,
        "steps": route["steps"],
        "hazards_ahead": on_route_hazards,
        "route": {
            "route_id": route["route_id"],
            "distance_meters": route["distance_meters"],
            "duration_seconds": route["duration_seconds"],
            "coordinates": route["coordinates"],
            "is_hazard_detour": route["is_hazard_detour"],
        },
        "disclaimer": _t(
            lang,
            "Campa is an assistive voice guide. Always keep your eyes on the road and follow traffic laws.",
            "कैंपा एक सहायक वॉइस गाइड है। हमेशा सड़क पर ध्यान रखें और यातायात नियमों का पालन करें।",
            "कॅम्पा हा सहाय्यक व्हॉइस गाइड आहे. नेहमी रस्त्यावर लक्ष ठेवा आणि वाहतूक नियमांचे पालन करा.",
        ),
    }
