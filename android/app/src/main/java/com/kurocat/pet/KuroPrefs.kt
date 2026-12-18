package com.kurocat.pet

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

data class KuroSkinOption(
    val id: String,
    val emoji: String,
    val name: String,
    val accentHex: Int
)

data class KuroNameTagEntry(
    val hidden: Boolean = false,
    val name: String = "",
    val material: String = "silver"
)

data class KuroFishingState(
    val active: Boolean = false,
    val ruleMode: String = "casual",
    val playMode: String = "companion",
    val reelMode: String = "bar",
    val sceneId: String = "boat",
    val typingCountEnabled: Boolean = false,
    val keysPerCast: Int = 500,
    val typingProgress: Int = 0,
    val typingTotalKeys: Int = 0,
    val fishingCasts: Int = 5,
    val caughtCount: Int = 0,
    val perfectCount: Int = 0,
    val luckyCastsLeft: Int = 0,
    val treatChicken: Int = 2,
    val treatSalmon: Int = 2,
    val treatLobster: Int = 2,
    val crownUnlocked: Boolean = false,
    val wearCrown: Boolean = false,
    val goldRodUnlocked: Boolean = false,
    val useGoldRod: Boolean = false,
    val diamondCrownUnlocked: Boolean = false,
    val wearDiamondCrown: Boolean = false,
    val diamondRodUnlocked: Boolean = false,
    val useDiamondRod: Boolean = false,
    val dexDrumstick: Int = 0,
    val dexSalmon: Int = 0,
    val dexLobster: Int = 0,
    val dexCrown: Int = 0,
    val dexDiamondCrown: Int = 0,
    val extraDexCounts: Map<String, Int> = emptyMap(),
) {
    fun treatStock(flavor: String): Int = when (flavor) {
        "salmon" -> treatSalmon
        "lobster" -> treatLobster
        else -> treatChicken
    }
}

data class KuroKnittingState(
    val enabled: Boolean = true,
    val totalSeconds: Double = 0.0,
    val santaHatUnlocked: Boolean = false,
    val wearSantaHat: Boolean = false,
    val santaHatBubbleDismissed: Boolean = false,
    val sessionsCount: Int = 0,
)

object KuroPrefs {
    private const val PREF_NAME = "kurocat_prefs"
    private const val KEY_FISHING_STATE = "fishing_state_v1"
    private const val KEY_FISHING_STATE_BAK = "fishing_state_v1_bak"
    private const val KEY_KNITTING_STATE = "knitting_state_v1"
    private const val KEY_KNITTING_STATE_BAK = "knitting_state_v1_bak"
    private const val PROGRESS_DIR_NAME = "kurocat_progress"
    private const val FISHING_FILE_NAME = "fishing.json"
    private const val KNITTING_FILE_NAME = "knitting.json"
    const val KEYS_PER_FISHING_CAST = 500
    const val INITIAL_FISHING_CASTS = 5
    const val KNITTING_TARGET_SECONDS = 5400.0

    private val progressLock = Any()
    private val progressWriteSeq = AtomicInteger(0)
    private var fishingFileHydrated = false
    private var knittingFileHydrated = false
    private val progressIoExecutor: ExecutorService = Executors.newSingleThreadExecutor { r ->
        Thread(r, "kuro-progress-io").apply { isDaemon = true }
    }

    val SKINS = listOf(
        KuroSkinOption("black", "🐈‍⬛", "小黑猫", 0xFFC8F538.toInt()),
        KuroSkinOption("ragdoll", "🐱", "布偶猫", 0xFF7AC7FF.toInt()),
        KuroSkinOption("orange-tabby", "🍊", "大橘猫", 0xFFFFAE42.toInt()),
        KuroSkinOption("calico", "🌸", "三花猫", 0xFFFF88B5.toInt()),
        KuroSkinOption("tuxedo", "🐄", "奶牛猫", 0xFFD8E2F0.toInt()),
        KuroSkinOption("siamese", "🤎", "暹罗猫", 0xFFD4A373.toInt()),
        KuroSkinOption("dafeiyu", "🐳", "大肥鱼", 0xFF5CC8FF.toInt()),
        KuroSkinOption("naiwa", "", "奶蛙", 0xFFFFE14D.toInt()),
    )

