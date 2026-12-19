package com.campawalk.app

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

data class RouteStep(
    val instruction: String,
    val distanceMeters: Double,
    val lat: Double?,
    val lng: Double?
)

data class HazardItem(
    val reportId: String,
    val label: String,
    val locationLabel: String,
    val lat: Double,
    val lng: Double,
    val distanceMeters: Double
)

data class AssistantResponse(
    val ok: Boolean,
    val intent: String,
    val spokenReply: String,
    val destinationLabel: String,
    val steps: List<RouteStep>,
    val hazardsAhead: List<HazardItem>,
    val hasRoute: Boolean,
    val errorCode: Int = 0
)

/**
 * Shared native client for calling CAMPA WALK's FastAPI `/api/v1/assistant/query`
 * endpoint from `CampaAssistantActivity` and `CampaWakeService`.
 */
object CampaBackendClient {
    private const val TAG = "CampaBackendClient"
    private const val PREFS = "campa_assistant_prefs"
    private const val KEY_API_BASE = "api_base_url"
    private const val KEY_ID_TOKEN = "id_token"
    private const val KEY_DEFAULT_EVER_SET = "default_assistant_ever_set"
    private const val DEFAULT_API_BASE = "https://campawalk.onrender.com"

    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())

    fun saveAuth(context: Context, apiBaseUrl: String?, idToken: String?) {
        val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val editor = prefs.edit()
        if (!apiBaseUrl.isNullOrBlank()) {
            editor.putString(KEY_API_BASE, apiBaseUrl.trim().trimEnd('/'))
        }
        if (!idToken.isNullOrBlank()) {
            editor.putString(KEY_ID_TOKEN, idToken.trim())
        }
        editor.apply()
    }

    fun getApiBase(context: Context): String {
        val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val saved = prefs.getString(KEY_API_BASE, null)?.trim()?.trimEnd('/')
        return if (!saved.isNullOrBlank()) saved else DEFAULT_API_BASE
    }

    fun getIdToken(context: Context): String {
        val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return prefs.getString(KEY_ID_TOKEN, "")?.trim() ?: ""
    }

    fun markDefaultAssistantEverSet(context: Context) {
        val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        prefs.edit().putBoolean(KEY_DEFAULT_EVER_SET, true).apply()
    }

    fun wasDefaultAssistantEverSet(context: Context): Boolean {
        val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return prefs.getBoolean(KEY_DEFAULT_EVER_SET, false)
    }

    fun hasWakePhrase(raw: String): Boolean {
        val lower = raw.lowercase()
        return listOf(
            "hey campa", "ok campa", "okay campa", "hi campa",
            "hey camper", "ok camper", "hi camper",
            "hey kampa", "ok kampa", "hi kampa",
            "hey compass", "a campa", "hey campus"
        ).any { lower.contains(it) }
    }

    fun stripWakePhrase(raw: String): String {
        val regex = Regex(
            "(?i)^.*?(?:hey|ok|okay|hi|a)\\s+(?:campa|camper|kampa|compass|campus)[,\\s.]*",
            setOf(RegexOption.IGNORE_CASE)
        )
        return raw.replace(regex, "").trim()
    }

    fun getBestLastLocation(context: Context): Location? {
        val fine = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!fine && !coarse) return null

        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
        val providers = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) add(LocationManager.FUSED_PROVIDER)
            add(LocationManager.GPS_PROVIDER)
            add(LocationManager.NETWORK_PROVIDER)
            add(LocationManager.PASSIVE_PROVIDER)
        }
        var best: Location? = null
        for (p in providers) {
            try {
                val loc = lm.getLastKnownLocation(p) ?: continue
                if (best == null || loc.time > best.time) {
                    best = loc
                }
            } catch (_: SecurityException) {
            } catch (_: IllegalArgumentException) {
            }
        }
        return best
    }

    fun queryAssistant(
        context: Context,
        query: String,
        onResult: (AssistantResponse) -> Unit
    ) {
        val appCtx = context.applicationContext
        val apiBase = getApiBase(appCtx)
        val idToken = getIdToken(appCtx)

        if (idToken.isBlank()) {
            mainHandler.post {
                onResult(
                    AssistantResponse(
                        ok = false,
                        intent = "AUTH_REQUIRED",
                        spokenReply = "Please open CAMPA WALK and sign in as a student first so I can access your routes and hazard alerts.",
                        destinationLabel = "",
                        steps = emptyList(),
                        hazardsAhead = emptyList(),
                        hasRoute = false,
                        errorCode = 401
                    )
                )
            }
            return
        }

        val loc = getBestLastLocation(appCtx)

        executor.execute {
            var conn: HttpURLConnection? = null
            try {
                val url = URL("$apiBase/api/v1/assistant/query")
                conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 20000
                    readTimeout = 35000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("Accept", "application/json")
                    setRequestProperty("Authorization", "Bearer $idToken")
                }

                val payload = JSONObject().apply {
                    put("query", query.trim())
                    if (loc != null) {
                        put("current_lat", loc.latitude)
                        put("current_lng", loc.longitude)
                    }
                }

                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                    writer.write(payload.toString())
                    writer.flush()
                }

                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val body = stream?.let { BufferedReader(InputStreamReader(it, Charsets.UTF_8)).use { r -> r.readText() } } ?: ""

                if (code == 401 || code == 403) {
                    val res = AssistantResponse(
                        ok = false,
                        intent = "AUTH_EXPIRED",
                        spokenReply = "Your CAMPA WALK session expired. Please open the app once to refresh your sign-in.",
                        destinationLabel = "",
                        steps = emptyList(),
                        hazardsAhead = emptyList(),
                        hasRoute = false,
                        errorCode = code
                    )
                    mainHandler.post { onResult(res) }
                    return@execute
                }

                if (code !in 200..299) {
                    val detail = try {
                        JSONObject(body).optString("detail", "")
                    } catch (_: Exception) {
                        ""
                    }
                    val res = AssistantResponse(
                        ok = false,
                        intent = "ERROR",
                        spokenReply = if (detail.isNotBlank()) detail else "CAMPA WALK backend returned an error ($code). Please try again.",
                        destinationLabel = "",
                        steps = emptyList(),
                        hazardsAhead = emptyList(),
                        hasRoute = false,
                        errorCode = code
                    )
                    mainHandler.post { onResult(res) }
                    return@execute
                }

                val json = JSONObject(body)
                val spoken = json.optString("spoken_reply", "I checked your route.")
                val intent = json.optString("intent", "")
                val destLabel = json.optString("destination_label", "")
                val hasRoute = json.optJSONObject("route") != null

                val stepsList = parseSteps(json.optJSONArray("steps"))
                val hazardsList = parseHazards(json.optJSONArray("hazards_ahead"))

                val res = AssistantResponse(
                    ok = true,
                    intent = intent,
                    spokenReply = spoken,
                    destinationLabel = destLabel,
                    steps = stepsList,
                    hazardsAhead = hazardsList,
                    hasRoute = hasRoute
                )
                mainHandler.post { onResult(res) }
            } catch (e: Exception) {
                Log.e(TAG, "Assistant query failed", e)
                val res = AssistantResponse(
                    ok = false,
                    intent = "NETWORK_ERROR",
                    spokenReply = "I could not reach the CAMPA WALK server right now. Check your internet connection and try again.",
                    destinationLabel = "",
                    steps = emptyList(),
                    hazardsAhead = emptyList(),
                    hasRoute = false
                )
                mainHandler.post { onResult(res) }
            } finally {
                conn?.disconnect()
            }
        }
    }

    private fun parseSteps(arr: JSONArray?): List<RouteStep> {
        if (arr == null) return emptyList()
        val out = mutableListOf<RouteStep>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            out.add(
                RouteStep(
                    instruction = o.optString("instruction", ""),
                    distanceMeters = o.optDouble("distance_meters", 0.0),
                    lat = if (o.has("lat") && !o.isNull("lat")) o.optDouble("lat") else null,
                    lng = if (o.has("lng") && !o.isNull("lng")) o.optDouble("lng") else null
                )
            )
        }
        return out
    }

    private fun parseHazards(arr: JSONArray?): List<HazardItem> {
        if (arr == null) return emptyList()
        val out = mutableListOf<HazardItem>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            out.add(
                HazardItem(
                    reportId = o.optString("report_id", ""),
                    label = o.optString("label", "road hazard"),
                    locationLabel = o.optString("location_label", ""),
                    lat = o.optDouble("latitude", 0.0),
                    lng = o.optDouble("longitude", 0.0),
                    distanceMeters = o.optDouble("distance_meters", o.optDouble("distance_from_user_meters", 0.0))
                )
            )
        }
        return out
    }

    fun stepsToJson(steps: List<RouteStep>): String {
        val arr = JSONArray()
        steps.forEach { s ->
            arr.put(JSONObject().apply {
                put("instruction", s.instruction)
                put("distance_meters", s.distanceMeters)
                if (s.lat != null) put("lat", s.lat)
                if (s.lng != null) put("lng", s.lng)
            })
        }
        return arr.toString()
    }

    fun hazardsToJson(hazards: List<HazardItem>): String {
        val arr = JSONArray()
        hazards.forEach { h ->
            arr.put(JSONObject().apply {
                put("report_id", h.reportId)
                put("label", h.label)
                put("location_label", h.locationLabel)
                put("latitude", h.lat)
                put("longitude", h.lng)
                put("distance_meters", h.distanceMeters)
            })
        }
        return arr.toString()
    }

    fun parseStepsJson(raw: String?): List<RouteStep> {
        if (raw.isNullOrBlank()) return emptyList()
        return try { parseSteps(JSONArray(raw)) } catch (_: Exception) { emptyList() }
    }

    fun parseHazardsJson(raw: String?): List<HazardItem> {
        if (raw.isNullOrBlank()) return emptyList()
        return try { parseHazards(JSONArray(raw)) } catch (_: Exception) { emptyList() }
    }
}
