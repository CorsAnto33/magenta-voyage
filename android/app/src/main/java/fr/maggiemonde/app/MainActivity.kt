package fr.maggiemonde.app

import android.Manifest
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Base64
import android.view.Gravity
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.time.TimeRangeFilter
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.net.URL
import java.time.LocalDate
import java.time.Period

/* L'app = le site maggiemonde.fr dans son propre moteur (WebView), bord à bord comme Google Maps : la carte passe sous l'heure,
   les boutons du bas sont cachés. Le site se met à jour tout seul ; l'APK seulement quand ce fichier change.
   Les vrais pas du téléphone (Santé Connect) sont passés à la page : #pas=2026-12-14.12345.8420,… */
private const val INSTALL = "fr.maggiemonde.app.INSTALL"
private const val HOST = "maggiemonde.fr"

class MainActivity : ComponentActivity() {
    private val site = "https://$HOST/"
    private val perms = setOf(HealthPermission.getReadPermission(StepsRecord::class), HealthPermission.getReadPermission(DistanceRecord::class))
    private val ask = registerForActivityResult(PermissionController.createRequestPermissionResultContract()) { open() }
    private var web: WebView? = null
    private var safeTop = 0
    private val version get() = packageManager.getPackageInfo(packageName, 0).longVersionCode

    // permissions Android demandées par la page (GPS, micro)
    private var onPerms: ((Boolean) -> Unit)? = null
    private val askPerms = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { r -> onPerms?.invoke(r.values.any { it }); onPerms = null }
    private fun need(p: Array<String>, then: (Boolean) -> Unit) =
        if (p.any { ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED }) then(true) else { onPerms = then; askPerms.launch(p) }

