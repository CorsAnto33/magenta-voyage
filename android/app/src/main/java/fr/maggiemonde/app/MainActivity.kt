package fr.maggiemonde.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.trusted.TrustedWebActivityIntentBuilder
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.time.TimeRangeFilter
import androidx.lifecycle.lifecycleScope
import com.google.androidbrowserhelper.trusted.TwaLauncher
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.Period

/* L'app = le site maggiemonde.fr ouvert dans Chrome en plein écran (mis à jour avec le site, sans nouvel APK),
   plus les vrais pas du téléphone lus dans Santé Connect et passés à la page : #pas=2026-12-14.12345,… */
class MainActivity : ComponentActivity() {
    private val site = "https://maggiemonde.fr/"
    private val perms = setOf(HealthPermission.getReadPermission(StepsRecord::class), HealthPermission.getReadPermission(DistanceRecord::class))
    private var twa: TwaLauncher? = null
    private val ask = registerForActivityResult(PermissionController.createRequestPermissionResultContract()) { open() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (intent.action == "androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE" || intent.action == Intent.ACTION_VIEW_PERMISSION_USAGE) {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(site + "confidentialite.html"))); finish(); return
        }
        val asked = intent.scheme == "maggiemonde"   // elle a touché « Mettre à jour mes pas »
        when (HealthConnectClient.getSdkStatus(this)) {
            HealthConnectClient.SDK_AVAILABLE -> lifecycleScope.launch {
                val prefs = getPreferences(MODE_PRIVATE)
                val granted = perms.all { it in HealthConnectClient.getOrCreate(this@MainActivity).permissionController.getGrantedPermissions() }
                // on ne redemande tout seul qu'une fois : un refus est respecté jusqu'au prochain « Mettre à jour mes pas »
                if (!granted && (asked || !prefs.getBoolean("demande-km", false))) {
                    prefs.edit().putBoolean("demande-km", true).apply(); ask.launch(perms)
                } else open()
            }
            // Android 13 et avant sans l'app Santé Connect : on propose de l'installer
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> if (asked) {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.apps.healthdata"))); finish()
            } else open()
            else -> open()
        }
    }

    private fun open() = lifecycleScope.launch {
        val target = when {
            intent.action == Intent.ACTION_SEND -> site + "#chercher=" + Uri.encode(intent.getStringExtra(Intent.EXTRA_TEXT) ?: "")
            intent.data?.host == "maggiemonde.fr" -> intent.data.toString()   // raccourci ou lien partagé
            else -> site
        }
        // shortcut: les pas ne partent qu'avec une adresse sans # (la page ne lit qu'un # à la fois) ; lancement normal et « Mettre à jour mes pas » les envoient
        val steps = if ('#' in target) "" else try { readSteps() } catch (e: Exception) { "" }   // pas d'accès ou pas de Santé Connect : le site garde son estimation
        // barres du téléphone aux couleurs de l'app (sinon Chrome les laisse noires)
        val colors = CustomTabColorSchemeParams.Builder().setToolbarColor(0xFFF7D6E3.toInt())
            .setNavigationBarColor(0xFFFDFBF9.toInt()).setNavigationBarDividerColor(0xFFFDFBF9.toInt()).build()
        twa = TwaLauncher(this@MainActivity).also {
            it.launch(TrustedWebActivityIntentBuilder(Uri.parse(target + if (steps.isEmpty()) "" else "#pas=$steps"))
                .setDefaultColorSchemeParams(colors), null, null) { finish() }
        }
    }

    /** Pas et mètres marchés de chaque jour des 60 derniers jours, à l'heure du téléphone : « 2026-12-14.12345.8420,… » */
    private suspend fun readSteps(): String {
        val today = LocalDate.now()
        return HealthConnectClient.getOrCreate(this).aggregateGroupByPeriod(AggregateGroupByPeriodRequest(
            setOf(StepsRecord.COUNT_TOTAL, DistanceRecord.DISTANCE_TOTAL),
            TimeRangeFilter.between(today.minusDays(59).atStartOfDay(), today.plusDays(1).atStartOfDay()),
            Period.ofDays(1),
        )).mapNotNull { r -> r.result[StepsRecord.COUNT_TOTAL]?.let { "${r.startTime.toLocalDate()}.$it.${r.result[DistanceRecord.DISTANCE_TOTAL]?.inMeters?.toLong() ?: 0}" } }.joinToString(",")
    }

    override fun onDestroy() { twa?.destroy(); super.onDestroy() }
}
