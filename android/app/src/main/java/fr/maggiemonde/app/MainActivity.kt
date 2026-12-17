package fr.maggiemonde.app

import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.widget.TextView
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.core.content.FileProvider
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.browser.trusted.TrustedWebActivityDisplayMode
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
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.URL
import java.time.LocalDate
import java.time.Period

/* L'app = le site maggiemonde.fr ouvert dans Chrome en plein écran (mis à jour avec le site, sans nouvel APK),
   plus les vrais pas du téléphone lus dans Santé Connect et passés à la page : #pas=2026-12-14.12345,… */
private const val INSTALL = "fr.maggiemonde.app.INSTALL"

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
        if (intent.action == INSTALL) {   // réponse d'Android à la mise à jour
            when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, 1)) {
                // il veut un « Installer ? » : on le montre (l'app est au premier plan, Android laisse faire)
                PackageInstaller.STATUS_PENDING_USER_ACTION ->
                    @Suppress("DEPRECATION") intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)?.let { startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                PackageInstaller.STATUS_SUCCESS -> {}
                // refusée en silence (Xiaomi…) : on passe par l'installeur du téléphone, comme un APK téléchargé à la main
                else -> if (intent.getBooleanExtra("silencieux", false)) {
                    launched = true
                    screen("Mise à jour de Maggie Monde…\n\nTouche « Mettre à jour » puis rouvre l'app.\n\n" + (intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""))
                    Thread { try { viewInstall() } catch (e: Exception) { runOnUiThread { startActivity(Intent(this, MainActivity::class.java).putExtra("sansMaj", true)); finish() } } }.start()
                    return
                } else startActivity(Intent(this, MainActivity::class.java).putExtra("sansMaj", true))
            }
            finish(); return
        }
        lifecycleScope.launch {
            // la mise à jour passe AVANT la carte : l'app est alors au premier plan, seul moment où Android accepte de demander « Installer ? »
            if (!intent.getBooleanExtra("sansMaj", false) && withContext(Dispatchers.IO) { update(true) }) { launched = true; return@launch }
            start()
        }
    }

    private fun start() {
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
            .setNavigationBarColor(0xFFF9F5F4.toInt()).setNavigationBarDividerColor(0xFFF9F5F4.toInt()).build()   // bas = couleur du bas du volet (papier + lavis)
        twa = TwaLauncher(this@MainActivity).also {
            it.launch(TrustedWebActivityIntentBuilder(Uri.parse(target + if ('#' in target) "" else "#pas=$steps&v=${packageManager.getPackageInfo(packageName, 0).longVersionCode}"))
                // l'app est claire : même si le téléphone est en mode sombre, Chrome garde ces couleurs (sinon barre du haut noire)
                .setColorScheme(CustomTabsIntent.COLOR_SCHEME_LIGHT)
                // plein écran : la carte monte jusqu'en haut (choix d'Anthony). Pas « sticky » : avec, Edge laisse une bande blanche en haut
                .setDisplayMode(TrustedWebActivityDisplayMode.ImmersiveMode(false, WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES))
                .setDefaultColorSchemeParams(colors).setColorSchemeParams(CustomTabsIntent.COLOR_SCHEME_DARK, colors), null, null) { launched = true }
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

    /** Nouvel APK publié (maggiemonde.fr/android) ? On le télécharge et Android l'installe par-dessus (l'app se ferme, on la rouvre).
        Rend true si l'installation est lancée. */
    private fun update(silent: Boolean): Boolean = try {
        val base = "https://maggiemonde.fr/apk/"
        val latest = (URL(base + "version.txt").openConnection().apply { connectTimeout = 3000; readTimeout = 3000 }).getInputStream().use { it.reader().readText() }.trim().toLong()
        if (latest <= packageManager.getPackageInfo(packageName, 0).longVersionCode) false else {
            // écran écrit plutôt qu'une page blanche : à la fin, Android ferme l'app (on ne peut pas la rouvrir pour l'utilisateur)
            runOnUiThread { screen("Mise à jour de Maggie Monde…\n\nL'app va se fermer toute seule.\nRouvre-la ensuite.") }
            val installer = packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
            // Android 12+ : sans question si l'app s'est déjà mise à jour elle-même
            if (silent && Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            installer.openSession(installer.createSession(params)).use { s ->
                URL(base + "maggie-monde.apk").openStream().use { i -> s.openWrite("apk", 0, -1).use { o -> i.copyTo(o); s.fsync(o) } }
                s.commit(PendingIntent.getActivity(this, 1, Intent(this, MainActivity::class.java).setAction(INSTALL).putExtra("silencieux", silent),
                    PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT).intentSender)
            }
            true
        }
    } catch (e: Exception) { false }   // pas de réseau… : on ouvre l'app, on réessaiera au prochain lancement

    private fun screen(msg: String) = setContentView(TextView(this).apply { text = msg; gravity = Gravity.CENTER; textSize = 18f; setPadding(48, 0, 48, 0); setTextColor(0xFF3E2A3F.toInt()) })

    /** Installeur du téléphone (celui d'un APK téléchargé à la main) : marche aussi là où l'install silencieuse est bloquée. */
    private fun viewInstall() {
        val f = java.io.File(cacheDir, "maj.apk")
        URL("https://maggiemonde.fr/apk/maggie-monde.apk").openStream().use { i -> f.outputStream().use { i.copyTo(it) } }
        startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(FileProvider.getUriForFile(this, "$packageName.apk", f), "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
    }

    // retour depuis l'app (ou depuis la mise à jour) = on ferme, comme LauncherActivity
    private var launched = false
    override fun onRestart() { super.onRestart(); if (launched) finish() }

    override fun onDestroy() { twa?.destroy(); super.onDestroy() }
}