    private fun sp(ctx: Context) = ctx.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)

    fun getLanguage(ctx: Context): String = sp(ctx).getString("language", "auto") ?: "auto"
    fun setLanguage(ctx: Context, v: String) = sp(ctx).edit().putString("language", v).apply()

    fun getBreed(ctx: Context): String = sp(ctx).getString("breed", "black") ?: "black"
    fun setBreed(ctx: Context, v: String) = sp(ctx).edit().putString("breed", v).apply()

    fun getRenderMode(ctx: Context): String =
        when (val v = sp(ctx).getString("render_mode", "2d")) {
            "3d", "3d-flat", "2d" -> v
            else -> "2d"
        }

    fun setRenderMode(ctx: Context, v: String) {
        val norm = if (v == "3d" || v == "3d-flat") v else "2d"
        sp(ctx).edit().putString("render_mode", norm).apply()
    }

    fun getCollarColor(ctx: Context): String =
        when (val v = sp(ctx).getString("collar_color", "none")) {
            "red", "blue", "pink", "green" -> v
            else -> "none"
        }

    fun setCollarColor(ctx: Context, v: String) {
        val norm = if (v in setOf("red", "blue", "pink", "green")) v else "none"
        sp(ctx).edit().putString("collar_color", norm).apply()
    }

    private val VALID_TAG_MATERIALS = setOf(
        "silver", "gold", "rose", "cobalt", "obsidian", "cream", "crimson"
    )

    private fun normalizeTagName(raw: String): String {
        val cleaned = raw.trim().replace(Regex("\\s+"), " ")
        if (cleaned.isEmpty()) return ""
        val sb = StringBuilder()
        var cpCount = 0
        var i = 0
        while (i < cleaned.length && cpCount < 8) {
            val cp = cleaned.codePointAt(i)
            sb.appendCodePoint(cp)
            i += Character.charCount(cp)
            cpCount++
        }
        return sb.toString()
    }

    private fun normalizeTagMaterial(raw: String?): String {
        val norm = raw?.trim()?.lowercase() ?: "silver"
        return if (norm in VALID_TAG_MATERIALS) norm else "silver"
    }

    private fun loadCatNameTagsJson(ctx: Context): JSONObject {
        val raw = sp(ctx).getString("cat_name_tags", null) ?: return JSONObject()
        return try {
            JSONObject(raw)
        } catch (_: Throwable) {
            JSONObject()
        }
    }

    fun getCatNameTagEntry(ctx: Context, catId: String): KuroNameTagEntry {
        val id = catId.trim().ifEmpty { "black" }
        val map = loadCatNameTagsJson(ctx)
        val obj = map.optJSONObject(id) ?: return KuroNameTagEntry()
        return KuroNameTagEntry(
            hidden = obj.optBoolean("hidden", false),
            name = normalizeTagName(obj.optString("name", "")),
            material = normalizeTagMaterial(obj.optString("material", "silver")),
        )
    }

    fun isNameTagHidden(ctx: Context, catId: String): Boolean =
        getCatNameTagEntry(ctx, catId).hidden

    fun setNameTagHidden(ctx: Context, catId: String, hidden: Boolean) {
        val id = catId.trim().ifEmpty { "black" }
        if (id == "dafeiyu") return
        val map = loadCatNameTagsJson(ctx)
        val cur = map.optJSONObject(id)
        val next = JSONObject().apply {
            put("hidden", hidden)
            if (cur != null && cur.has("name")) {
                put("name", normalizeTagName(cur.optString("name", "")))
            }
            put("material", normalizeTagMaterial(cur?.optString("material", "silver")))
        }
        map.put(id, next)
        sp(ctx).edit().putString("cat_name_tags", map.toString()).apply()
    }

    fun getCatNameTagsJsonObject(ctx: Context): JSONObject {
        val raw = loadCatNameTagsJson(ctx)
        val out = JSONObject()
        val keys = raw.keys()
        while (keys.hasNext()) {
            val k = keys.next().trim()
            if (k.isEmpty() || k == "dafeiyu") continue
            val obj = raw.optJSONObject(k) ?: continue
            val clean = JSONObject().apply {
                put("hidden", obj.optBoolean("hidden", false))
                if (obj.has("name")) {
                    put("name", normalizeTagName(obj.optString("name", "")))
                }
                put("material", normalizeTagMaterial(obj.optString("material", "silver")))
            }
            out.put(k, clean)
        }
        return out
    }

    fun isLaoWuHandoverEnabled(ctx: Context): Boolean = sp(ctx).getBoolean("lao_wu_handover", true)
    fun setLaoWuHandoverEnabled(ctx: Context, v: Boolean) =
        sp(ctx).edit().putBoolean("lao_wu_handover", v).apply()

    fun normalizeTreatFlavor(raw: String?): String =
        when (raw) {
            "salmon", "lobster" -> raw
            else -> "chicken"
        }

    fun getTreatFlavor(ctx: Context): String =
        normalizeTreatFlavor(sp(ctx).getString("treat_flavor", "chicken"))

    fun setTreatFlavor(ctx: Context, v: String) {
        val norm = normalizeTreatFlavor(v)
        sp(ctx).edit().putString("treat_flavor", norm).apply()
    }

    // ---- Durable Progress File Mirror Helpers (Issue #243 Parity with Desktop progress.rs) ----

    private fun progressFile(ctx: Context, fileName: String): File =
        File(File(ctx.applicationContext.filesDir, PROGRESS_DIR_NAME), fileName)

    private fun parseValidJsonObj(raw: String?, validator: (JSONObject) -> Boolean): JSONObject? {
        if (raw.isNullOrBlank()) return null
        val trimmed = raw.trimStart('\uFEFF').trim()
        if (trimmed.isEmpty()) return null
        return try {
            val obj = JSONObject(trimmed)
            if (validator(obj)) obj else null
        } catch (_: Throwable) {
            null
        }
    }

    private fun readValidJsonFromFile(file: File, validator: (JSONObject) -> Boolean): JSONObject? {
        if (!file.isFile) return null
        return try {
            val text = file.readText(Charsets.UTF_8)
            parseValidJsonObj(text, validator)
        } catch (_: Throwable) {
            null
        }
    }

    private fun readValidJsonFromFileWithBackup(
        primary: File,
        validator: (JSONObject) -> Boolean
    ): JSONObject? {
        readValidJsonFromFile(primary, validator)?.let { return it }
        val bak = File(primary.parentFile, "${primary.name}.bak")
        return readValidJsonFromFile(bak, validator)
    }

    private fun atomicWriteBytes(target: File, bytes: ByteArray) {
        val parent = target.parentFile
        if (parent != null && !parent.exists()) {
            parent.mkdirs()
        }
        val seq = progressWriteSeq.incrementAndGet()
        val tmp = File(parent, "${target.name}.$seq.tmp")
        try {
            FileOutputStream(tmp).use { fos ->
                fos.write(bytes)
                runCatching { fos.fd.sync() }
            }
            if (tmp.renameTo(target)) {
                return
            }
            if (target.exists()) {
                target.delete()
                if (tmp.renameTo(target)) {
                    return
                }
            }
            FileOutputStream(target).use { fos ->
                fos.write(bytes)
                runCatching { fos.fd.sync() }
            }
        } catch (_: Throwable) {
            // Best-effort secondary mirror; SharedPreferences remains primary durable store
        } finally {
            if (tmp.exists()) {
                runCatching { tmp.delete() }
            }
        }
    }

    private fun writeProgressFileAsync(
        appCtx: Context,
        fileName: String,
        json: String,
        validator: (JSONObject) -> Boolean
    ) {
        val bytes = json.toByteArray(Charsets.UTF_8)
        progressIoExecutor.execute {
            try {
                val primary = progressFile(appCtx, fileName)
                val bak = File(primary.parentFile, "$fileName.bak")
                if (readValidJsonFromFile(primary, validator) != null) {
                    val prevBytes = runCatching { primary.readBytes() }.getOrNull()
                    if (prevBytes != null && prevBytes.isNotEmpty() && !prevBytes.contentEquals(bytes)) {
                        atomicWriteBytes(bak, prevBytes)
                    }
                }
                atomicWriteBytes(primary, bytes)
                if (readValidJsonFromFile(bak, validator) == null) {
                    atomicWriteBytes(bak, bytes)
                }
            } catch (_: Throwable) {
            }
        }
    }

    // ---- 3D & 2D Sailboat Fishing Persistent State (Desktop V5.2.2 Monotonic Parity, #243) ----

    private val CORE_FISHING_DEX_KEYS = setOf("drumstick", "salmon", "lobster", "crown", "diamond_crown")
    private val LIVE_FISH_DEX_KEYS = listOf(
        "puffer", "turtle", "koi", "octopus", "crab",
        "arowana", "manta", "narwhal", "angler", "oarfish"
    )

    private fun isValidFishingJsonObj(obj: JSONObject): Boolean =
        obj.has("dexCounts") ||
            obj.has("crownUnlocked") ||
            obj.has("diamondCrownUnlocked") ||
            obj.has("caughtCount") ||
            obj.has("goldRodUnlocked") ||
            obj.has("diamondRodUnlocked") ||
            obj.has("treatBag") ||
            obj.has("typingTotalKeys")

    private fun normalizeFishingRuleMode(raw: String?, legacyTypingEnabled: Boolean = false): String =
        when (raw) {
            "focus", "anti_slack", "anti-slack" -> "focus"
            else -> "casual"
        }

    fun hasFishingProgress(state: KuroFishingState): Boolean =
        state.caughtCount > 0 ||
            state.perfectCount > 0 ||
            state.typingTotalKeys > 0 ||
            state.typingProgress > 0 ||
            state.crownUnlocked ||
            state.goldRodUnlocked ||
            state.diamondCrownUnlocked ||
            state.diamondRodUnlocked ||
            state.dexDrumstick > 0 ||
            state.dexSalmon > 0 ||
            state.dexLobster > 0 ||
            state.dexCrown > 0 ||
            state.dexDiamondCrown > 0 ||
            state.extraDexCounts.values.any { it > 0 }

    private fun hasStrictFishingGain(merged: KuroFishingState, baseline: KuroFishingState): Boolean =
        merged.caughtCount > baseline.caughtCount ||
            merged.perfectCount > baseline.perfectCount ||
            merged.typingTotalKeys > baseline.typingTotalKeys ||
            (merged.crownUnlocked && !baseline.crownUnlocked) ||
            (merged.goldRodUnlocked && !baseline.goldRodUnlocked) ||
            (merged.diamondCrownUnlocked && !baseline.diamondCrownUnlocked) ||
            (merged.diamondRodUnlocked && !baseline.diamondRodUnlocked) ||
            merged.dexDrumstick > baseline.dexDrumstick ||
            merged.dexSalmon > baseline.dexSalmon ||
            merged.dexLobster > baseline.dexLobster ||
            merged.dexCrown > baseline.dexCrown ||
            merged.dexDiamondCrown > baseline.dexDiamondCrown ||
            merged.extraDexCounts.any { (k, v) -> v > (baseline.extraDexCounts[k] ?: 0) }

    private fun sanitizeExtraDexCounts(raw: Map<String, Int>): Map<String, Int> {
        val out = LinkedHashMap<String, Int>()
        for (k in LIVE_FISH_DEX_KEYS) {
            out[k] = (raw[k] ?: 0).coerceAtLeast(0)
        }
        for ((k, v) in raw) {
            val cleanKey = k.trim()
            if (cleanKey.isEmpty() || cleanKey in CORE_FISHING_DEX_KEYS) continue
            val cleanVal = v.coerceAtLeast(0)
            if (cleanVal > 0 || cleanKey in out) {
                out[cleanKey] = cleanVal
            }
        }
        return out
    }

    private fun sanitizeFishingState(state: KuroFishingState): KuroFishingState {
        val dexCrown = state.dexCrown.coerceAtLeast(0)
        val crownUnlocked = state.crownUnlocked || dexCrown > 0
        val goldRodUnlocked = state.goldRodUnlocked || crownUnlocked
        val dexDiamondCrown = state.dexDiamondCrown.coerceAtLeast(0)
        val diamondCrownUnlocked = state.diamondCrownUnlocked || dexDiamondCrown > 0
        val diamondRodUnlocked = state.diamondRodUnlocked || diamondCrownUnlocked
        val wearDiamondCrown = diamondCrownUnlocked && state.wearDiamondCrown
        val wearCrown = crownUnlocked && state.wearCrown && !wearDiamondCrown
        val useDiamondRod = diamondRodUnlocked && state.useDiamondRod
        val useGoldRod = goldRodUnlocked && state.useGoldRod && !useDiamondRod
        val ruleMode = normalizeFishingRuleMode(state.ruleMode, state.typingCountEnabled)
        return state.copy(
            ruleMode = ruleMode,
            playMode = if (state.playMode == "manual") "manual" else "companion",
            reelMode = "bar",
            sceneId = "boat",
            typingCountEnabled = ruleMode == "focus",
            keysPerCast = KEYS_PER_FISHING_CAST,
            typingProgress = state.typingProgress.coerceIn(0, KEYS_PER_FISHING_CAST - 1),
            typingTotalKeys = state.typingTotalKeys.coerceAtLeast(0),
            fishingCasts = state.fishingCasts.coerceAtLeast(0),
            caughtCount = state.caughtCount.coerceAtLeast(0),
            perfectCount = state.perfectCount.coerceAtLeast(0),
            luckyCastsLeft = state.luckyCastsLeft.coerceAtLeast(0),
            treatChicken = state.treatChicken.coerceAtLeast(0),
            treatSalmon = state.treatSalmon.coerceAtLeast(0),
            treatLobster = state.treatLobster.coerceAtLeast(0),
            crownUnlocked = crownUnlocked,
            wearCrown = wearCrown,
            goldRodUnlocked = goldRodUnlocked,
            useGoldRod = useGoldRod,
            diamondCrownUnlocked = diamondCrownUnlocked,
            wearDiamondCrown = wearDiamondCrown,
            diamondRodUnlocked = diamondRodUnlocked,
            useDiamondRod = useDiamondRod,
            dexDrumstick = state.dexDrumstick.coerceAtLeast(0),
            dexSalmon = state.dexSalmon.coerceAtLeast(0),
            dexLobster = state.dexLobster.coerceAtLeast(0),
            dexCrown = dexCrown,
            dexDiamondCrown = dexDiamondCrown,
            extraDexCounts = sanitizeExtraDexCounts(state.extraDexCounts),
        )
    }

    private fun parseFishingStateFromObj(
        obj: JSONObject,
        fallback: KuroFishingState = KuroFishingState()
    ): KuroFishingState {
        val bag = obj.optJSONObject("treatBag")
        val ing = obj.optJSONObject("ingredients")
        val dex = obj.optJSONObject("dexCounts")
        val legacyIngChicken = (ing?.optInt("chicken", 0) ?: 0).coerceAtLeast(0)
        val legacyIngSalmon = (ing?.optInt("salmon", 0) ?: 0).coerceAtLeast(0)
        val legacyIngLobster = (ing?.optInt("lobster", 0) ?: 0).coerceAtLeast(0)
        val dexDrumstick = (dex?.optInt("drumstick", fallback.dexDrumstick) ?: fallback.dexDrumstick).coerceAtLeast(0)
        val dexSalmon = (dex?.optInt("salmon", fallback.dexSalmon) ?: fallback.dexSalmon).coerceAtLeast(0)
        val dexLobster = (dex?.optInt("lobster", fallback.dexLobster) ?: fallback.dexLobster).coerceAtLeast(0)
        val dexCrown = (dex?.optInt("crown", fallback.dexCrown) ?: fallback.dexCrown).coerceAtLeast(0)
        val dexDiamondCrown = (dex?.optInt("diamond_crown", fallback.dexDiamondCrown) ?: fallback.dexDiamondCrown).coerceAtLeast(0)
        val extraDex = LinkedHashMap<String, Int>(fallback.extraDexCounts)
        if (dex != null) {
            val keys = dex.keys()
            while (keys.hasNext()) {
                val k = keys.next().trim()
                if (k.isEmpty() || k in CORE_FISHING_DEX_KEYS) continue
                extraDex[k] = dex.optInt(k, extraDex[k] ?: 0).coerceAtLeast(0)
            }
        }
        val explicitCrown = obj.optBoolean("crownUnlocked", fallback.crownUnlocked)
        val crownUnlocked = explicitCrown || dexCrown > 0
        val explicitGoldRod = obj.optBoolean("goldRodUnlocked", fallback.goldRodUnlocked) || explicitCrown
        val goldRodUnlocked = explicitGoldRod || crownUnlocked

        val explicitDiamondCrown = obj.optBoolean("diamondCrownUnlocked", fallback.diamondCrownUnlocked)
        val diamondCrownUnlocked = explicitDiamondCrown || dexDiamondCrown > 0
        val explicitDiamondRod = obj.optBoolean("diamondRodUnlocked", fallback.diamondRodUnlocked) || explicitDiamondCrown
        val diamondRodUnlocked = explicitDiamondRod || diamondCrownUnlocked

        val wearDiamondCrown = diamondCrownUnlocked && obj.optBoolean("wearDiamondCrown", fallback.wearDiamondCrown)
        val wearCrown = crownUnlocked && !wearDiamondCrown && obj.optBoolean("wearCrown", fallback.wearCrown)

        val useDiamondRod = if (diamondRodUnlocked) {
            if (obj.has("useDiamondRod") && (explicitDiamondRod || obj.optBoolean("useDiamondRod", false))) {
                obj.optBoolean("useDiamondRod", true)
            } else {
                true
            }
        } else {
            false
        }
        val useGoldRod = if (goldRodUnlocked && !useDiamondRod) {
            if (obj.has("useGoldRod") && (explicitGoldRod || obj.optBoolean("useGoldRod", false))) {
                obj.optBoolean("useGoldRod", true)
            } else {
                true
            }
        } else {
            false
        }
        val parsedRuleMode = if (obj.has("ruleMode")) {
            normalizeFishingRuleMode(obj.optString("ruleMode", ""))
        } else {
            normalizeFishingRuleMode(fallback.ruleMode)
        }
        return sanitizeFishingState(
            KuroFishingState(
                active = obj.optBoolean("active", false),
                ruleMode = parsedRuleMode,
                playMode = obj.optString("playMode", fallback.playMode),
                reelMode = "bar",
                sceneId = "boat",
                typingCountEnabled = parsedRuleMode == "focus",
                keysPerCast = KEYS_PER_FISHING_CAST,
                typingProgress = obj.optInt("typingProgress", fallback.typingProgress),
                typingTotalKeys = obj.optInt("typingTotalKeys", fallback.typingTotalKeys),
                fishingCasts = obj.optInt("fishingCasts", fallback.fishingCasts),
                caughtCount = obj.optInt("caughtCount", fallback.caughtCount),
                perfectCount = obj.optInt("perfectCount", fallback.perfectCount),
                luckyCastsLeft = obj.optInt("luckyCastsLeft", fallback.luckyCastsLeft),
                treatChicken = (bag?.optInt("chicken", fallback.treatChicken) ?: fallback.treatChicken) + legacyIngChicken,
                treatSalmon = (bag?.optInt("salmon", fallback.treatSalmon) ?: fallback.treatSalmon) + legacyIngSalmon,
                treatLobster = (bag?.optInt("lobster", fallback.treatLobster) ?: fallback.treatLobster) + legacyIngLobster,
                crownUnlocked = crownUnlocked,
                wearCrown = wearCrown,
                goldRodUnlocked = goldRodUnlocked,
                useGoldRod = useGoldRod,
                diamondCrownUnlocked = diamondCrownUnlocked,
                wearDiamondCrown = wearDiamondCrown,
                diamondRodUnlocked = diamondRodUnlocked,
                useDiamondRod = useDiamondRod,
                dexDrumstick = dexDrumstick,
                dexSalmon = dexSalmon,
                dexLobster = dexLobster,
                dexCrown = dexCrown,
                dexDiamondCrown = dexDiamondCrown,
                extraDexCounts = extraDex,
            )
        )
    }

    fun parseFishingStateJson(raw: String?, fallback: KuroFishingState = KuroFishingState()): KuroFishingState {
        if (raw.isNullOrBlank()) return sanitizeFishingState(fallback)
        return try {
            parseFishingStateFromObj(JSONObject(raw), fallback)
        } catch (_: Throwable) {
            sanitizeFishingState(fallback)
        }
    }

    /**
     * Monotonically merges `existing` (saved durable progress) with `incoming` (newer update):
     * - Sticky unlocks (`crownUnlocked`, `goldRodUnlocked`, `diamondCrownUnlocked`, `diamondRodUnlocked`)
     * - Monotonic counters (`caughtCount`, `perfectCount`, `typingTotalKeys`, `dex*`, `extraDexCounts`)
     * - Mutable prefs/bags take `incoming` UNLESS `incoming` is an unhydrated empty-progress
     *   default while `existing` already has real progress.
     */
    fun mergeFishingStates(
        existing: KuroFishingState,
        incoming: KuroFishingState,
        incomingHasExplicitCrown: Boolean = incoming.crownUnlocked,
        incomingHasExplicitGoldRod: Boolean = incoming.goldRodUnlocked || incoming.crownUnlocked,
        incomingHasExplicitDiamondCrown: Boolean = incoming.diamondCrownUnlocked,
        incomingHasExplicitDiamondRod: Boolean = incoming.diamondRodUnlocked || incoming.diamondCrownUnlocked,
    ): KuroFishingState {
        val cur = sanitizeFishingState(existing)
        val inc = sanitizeFishingState(incoming)
        val existingHasProgress = hasFishingProgress(cur)
        val incomingHasProgress = hasFishingProgress(inc)
        val preferExistingMutable = existingHasProgress && !incomingHasProgress
        val auth = if (preferExistingMutable) cur else inc

        val dexDrumstick = maxOf(cur.dexDrumstick, inc.dexDrumstick)
        val dexSalmon = maxOf(cur.dexSalmon, inc.dexSalmon)
        val dexLobster = maxOf(cur.dexLobster, inc.dexLobster)
        val dexCrown = maxOf(cur.dexCrown, inc.dexCrown)
        val dexDiamondCrown = maxOf(cur.dexDiamondCrown, inc.dexDiamondCrown)
        val mergedExtra = LinkedHashMap<String, Int>()
        for (k in LIVE_FISH_DEX_KEYS) {
            mergedExtra[k] = maxOf(cur.extraDexCounts[k] ?: 0, inc.extraDexCounts[k] ?: 0)
        }
        for ((k, v) in cur.extraDexCounts) {
            mergedExtra[k] = maxOf(v, inc.extraDexCounts[k] ?: 0)
        }
        for ((k, v) in inc.extraDexCounts) {
            mergedExtra[k] = maxOf(v, mergedExtra[k] ?: 0)
        }

        val crownUnlocked = cur.crownUnlocked || inc.crownUnlocked || dexCrown > 0
        val goldRodUnlocked = cur.goldRodUnlocked || inc.goldRodUnlocked || crownUnlocked
        val diamondCrownUnlocked = cur.diamondCrownUnlocked || inc.diamondCrownUnlocked || dexDiamondCrown > 0
        val diamondRodUnlocked = cur.diamondRodUnlocked || inc.diamondRodUnlocked || diamondCrownUnlocked

        val wearDiamondCrown = when {
            !diamondCrownUnlocked -> false
            preferExistingMutable -> cur.wearDiamondCrown
            incomingHasExplicitDiamondCrown -> inc.wearDiamondCrown
            cur.diamondCrownUnlocked -> cur.wearDiamondCrown
            else -> inc.wearDiamondCrown || cur.wearDiamondCrown
        }

        val wearCrown = when {
            !crownUnlocked || wearDiamondCrown -> false
            preferExistingMutable -> cur.wearCrown
            incomingHasExplicitCrown -> inc.wearCrown
            cur.crownUnlocked -> cur.wearCrown
            else -> inc.wearCrown || cur.wearCrown
        }

        val useDiamondRod = when {
            !diamondRodUnlocked -> false
            preferExistingMutable -> if (cur.diamondRodUnlocked) cur.useDiamondRod else true
            incomingHasExplicitDiamondRod -> inc.useDiamondRod
            cur.diamondRodUnlocked -> cur.useDiamondRod
            else -> true
        }

        val useGoldRod = when {
            !goldRodUnlocked || useDiamondRod -> false
            preferExistingMutable -> if (cur.goldRodUnlocked) cur.useGoldRod else true
            incomingHasExplicitGoldRod -> inc.useGoldRod
            cur.goldRodUnlocked -> cur.useGoldRod
            else -> true
        }

        val ruleMode = normalizeFishingRuleMode(auth.ruleMode, auth.typingCountEnabled)
        return sanitizeFishingState(
            KuroFishingState(
                active = incoming.active,
                ruleMode = ruleMode,
                playMode = auth.playMode,
                reelMode = "bar",
                sceneId = "boat",
                typingCountEnabled = ruleMode == "focus",
                keysPerCast = KEYS_PER_FISHING_CAST,
                typingProgress = auth.typingProgress,
                typingTotalKeys = maxOf(cur.typingTotalKeys, inc.typingTotalKeys),
                fishingCasts = auth.fishingCasts,
                caughtCount = maxOf(cur.caughtCount, inc.caughtCount),
                perfectCount = maxOf(cur.perfectCount, inc.perfectCount),
                luckyCastsLeft = auth.luckyCastsLeft,
                treatChicken = auth.treatChicken,
                treatSalmon = auth.treatSalmon,
                treatLobster = auth.treatLobster,
                crownUnlocked = crownUnlocked,
                wearCrown = wearCrown,
                goldRodUnlocked = goldRodUnlocked,
                useGoldRod = useGoldRod,
                diamondCrownUnlocked = diamondCrownUnlocked,
                wearDiamondCrown = wearDiamondCrown,
                diamondRodUnlocked = diamondRodUnlocked,
                useDiamondRod = useDiamondRod,
                dexDrumstick = dexDrumstick,
                dexSalmon = dexSalmon,
                dexLobster = dexLobster,
                dexCrown = dexCrown,
                dexDiamondCrown = dexDiamondCrown,
                extraDexCounts = mergedExtra,
            )
        ).copy(active = incoming.active)
    }

    fun fishingStateToJson(state: KuroFishingState, forceInactive: Boolean = false): JSONObject {
        val clean = sanitizeFishingState(state)
        return JSONObject().apply {
            put("active", if (forceInactive) false else clean.active)
            put("ruleMode", clean.ruleMode)
            put("playMode", clean.playMode)
            put("reelMode", "bar")
            put("sceneId", "boat")
            put("typingCountEnabled", clean.typingCountEnabled)
            put("keysPerCast", KEYS_PER_FISHING_CAST)
            put("typingProgress", clean.typingProgress)
            put("typingTotalKeys", clean.typingTotalKeys)
            put("fishingCasts", clean.fishingCasts)
            put("caughtCount", clean.caughtCount)
            put("perfectCount", clean.perfectCount)
            put("luckyCastsLeft", clean.luckyCastsLeft)
            put("ingredients", JSONObject().apply {
                put("chicken", 0)
                put("salmon", 0)
                put("lobster", 0)
            })
            put("treatBag", JSONObject().apply {
                put("chicken", clean.treatChicken)
                put("salmon", clean.treatSalmon)
                put("lobster", clean.treatLobster)
            })
            put("crownUnlocked", clean.crownUnlocked)
            put("wearCrown", clean.wearCrown)
            put("goldRodUnlocked", clean.goldRodUnlocked)
            put("useGoldRod", clean.useGoldRod)
            put("diamondCrownUnlocked", clean.diamondCrownUnlocked)
            put("wearDiamondCrown", clean.wearDiamondCrown)
            put("diamondRodUnlocked", clean.diamondRodUnlocked)
            put("useDiamondRod", clean.useDiamondRod)
            put("dexCounts", JSONObject().apply {
                put("drumstick", clean.dexDrumstick)
                put("salmon", clean.dexSalmon)
                put("lobster", clean.dexLobster)
                put("crown", clean.dexCrown)
                put("diamond_crown", clean.dexDiamondCrown)
                for ((k, v) in clean.extraDexCounts) {
                    put(k, v)
                }
            })
        }
    }

    private fun persistFishingLocked(
        ctx: Context,
        state: KuroFishingState,
        mirrorToFile: Boolean = true
    ) {
        val clean = sanitizeFishingState(state).copy(active = false)
        val json = fishingStateToJson(clean, forceInactive = true).toString()
        val prefs = sp(ctx)
        val prevRaw = prefs.getString(KEY_FISHING_STATE, null)
        val prevValid = parseValidJsonObj(prevRaw, ::isValidFishingJsonObj) != null
        val hasBak = parseValidJsonObj(prefs.getString(KEY_FISHING_STATE_BAK, null), ::isValidFishingJsonObj) != null
        prefs.edit().apply {
            if (prevValid && prevRaw != null && prevRaw != json) {
                putString(KEY_FISHING_STATE_BAK, prevRaw)
            } else if (!hasBak) {
                putString(KEY_FISHING_STATE_BAK, json)
            }
            putString(KEY_FISHING_STATE, json)
        }.apply()
        if (mirrorToFile) {
            writeProgressFileAsync(ctx.applicationContext, FISHING_FILE_NAME, json, ::isValidFishingJsonObj)
        }
    }

    private fun getFishingStateLocked(ctx: Context): KuroFishingState {
        val prefs = sp(ctx)
        val spPrimary = parseValidJsonObj(prefs.getString(KEY_FISHING_STATE, null), ::isValidFishingJsonObj)
        val spBackup = if (spPrimary == null) {
            parseValidJsonObj(prefs.getString(KEY_FISHING_STATE_BAK, null), ::isValidFishingJsonObj)
        } else {
            null
        }
        val spObj = spPrimary ?: spBackup
        val spState = spObj?.let { parseFishingStateFromObj(it, KuroFishingState()) }
        var state = spState ?: KuroFishingState()

        if (!fishingFileHydrated || spObj == null) {
            val fileObj = readValidJsonFromFileWithBackup(
                progressFile(ctx, FISHING_FILE_NAME),
                ::isValidFishingJsonObj
            )
            fishingFileHydrated = true
            if (fileObj != null) {
                val fileState = parseFishingStateFromObj(fileObj, KuroFishingState())
                val merged = if (spObj != null && spState != null) {
                    val spCrown = spObj.optBoolean("crownUnlocked", false)
                    val spGold = spObj.optBoolean("goldRodUnlocked", false) || spCrown
                    val spDiamondCrown = spObj.optBoolean("diamondCrownUnlocked", false)
                    val spDiamondRod = spObj.optBoolean("diamondRodUnlocked", false) || spDiamondCrown
                    mergeFishingStates(
                        existing = fileState,
                        incoming = spState,
                        incomingHasExplicitCrown = spCrown,
                        incomingHasExplicitGoldRod = spGold,
                        incomingHasExplicitDiamondCrown = spDiamondCrown,
                        incomingHasExplicitDiamondRod = spDiamondRod,
                    )
                } else {
                    fileState
                }
                state = merged
                if (spState == null || hasStrictFishingGain(merged, spState)) {
                    persistFishingLocked(ctx, merged, mirrorToFile = false)
                }
            }
        }
        return sanitizeFishingState(state).copy(active = false)
    }

    fun getFishingState(ctx: Context): KuroFishingState = synchronized(progressLock) {
        getFishingStateLocked(ctx)
    }

    fun saveFishingState(ctx: Context, state: KuroFishingState) = synchronized(progressLock) {
        val cur = getFishingStateLocked(ctx)
        val merged = mergeFishingStates(cur, state).copy(active = false)
        persistFishingLocked(ctx, merged, mirrorToFile = true)
    }

    fun mergeFishingStateFromJson(ctx: Context, jsonStr: String): KuroFishingState = synchronized(progressLock) {
        val cur = getFishingStateLocked(ctx)
        val obj = parseValidJsonObj(jsonStr, ::isValidFishingJsonObj) ?: return@synchronized cur
        val incCrownExplicit = obj.optBoolean("crownUnlocked", false)
        val incGoldExplicit = obj.optBoolean("goldRodUnlocked", false) || incCrownExplicit
        val incDiamondCrownExplicit = obj.optBoolean("diamondCrownUnlocked", false)
        val incDiamondRodExplicit = obj.optBoolean("diamondRodUnlocked", false) || incDiamondCrownExplicit
        val parsed = parseFishingStateFromObj(obj, KuroFishingState())
        // Preserve `cur` defaults for omitted optional fields when incoming is partial
        val incoming = parsed.copy(
            ruleMode = if (obj.has("ruleMode")) parsed.ruleMode else cur.ruleMode,
            playMode = if (obj.has("playMode")) parsed.playMode else cur.playMode,
            wearCrown = if (obj.has("wearCrown")) parsed.wearCrown else cur.wearCrown,
            useGoldRod = if (obj.has("useGoldRod")) parsed.useGoldRod else cur.useGoldRod,
            wearDiamondCrown = if (obj.has("wearDiamondCrown")) parsed.wearDiamondCrown else cur.wearDiamondCrown,
            useDiamondRod = if (obj.has("useDiamondRod")) parsed.useDiamondRod else cur.useDiamondRod,
        )
        val merged = mergeFishingStates(
            existing = cur,
            incoming = incoming,
            incomingHasExplicitCrown = incCrownExplicit,
            incomingHasExplicitGoldRod = incGoldExplicit,
            incomingHasExplicitDiamondCrown = incDiamondCrownExplicit,
            incomingHasExplicitDiamondRod = incDiamondRodExplicit,
        )
        persistFishingLocked(ctx, merged, mirrorToFile = true)
        if ((merged.wearCrown && !cur.wearCrown) || (merged.wearDiamondCrown && !cur.wearDiamondCrown)) {
            val curKnitting = getKnittingStateLocked(ctx)
            if (curKnitting.wearSantaHat) {
                persistKnittingLocked(ctx, curKnitting.copy(wearSantaHat = false), mirrorToFile = true)
            }
        }
        merged
    }

    fun setFishingPlayMode(ctx: Context, mode: String): KuroFishingState = synchronized(progressLock) {
        val next = getFishingStateLocked(ctx).copy(playMode = if (mode == "manual") "manual" else "companion")
        persistFishingLocked(ctx, next, mirrorToFile = true)
        next
    }

    fun setFishingRuleMode(ctx: Context, mode: String): KuroFishingState = synchronized(progressLock) {
        val normalized = normalizeFishingRuleMode(mode, false)
        val next = getFishingStateLocked(ctx).copy(
            ruleMode = normalized,
            typingCountEnabled = normalized == "focus"
        )
        persistFishingLocked(ctx, next, mirrorToFile = true)
        next
    }

    fun setFishingTypingCountEnabled(ctx: Context, enabled: Boolean): KuroFishingState =
        setFishingRuleMode(ctx, if (enabled) "focus" else "casual")

    fun setFishingWearCrown(ctx: Context, wear: Boolean): KuroFishingState = synchronized(progressLock) {
        val cur = getFishingStateLocked(ctx)
        val next = sanitizeFishingState(
            if (cur.crownUnlocked) {
                cur.copy(
                    wearCrown = wear,
                    wearDiamondCrown = if (wear) false else cur.wearDiamondCrown
                )
            } else {
                cur.copy(wearCrown = false)
            }
        )
        persistFishingLocked(ctx, next, mirrorToFile = true)
        if (next.wearCrown) {
            val curKnitting = getKnittingStateLocked(ctx)
            if (curKnitting.wearSantaHat) {
                persistKnittingLocked(ctx, curKnitting.copy(wearSantaHat = false), mirrorToFile = true)
            }
        }
        next
    }

    fun setFishingWearDiamondCrown(ctx: Context, wear: Boolean): KuroFishingState = synchronized(progressLock) {
        val cur = getFishingStateLocked(ctx)
        val next = sanitizeFishingState(
            if (cur.diamondCrownUnlocked) {
                cur.copy(
                    wearDiamondCrown = wear,
                    wearCrown = if (wear) false else cur.wearCrown
                )
            } else {
                cur.copy(wearDiamondCrown = false)
            }
        )
        persistFishingLocked(ctx, next, mirrorToFile = true)
        if (next.wearDiamondCrown) {
            val curKnitting = getKnittingStateLocked(ctx)
            if (curKnitting.wearSantaHat) {
                persistKnittingLocked(ctx, curKnitting.copy(wearSantaHat = false), mirrorToFile = true)
            }
        }
        next
    }

    fun setFishingUseGoldRod(ctx: Context, use: Boolean): KuroFishingState = synchronized(progressLock) {
        val cur = getFishingStateLocked(ctx)
        val next = sanitizeFishingState(
            if (cur.goldRodUnlocked) {
                cur.copy(
                    useGoldRod = use,
                    useDiamondRod = if (use) false else cur.useDiamondRod
                )
            } else {
                cur.copy(useGoldRod = false)
            }
        )
        persistFishingLocked(ctx, next, mirrorToFile = true)
        next
    }

    fun setFishingUseDiamondRod(ctx: Context, use: Boolean): KuroFishingState = synchronized(progressLock) {
        val cur = getFishingStateLocked(ctx)
        val next = sanitizeFishingState(
            if (cur.diamondRodUnlocked) {
                cur.copy(
                    useDiamondRod = use,
                    useGoldRod = if (use) false else cur.useGoldRod
                )
            } else {
                cur.copy(useDiamondRod = false)
            }
        )
        persistFishingLocked(ctx, next, mirrorToFile = true)
        next
    }

    fun consumeTreatForFeeding(ctx: Context, flavor: String): Pair<Boolean, KuroFishingState> = synchronized(progressLock) {
        val norm = normalizeTreatFlavor(flavor)
        val cur = getFishingStateLocked(ctx)
        if (cur.treatStock(norm) < 1) {
            return@synchronized false to cur
        }
        val next = when (norm) {
            "salmon" -> cur.copy(treatSalmon = (cur.treatSalmon - 1).coerceAtLeast(0))
            "lobster" -> cur.copy(treatLobster = (cur.treatLobster - 1).coerceAtLeast(0))
            else -> cur.copy(treatChicken = (cur.treatChicken - 1).coerceAtLeast(0))
        }
        persistFishingLocked(ctx, next, mirrorToFile = true)
        true to next
    }

    // ---- Rest-Time 1.5h Knitted Santa Hat Persistent State (Desktop V5.2.2 Monotonic Parity, #243) ----

    private fun isValidKnittingJsonObj(obj: JSONObject): Boolean =
        obj.has("totalSeconds") ||
            obj.has("progressSeconds") ||
            obj.has("santaHatUnlocked") ||
            obj.has("sessionsCount")

    private fun extractKnittingSeconds(obj: JSONObject): Double {
        val rawTotal = if (obj.has("totalSeconds")) obj.optDouble("totalSeconds", 0.0) else 0.0
        val total = if (rawTotal.isFinite() && rawTotal > 0.0) {
            rawTotal.coerceAtMost(KNITTING_TARGET_SECONDS * 99.0)
        } else {
            0.0
        }
        val rawProg = if (obj.has("progressSeconds")) obj.optDouble("progressSeconds", 0.0) else 0.0
        val prog = if (rawProg.isFinite() && rawProg > 0.0) {
            rawProg.coerceAtMost(KNITTING_TARGET_SECONDS * 99.0)
        } else {
            0.0
        }
        return maxOf(total, prog)
    }

    private fun hasStrictKnittingGain(merged: KuroKnittingState, baseline: KuroKnittingState): Boolean =
        merged.totalSeconds > baseline.totalSeconds + 0.01 ||
            merged.sessionsCount > baseline.sessionsCount ||
            (merged.santaHatUnlocked && !baseline.santaHatUnlocked) ||
            (merged.santaHatBubbleDismissed && !baseline.santaHatBubbleDismissed)

    private fun sanitizeKnittingState(state: KuroKnittingState): KuroKnittingState {
        val cleanSeconds = if (state.totalSeconds.isFinite() && state.totalSeconds > 0.0) {
            state.totalSeconds.coerceAtMost(KNITTING_TARGET_SECONDS * 99.0)
        } else {
            0.0
        }
        val unlocked = state.santaHatUnlocked || cleanSeconds >= KNITTING_TARGET_SECONDS
        val wearHat = unlocked && state.wearSantaHat
        val bubbleDismissed = unlocked && state.santaHatBubbleDismissed
        return state.copy(
            enabled = state.enabled,
            totalSeconds = cleanSeconds,
            santaHatUnlocked = unlocked,
            wearSantaHat = wearHat,
            santaHatBubbleDismissed = bubbleDismissed,
            sessionsCount = state.sessionsCount.coerceAtLeast(0),
        )
    }

    private fun mergeKnittingObjIntoState(
        existing: KuroKnittingState,
        obj: JSONObject
    ): KuroKnittingState {
        val cur = sanitizeKnittingState(existing)
        val incSec = extractKnittingSeconds(obj)
        val totalSeconds = maxOf(cur.totalSeconds, incSec).coerceAtMost(KNITTING_TARGET_SECONDS * 99.0)
        val incSessions = if (obj.has("sessionsCount")) obj.optInt("sessionsCount", 0).coerceAtLeast(0) else 0
        val sessionsCount = maxOf(cur.sessionsCount, incSessions)
        val incUnlocked = obj.optBoolean("santaHatUnlocked", false) || incSec >= KNITTING_TARGET_SECONDS
        val santaHatUnlocked = cur.santaHatUnlocked || incUnlocked || totalSeconds >= KNITTING_TARGET_SECONDS
        val santaHatBubbleDismissed =
            santaHatUnlocked && (cur.santaHatBubbleDismissed || obj.optBoolean("santaHatBubbleDismissed", false))

        val curHasProgress = cur.totalSeconds > 0.0 || cur.santaHatUnlocked || cur.sessionsCount > 0
        val hasProgressKeys =
            obj.length() == 0 ||
                obj.has("totalSeconds") ||
                obj.has("progressSeconds") ||
                obj.has("santaHatUnlocked") ||
                obj.has("sessionsCount")
        val incWearExplicitTrue = obj.has("wearSantaHat") && obj.optBoolean("wearSantaHat", false)
        val incDismissedExplicitTrue =
            obj.has("santaHatBubbleDismissed") && obj.optBoolean("santaHatBubbleDismissed", false)
        val incEnabledExplicitFalse = obj.has("enabled") && !obj.optBoolean("enabled", true)
        val incomingIsUnhydratedDefault =
            hasProgressKeys &&
                incSec == 0.0 &&
                !incUnlocked &&
                incSessions == 0 &&
                !incWearExplicitTrue &&
                !incDismissedExplicitTrue &&
                !incEnabledExplicitFalse
        val preferCurMutable = curHasProgress && incomingIsUnhydratedDefault

        val incExplicitlyLocked =
            obj.has("santaHatUnlocked") && !obj.optBoolean("santaHatUnlocked", false) && !incUnlocked
        val wearSantaHat = when {
            !santaHatUnlocked -> false
            preferCurMutable || (incExplicitlyLocked && cur.santaHatUnlocked) -> cur.wearSantaHat
            obj.has("wearSantaHat") -> obj.optBoolean("wearSantaHat", cur.wearSantaHat)
            else -> cur.wearSantaHat
        }
        val enabled = when {
            preferCurMutable -> cur.enabled
            obj.has("enabled") -> obj.optBoolean("enabled", cur.enabled)
            else -> cur.enabled
        }

        return sanitizeKnittingState(
            KuroKnittingState(
                enabled = enabled,
                totalSeconds = totalSeconds,
                santaHatUnlocked = santaHatUnlocked,
                wearSantaHat = wearSantaHat,
                santaHatBubbleDismissed = santaHatBubbleDismissed,
                sessionsCount = sessionsCount,
            )
        )
    }

    fun mergeKnittingStates(
        existing: KuroKnittingState,
        incoming: KuroKnittingState,
    ): KuroKnittingState = mergeKnittingObjIntoState(existing, knittingStateToJson(incoming))

    fun parseKnittingStateJson(
        raw: String?,
        fallback: KuroKnittingState = KuroKnittingState()
    ): KuroKnittingState {
        if (raw.isNullOrBlank()) return sanitizeKnittingState(fallback)
        return try {
            mergeKnittingObjIntoState(fallback, JSONObject(raw))
        } catch (_: Throwable) {
            sanitizeKnittingState(fallback)
        }
    }

    fun knittingStateToJson(state: KuroKnittingState): JSONObject {
        val clean = sanitizeKnittingState(state)
        return JSONObject().apply {
            put("enabled", clean.enabled)
            put("totalSeconds", clean.totalSeconds)
            put("santaHatUnlocked", clean.santaHatUnlocked)
            put("wearSantaHat", clean.wearSantaHat)
            put("santaHatBubbleDismissed", clean.santaHatBubbleDismissed)
            put("sessionsCount", clean.sessionsCount)
        }
    }

    private fun persistKnittingLocked(
        ctx: Context,
        state: KuroKnittingState,
        mirrorToFile: Boolean = true
    ) {
        val clean = sanitizeKnittingState(state)
        val json = knittingStateToJson(clean).toString()
        val prefs = sp(ctx)
        val prevRaw = prefs.getString(KEY_KNITTING_STATE, null)
        val prevValid = parseValidJsonObj(prevRaw, ::isValidKnittingJsonObj) != null
        val hasBak = parseValidJsonObj(prefs.getString(KEY_KNITTING_STATE_BAK, null), ::isValidKnittingJsonObj) != null
        prefs.edit().apply {
            if (prevValid && prevRaw != null && prevRaw != json) {
                putString(KEY_KNITTING_STATE_BAK, prevRaw)
            } else if (!hasBak) {
                putString(KEY_KNITTING_STATE_BAK, json)
            }
            putString(KEY_KNITTING_STATE, json)
        }.apply()
        if (mirrorToFile) {
            writeProgressFileAsync(ctx.applicationContext, KNITTING_FILE_NAME, json, ::isValidKnittingJsonObj)
        }
    }

    private fun getKnittingStateLocked(ctx: Context): KuroKnittingState {
        val prefs = sp(ctx)
        val spPrimary = parseValidJsonObj(prefs.getString(KEY_KNITTING_STATE, null), ::isValidKnittingJsonObj)
        val spBackup = if (spPrimary == null) {
            parseValidJsonObj(prefs.getString(KEY_KNITTING_STATE_BAK, null), ::isValidKnittingJsonObj)
        } else {
            null
        }
        val spObj = spPrimary ?: spBackup
        val spState = spObj?.let { mergeKnittingObjIntoState(KuroKnittingState(), it) }
        var state = spState ?: KuroKnittingState()

        if (!knittingFileHydrated || spObj == null) {
            val fileObj = readValidJsonFromFileWithBackup(
                progressFile(ctx, KNITTING_FILE_NAME),
                ::isValidKnittingJsonObj
            )
            knittingFileHydrated = true
            if (fileObj != null) {
                val fileState = mergeKnittingObjIntoState(KuroKnittingState(), fileObj)
                val merged = if (spObj != null) {
                    mergeKnittingObjIntoState(fileState, spObj)
                } else {
                    fileState
                }
                state = merged
                if (spState == null || hasStrictKnittingGain(merged, spState)) {
                    persistKnittingLocked(ctx, merged, mirrorToFile = false)
                }
            }
        }
        return sanitizeKnittingState(state)
    }

    fun getKnittingState(ctx: Context): KuroKnittingState = synchronized(progressLock) {
        getKnittingStateLocked(ctx)
    }

    fun saveKnittingState(ctx: Context, state: KuroKnittingState) = synchronized(progressLock) {
        val cur = getKnittingStateLocked(ctx)
        val merged = mergeKnittingStates(cur, state)
        persistKnittingLocked(ctx, merged, mirrorToFile = true)
    }

    fun mergeKnittingStateFromJson(ctx: Context, rawJson: String): KuroKnittingState = synchronized(progressLock) {
        val cur = getKnittingStateLocked(ctx)
        val obj = parseValidJsonObj(rawJson, ::isValidKnittingJsonObj) ?: return@synchronized cur
        val merged = mergeKnittingObjIntoState(cur, obj)
        persistKnittingLocked(ctx, merged, mirrorToFile = true)
        if (merged.wearSantaHat && !cur.wearSantaHat) {
            val curFishing = getFishingStateLocked(ctx)
            if (curFishing.wearCrown || curFishing.wearDiamondCrown) {
                persistFishingLocked(
                    ctx,
                    curFishing.copy(wearCrown = false, wearDiamondCrown = false),
                    mirrorToFile = true
                )
            }
        }
        merged
    }

    fun setKnittingWearSantaHat(ctx: Context, wear: Boolean): KuroKnittingState = synchronized(progressLock) {
        val cur = getKnittingStateLocked(ctx)
        val next = if (cur.santaHatUnlocked) cur.copy(wearSantaHat = wear) else cur.copy(wearSantaHat = false)
        persistKnittingLocked(ctx, next, mirrorToFile = true)
        if (next.wearSantaHat) {
            val curFishing = getFishingStateLocked(ctx)
            if (curFishing.wearCrown || curFishing.wearDiamondCrown) {
                persistFishingLocked(
                    ctx,
                    curFishing.copy(wearCrown = false, wearDiamondCrown = false),
                    mirrorToFile = true
                )
            }
        }
        next
    }

    fun getLayout(ctx: Context): String =
        when (val v = sp(ctx).getString("layout", "65")) {
            "65", "98", "108", "macbook" -> v
            else -> "65"
        }

    fun setLayout(ctx: Context, v: String) {
        val norm = if (v in setOf("65", "98", "108", "macbook")) v else "65"
        sp(ctx).edit().putString("layout", norm).apply()
    }

    fun getOrientation(ctx: Context): String = sp(ctx).getString("orientation", "cat") ?: "cat"
    fun setOrientation(ctx: Context, v: String) = sp(ctx).edit().putString("orientation", v).apply()

    fun getScale(ctx: Context): Float = sp(ctx).getFloat("scale", 0.78f).coerceIn(0.35f, 1.40f)
    fun setScale(ctx: Context, v: Float) =
        sp(ctx).edit().putFloat("scale", v.coerceIn(0.35f, 1.40f)).apply()

    fun getOpacity(ctx: Context): Float = sp(ctx).getFloat("opacity", 1.0f).coerceIn(0.20f, 1.0f)
    fun setOpacity(ctx: Context, v: Float) =
        sp(ctx).edit().putFloat("opacity", v.coerceIn(0.20f, 1.0f)).apply()

    fun isShowKeyBubbles(ctx: Context): Boolean = sp(ctx).getBoolean("show_bubbles", true)
    fun setShowKeyBubbles(ctx: Context, v: Boolean) =
        sp(ctx).edit().putBoolean("show_bubbles", v).apply()

    fun isShowMouse(ctx: Context): Boolean = sp(ctx).getBoolean("show_mouse", true)
    fun setShowMouse(ctx: Context, v: Boolean) =
        sp(ctx).edit().putBoolean("show_mouse", v).apply()

    fun isSoundEnabled(ctx: Context): Boolean = sp(ctx).getBoolean("sound_enabled", true)
    fun setSoundEnabled(ctx: Context, v: Boolean) =
        sp(ctx).edit().putBoolean("sound_enabled", v).apply()

    fun isTypingSoundEnabled(ctx: Context): Boolean = sp(ctx).getBoolean("typing_sound_enabled", false)
    fun setTypingSoundEnabled(ctx: Context, v: Boolean) =
        sp(ctx).edit().putBoolean("typing_sound_enabled", v).apply()

    fun isPrivacyGuardEnabled(ctx: Context): Boolean = sp(ctx).getBoolean("privacy_guard", true)
    fun setPrivacyGuardEnabled(ctx: Context, v: Boolean) =
        sp(ctx).edit().putBoolean("privacy_guard", v).apply()

    fun isTouchThroughLocked(ctx: Context): Boolean = sp(ctx).getBoolean("touch_through", false)
    fun setTouchThroughLocked(ctx: Context, v: Boolean) =
        sp(ctx).edit().putBoolean("touch_through", v).apply()

    fun isHeadphonesEnabled(ctx: Context): Boolean = sp(ctx).getBoolean("headphones", false)
    fun setHeadphonesEnabled(ctx: Context, v: Boolean) =
        sp(ctx).edit().putBoolean("headphones", v).apply()

    fun getGamepadMode(ctx: Context): String =
        when (val v = sp(ctx).getString("gamepad_mode", "auto")) {
            "on", "off" -> v
            else -> "auto"
        }

    fun setGamepadMode(ctx: Context, v: String) {
        val norm = if (v == "on" || v == "off") v else "auto"
        sp(ctx).edit().putString("gamepad_mode", norm).apply()
    }

    fun isTabletEnabled(ctx: Context): Boolean = sp(ctx).getBoolean("tablet_mode", false)
    fun setTabletEnabled(ctx: Context, v: Boolean) =
        sp(ctx).edit().putBoolean("tablet_mode", v).apply()

    fun isCompanionNightLampEnabled(ctx: Context): Boolean =
        sp(ctx).getBoolean("companion_night_lamp", true)

    fun setCompanionNightLampEnabled(ctx: Context, v: Boolean) =
        sp(ctx).edit().putBoolean("companion_night_lamp", v).apply()

    fun getTailKeyMode(ctx: Context): String =
        when (val v = sp(ctx).getString("tail_key_mode", "smart")) {
            "smart", "edge", "off" -> v
            else -> "smart"
        }

    fun setTailKeyMode(ctx: Context, v: String) {
        val normalized = if (v == "edge" || v == "off") v else "smart"
        sp(ctx).edit().putString("tail_key_mode", normalized).apply()
    }

    fun getFpsCap(ctx: Context): Int =
        if (sp(ctx).getInt("fps_cap", 0) == 30) 30 else 0

    fun setFpsCap(ctx: Context, v: Int) =
        sp(ctx).edit().putInt("fps_cap", if (v == 30) 30 else 0).apply()

    fun getOverlayX(ctx: Context, defaultX: Int): Int = sp(ctx).getInt("overlay_x", defaultX)
    fun getOverlayY(ctx: Context, defaultY: Int): Int = sp(ctx).getInt("overlay_y", defaultY)
    fun setOverlayPos(ctx: Context, x: Int, y: Int) =
        sp(ctx).edit().putInt("overlay_x", x).putInt("overlay_y", y).apply()

    fun clearOverlayPos(ctx: Context) =
        sp(ctx).edit().remove("overlay_x").remove("overlay_y").apply()

    fun nextBreed(ctx: Context): String {
        val cur = getBreed(ctx)
        val idx = SKINS.indexOfFirst { it.id == cur }
        val next = SKINS[(idx + 1) % SKINS.size].id
        setBreed(ctx, next)
        return next
    }

    fun toJsJson(
        ctx: Context,
        privacyActive: Boolean = false,
        audioMuted: Boolean = false,
        hostRole: String = "preview",
        countTypingKeys: Boolean = true
    ): String {
        return JSONObject().apply {
            put("catBreed", getBreed(ctx))
            put("renderMode", getRenderMode(ctx))
            put("collarColor", getCollarColor(ctx))
            put("catNameTags", getCatNameTagsJsonObject(ctx))
            put("laoWuHandover", isLaoWuHandoverEnabled(ctx))
            put("treatFlavor", getTreatFlavor(ctx))
            put("keyboardLayout", getLayout(ctx))
            put("keyboardOrientation", getOrientation(ctx))
            put("opacity", getOpacity(ctx).toDouble())
            put("showKeyBubbles", isShowKeyBubbles(ctx))
            put("soundEnabled", !audioMuted && isSoundEnabled(ctx))
            put("typingSoundEnabled", !audioMuted && isTypingSoundEnabled(ctx))
            put("audioMuted", audioMuted)
            put("privacyMode", privacyActive && isPrivacyGuardEnabled(ctx))
            put("headphones", isHeadphonesEnabled(ctx))
            put("gamepadMode", getGamepadMode(ctx))
            put("tabletMode", if (isTabletEnabled(ctx)) "on" else "off")
            put("companionNightLamp", isCompanionNightLampEnabled(ctx))
            put("tailKeyMode", getTailKeyMode(ctx))
            put("fpsCap", getFpsCap(ctx))
            put("showMouse", isShowMouse(ctx))
            put("language", getLanguage(ctx))
            put("resolvedLocale", KuroI18n.resolveLocale(ctx))
            put("hostRole", hostRole)
            put("countTypingKeys", countTypingKeys)
            put("fishingState", fishingStateToJson(getFishingState(ctx), forceInactive = true))
            put("knittingState", knittingStateToJson(getKnittingState(ctx)))
        }.toString()
    }
}