    // <input type="file"> de la page (photos, billets, sauvegarde)
    private var onFiles: ValueCallback<Array<Uri>>? = null
    private val pick = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        val d = r.data
        val uris = d?.clipData?.let { c -> Array(c.itemCount) { c.getItemAt(it).uri } } ?: d?.data?.let { arrayOf(it) }
        onFiles?.onReceiveValue(if (r.resultCode == RESULT_OK) uris else null); onFiles = null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT), SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT))
        hideNav()
        onBackPressedDispatcher.addCallback(this) { if (web?.canGoBack() == true) web?.goBack() else moveTaskToBack(true) }
        if (intent.action == "androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE" || intent.action == Intent.ACTION_VIEW_PERMISSION_USAGE) {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(site + "confidentialite.html"))); finish(); return
        }
        if (intent.action == INSTALL) { installed(intent); return }
        lifecycleScope.launch {
            // la mise à jour passe AVANT la carte : l'app est alors au premier plan, seul moment où Android accepte de demander « Installer ? »
            if (withContext(Dispatchers.IO) { update(true) }) return@launch
            start()
        }
    }

    /** L'app tourne déjà (launchMode singleTask) : lien, partage, retour de Google ou du navigateur. */
    override fun onNewIntent(i: Intent) {
        super.onNewIntent(i)
        if (i.action == INSTALL) return installed(i)
        val d = i.data
        when {
            d?.scheme == "maggiemonde" && d.host == "drive" -> js("window.mvDriveCode&&mvDriveCode(" + q(d.getQueryParameter("code") ?: "") + ")")
            d?.scheme == "maggiemonde" && d.host == "maj" -> lifecycleScope.launch { if (!withContext(Dispatchers.IO) { update(true) }) js("toast('L\\'app est à jour')") }
            else -> { setIntent(i); start() }   // « Mettre à jour mes pas », raccourci, lien maggiemonde.fr, texte partagé
        }
    }

    /** Réponse d'Android à la mise à jour. */
    private fun installed(i: Intent) {
        when (i.getIntExtra(PackageInstaller.EXTRA_STATUS, 1)) {
            // il veut un « Installer ? » : on le montre (l'app est au premier plan, Android laisse faire)
            PackageInstaller.STATUS_PENDING_USER_ACTION ->
                @Suppress("DEPRECATION") i.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)?.let { startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            PackageInstaller.STATUS_SUCCESS -> {}
            // refusée en silence (Xiaomi…) : on passe par l'installeur du téléphone, comme un APK téléchargé à la main
            else -> if (i.getBooleanExtra("silencieux", false)) {
                screen("Mise à jour de Maggie Monde…\n\nTouche « Mettre à jour » puis rouvre l'app.\n\n" + (i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""))
                Thread { try { viewInstall() } catch (e: Exception) { runOnUiThread { start() } } }.start()
            } else start()   // annulée : on ouvre l'app quand même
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
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.apps.healthdata")))
            } else open()
            else -> open()
        }
    }

    private fun open() = lifecycleScope.launch {
        val target = when {
            intent.action == Intent.ACTION_SEND -> site + "#chercher=" + Uri.encode(intent.getStringExtra(Intent.EXTRA_TEXT) ?: "")
            intent.data?.host == HOST -> intent.data.toString()   // raccourci ou lien partagé
            // retour du navigateur avec le code du carton (affaires de l'ancienne app) : la page déballe au chargement
            intent.data?.host == "demenager" -> site + "?d=1#demenager=" + Uri.encode(intent.data?.lastPathSegment ?: "")
            else -> site
        }
        // shortcut: les pas ne partent qu'avec une adresse sans # (la page ne lit qu'un # à la fois) ; lancement normal et « Mettre à jour mes pas » les envoient
        val steps = if ('#' in target) "" else try { readSteps() } catch (e: Exception) { "" }   // pas d'accès ou pas de Santé Connect : le site garde son estimation
        (web ?: makeWeb()).loadUrl(target + if ('#' in target) "" else "#pas=$steps&v=$version")
    }

    private fun makeWeb(): WebView {
        val w = WebView(this)
        w.setBackgroundColor(0xFFFDFBF9.toInt())
        w.settings.apply {
            javaScriptEnabled = true; domStorageEnabled = true; mediaPlaybackRequiresUserGesture = false
            setGeolocationEnabled(true); userAgentString += " MaggieMonde/$version"
        }
        w.addJavascriptInterface(Bridge(), "MaggieApp")
        w.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, r: WebResourceRequest): Boolean {
                if (!r.isForMainFrame) return false
                val u = r.url
                if (u.scheme == "https" && (u.host == HOST || u.host == "www.$HOST")) return false   // le site reste dans l'app
                if (u.scheme == "intent") {   // liens de la page vers l'app (« Mettre à jour mes pas », maj…) ou vers une autre app
                    val i = Intent.parseUri(u.toString(), Intent.URI_INTENT_SCHEME)
                    if (i.`package` == packageName) onNewIntent(i.setPackage(null).setComponent(null))
                    else try { i.selector = null; startActivity(i.setComponent(null)) } catch (e: Exception) { i.getStringExtra("browser_fallback_url")?.let { view.loadUrl(it) } }
                    return true
                }
                try { startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (e: Exception) {}   // Google Maps, Wikipédia, mail… : leur app ou le navigateur
                return true
            }
            override fun onPageFinished(view: WebView, url: String) = insetsToPage()
        }
        w.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(origin: String, cb: GeolocationPermissions.Callback) =
                need(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) { cb.invoke(origin, it, false) }
            override fun onPermissionRequest(r: PermissionRequest) = runOnUiThread {
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE in r.resources)   // dictaphone
                    need(arrayOf(Manifest.permission.RECORD_AUDIO)) { if (it) r.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else r.deny() }
                else r.deny()
            }
            override fun onShowFileChooser(v: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
                onFiles?.onReceiveValue(null); onFiles = cb
                return try { pick.launch(p.createIntent().putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.mode == FileChooserParams.MODE_OPEN_MULTIPLE)); true }
                catch (e: Exception) { onFiles = null; false }
            }
        }
        val box = FrameLayout(this).apply { addView(w) }
        // bord à bord : la page reçoit la hauteur de la barre d'heure (--safe-top) ; le clavier pousse la page vers le haut
        ViewCompat.setOnApplyWindowInsetsListener(box) { v, ins ->
            safeTop = ins.getInsets(WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.displayCutout()).top
            v.setPadding(0, 0, 0, ins.getInsets(WindowInsetsCompat.Type.ime()).bottom)
            insetsToPage(); ins
        }
        setContentView(box)
        web = w
        return w
    }

    private fun insetsToPage() = js("(function(){var s=document.documentElement.style;s.setProperty('--safe-top','${(safeTop / resources.displayMetrics.density).toInt()}px');s.setProperty('--safe-bottom','0px');dispatchEvent(new Event('resize'))})()")
    private fun js(code: String) { web?.evaluateJavascript(code, null) }
    private fun q(s: String) = "'" + s.replace("\\", "\\\\").replace("'", "\\'") + "'"

    /** Boutons du bas cachés (ils reviennent par-dessus en glissant depuis le bas), l'heure reste visible en haut. */
    private fun hideNav() = WindowCompat.getInsetsController(window, window.decorView).run {
        systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        hide(WindowInsetsCompat.Type.navigationBars())
    }
    override fun onWindowFocusChanged(hasFocus: Boolean) { super.onWindowFocusChanged(hasFocus); if (hasFocus) hideNav() }

    /** Ce que la page demande au téléphone (window.MaggieApp). */
    inner class Bridge {
        /** Page à part dans le navigateur : connexion Google, récupérer ses affaires du navigateur. */
        @JavascriptInterface fun open(url: String) { if (url.startsWith("https://")) runOnUiThread { CustomTabsIntent.Builder().build().launchUrl(this@MainActivity, Uri.parse(url)) } }
        /** Partager un texte (remplace navigator.share, absent du moteur). */
        @JavascriptInterface fun text(t: String) = startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, t), null))
        /** Fichier fait par la page (sauvegarde, agenda .ics) : partagé, ou ouvert avec l'app qui va bien. */
        @JavascriptInterface fun file(name: String, type: String, b64: String, view: Boolean) {
            val f = File(cacheDir, "partage").apply { mkdirs() }.resolve(name.replace(Regex("[^\\w.-]"), "_"))
            f.writeBytes(Base64.decode(b64, Base64.DEFAULT))
            val u = FileProvider.getUriForFile(this@MainActivity, "$packageName.apk", f)
            val i = if (view) Intent(Intent.ACTION_VIEW).setDataAndType(u, type) else Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, u)
            startActivity(Intent.createChooser(i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), null))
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

}
