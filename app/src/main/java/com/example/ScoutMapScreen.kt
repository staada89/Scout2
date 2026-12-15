package com.example

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.JsResult
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Terrain
import androidx.compose.material.icons.rounded.WarningAmber
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.webkit.WebViewAssetLoader
import java.io.IOException

private const val APP_ENTRY_URL = "https://appassets.androidplatform.net/assets/rauchtown-scout.html"

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun ScoutMapScreen(
    viewModel: ScoutViewModel,
    onExitApp: () -> Unit
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val uiState by viewModel.uiState.collectAsStateWithLifecycle()
    val snackbarHostState = remember { SnackbarHostState() }

    val density = LocalDensity.current
    val safeDrawing = WindowInsets.safeDrawing
    val topInsetDp = with(density) { (safeDrawing.getTop(density) / density.density).toInt() }
    val bottomInsetDp = with(density) { (safeDrawing.getBottom(density) / density.density).toInt() }

    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var pendingFileCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    var activeExport by remember { mutableStateOf<ExportRequest?>(null) }

    val savedMsg = stringResource(R.string.export_saved)
    val cancelledMsg = stringResource(R.string.export_cancelled)
    val failedMsg = stringResource(R.string.export_failed)

    val photoPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickMultipleVisualMedia(maxItems = 10)
    ) { uris ->
        pendingFileCallback?.onReceiveValue(
            if (uris.isNotEmpty()) uris.toTypedArray() else null
        )
        pendingFileCallback = null
    }

    val documentPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri ->
        pendingFileCallback?.onReceiveValue(
            if (uri != null) arrayOf(uri) else null
        )
        pendingFileCallback = null
    }

    val createDocumentLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.CreateDocument("*/*")
    ) { uri ->
        val req = activeExport
        activeExport = null
        if (uri == null || req == null) {
            viewModel.onExportFinished(cancelledMsg)
            return@rememberLauncherForActivityResult
        }
        try {
            context.contentResolver.openOutputStream(uri)?.use { stream ->
                stream.write(req.content.toByteArray(Charsets.UTF_8))
                stream.flush()
            }
            viewModel.onExportFinished("$savedMsg (${req.filename})")
        } catch (_: IOException) {
            viewModel.onExportFinished(failedMsg)
        }
    }

    val locationPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val granted = results[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            results[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        viewModel.onGeolocationResolved(granted)
    }

    LaunchedEffect(uiState.pendingExport) {
        val req = uiState.pendingExport ?: return@LaunchedEffect
        activeExport = req
        createDocumentLauncher.launch(req.filename)
    }

    LaunchedEffect(uiState.snackbarMessage) {
        val msg = uiState.snackbarMessage ?: return@LaunchedEffect
        snackbarHostState.showSnackbar(msg)
        viewModel.onSnackbarShown()
    }

    LaunchedEffect(topInsetDp, bottomInsetDp, uiState.isPageFinished, webViewRef) {
        if (uiState.isPageFinished) {
            webViewRef?.evaluateJavascript(
                "window.__setAndroidInsets && window.__setAndroidInsets($topInsetDp, $bottomInsetDp);",
                null
            )
        }
    }

    BackHandler(enabled = true) {
        val wv = webViewRef
        if (wv == null) {
            onExitApp()
        } else {
            wv.evaluateJavascript(
                "(function(){ return !!(window.__handleAndroidBack && window.__handleAndroidBack()); })()"
            ) { handled ->
                if (handled != "true") {
                    onExitApp()
                }
            }
        }
    }

    DisposableEffect(lifecycleOwner, webViewRef) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> webViewRef?.onResume()
                Lifecycle.Event.ON_PAUSE -> webViewRef?.onPause()
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            pendingFileCallback?.onReceiveValue(null)
            pendingFileCallback = null
        }
    }

    val assetLoader = remember(context) {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
            .build()
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
    ) {
        AndroidView(
            modifier = Modifier
                .fillMaxSize()
                .testTag("scout_webview"),
            factory = { ctx ->
                WebView(ctx).apply {
                    layoutParams = ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                    setBackgroundColor(Color.parseColor("#0D120F"))
                    isVerticalScrollBarEnabled = false
                    isHorizontalScrollBarEnabled = false

                    settings.apply {
                        javaScriptEnabled = true
                        domStorageEnabled = true
                        databaseEnabled = true
                        setGeolocationEnabled(true)
                        allowFileAccess = false
                        allowContentAccess = true
                        loadWithOverviewMode = true
                        useWideViewPort = true
                        builtInZoomControls = false
                        displayZoomControls = false
                        cacheMode = WebSettings.LOAD_DEFAULT
                        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    }

                    addJavascriptInterface(
                        ScoutJsBridge(
                            onExportFile = { filename, content, mimeType ->
                                viewModel.onExportRequested(filename, content, mimeType)
                            },
                            onReady = { viewModel.onAppReady() }
                        ),
                        "AndroidBridge"
                    )

                    webViewClient = object : WebViewClient() {
                        override fun shouldInterceptRequest(
                            view: WebView,
                            request: WebResourceRequest
                        ): WebResourceResponse? {
                            return assetLoader.shouldInterceptRequest(request.url)
                        }

                        override fun onPageFinished(view: WebView, url: String?) {
                            super.onPageFinished(view, url)
                            view.evaluateJavascript(
                                "window.__setAndroidInsets && window.__setAndroidInsets($topInsetDp, $bottomInsetDp);",
                                null
                            )
                            viewModel.onPageFinished()
                        }

                        override fun onReceivedError(
                            view: WebView,
                            request: WebResourceRequest,
                            error: WebResourceError
                        ) {
                            super.onReceivedError(view, request, error)
                            if (request.isForMainFrame) {
                                viewModel.onLoadError(
                                    error.description?.toString() ?: "Unable to load map"
                                )
                            }
                        }
                    }

                    webChromeClient = object : WebChromeClient() {
                        override fun onGeolocationPermissionsShowPrompt(
                            origin: String,
                            callback: GeolocationPermissions.Callback
                        ) {
                            if (hasLocationPermission(ctx)) {
                                callback.invoke(origin, true, false)
                            } else {
                                viewModel.onGeolocationRequested(origin, callback)
                            }
                        }

                        override fun onShowFileChooser(
                            webView: WebView,
                            filePathCallback: ValueCallback<Array<Uri>>,
                            fileChooserParams: FileChooserParams
                        ): Boolean {
                            pendingFileCallback?.onReceiveValue(null)
                            pendingFileCallback = filePathCallback

                            val acceptTypes = fileChooserParams.acceptTypes.orEmpty()
                            val wantsImage = acceptTypes.any {
                                it.startsWith("image/", ignoreCase = true)
                            }

                            return try {
                                if (wantsImage) {
                                    photoPickerLauncher.launch(
                                        PickVisualMediaRequest(
                                            ActivityResultContracts.PickVisualMedia.ImageOnly
                                        )
                                    )
                                } else {
                                    documentPickerLauncher.launch(arrayOf("*/*"))
                                }
                                true
                            } catch (_: Exception) {
                                pendingFileCallback?.onReceiveValue(null)
                                pendingFileCallback = null
                                false
                            }
                        }

                        override fun onJsAlert(
                            view: WebView,
                            url: String?,
                            message: String?,
                            result: JsResult
                        ): Boolean {
                            viewModel.onJsAlert(message.orEmpty(), result)
                            return true
                        }

                        override fun onJsConfirm(
                            view: WebView,
                            url: String?,
                            message: String?,
                            result: JsResult
                        ): Boolean {
                            viewModel.onJsConfirm(message.orEmpty(), result)
                            return true
                        }
                    }

                    loadUrl(APP_ENTRY_URL)
                    webViewRef = this
                }
            }
        )

        AnimatedVisibility(
            visible = !uiState.isMapReady,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.fillMaxSize()
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(MaterialTheme.colorScheme.background)
                    .testTag("loading_overlay"),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                    modifier = Modifier.padding(24.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Terrain,
                        contentDescription = stringResource(R.string.app_name),
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(56.dp)
                    )
                    Text(
                        text = stringResource(R.string.app_name),
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    CircularProgressIndicator(
                        color = MaterialTheme.colorScheme.primary,
                        strokeWidth = 3.dp,
                        modifier = Modifier.size(32.dp)
                    )
                    Text(
                        text = stringResource(R.string.loading_map),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center
                    )
                }
            }
        }

        if (uiState.loadError != null) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(MaterialTheme.colorScheme.background)
                    .padding(24.dp),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier.widthIn(max = 360.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.WarningAmber,
                        contentDescription = stringResource(R.string.error_load_title),
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(48.dp)
                    )
                    Spacer(modifier = Modifier.height(12.dp))
                    Text(
                        text = stringResource(R.string.error_load_title),
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        text = stringResource(R.string.error_load_body),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center
                    )
                    Spacer(modifier = Modifier.height(20.dp))
                    Button(
                        onClick = {
                            viewModel.onRetryRequested()
                            webViewRef?.loadUrl(APP_ENTRY_URL)
                        },
                        modifier = Modifier.testTag("retry_button")
                    ) {
                        Text(text = stringResource(R.string.action_retry))
                    }
                }
            }
        }

        SnackbarHost(
            hostState = snackbarHostState,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding()
                .padding(bottom = 12.dp)
        )
    }

    uiState.pendingGeolocation?.let {
        AlertDialog(
            onDismissRequest = { viewModel.onGeolocationResolved(false) },
            title = { Text(text = stringResource(R.string.location_dialog_title)) },
            text = { Text(text = stringResource(R.string.location_dialog_body)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        locationPermissionLauncher.launch(
                            arrayOf(
                                Manifest.permission.ACCESS_FINE_LOCATION,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                            )
                        )
                    },
                    modifier = Modifier.testTag("location_allow_button")
                ) {
                    Text(text = stringResource(R.string.action_allow))
                }
            },
            dismissButton = {
                TextButton(
                    onClick = { viewModel.onGeolocationResolved(false) },
                    modifier = Modifier.testTag("location_cancel_button")
                ) {
                    Text(text = stringResource(R.string.action_cancel))
                }
            }
        )
    }

    uiState.jsDialog?.let { dialog ->
        AlertDialog(
            onDismissRequest = { viewModel.onResolveJsDialog(confirmed = false) },
            title = { Text(text = stringResource(R.string.app_name)) },
            text = { Text(text = dialog.message) },
            confirmButton = {
                TextButton(
                    onClick = { viewModel.onResolveJsDialog(confirmed = true) },
                    modifier = Modifier.testTag("dialog_confirm_button")
                ) {
                    Text(
                        text = stringResource(
                            if (dialog is JsDialogState.Confirm) R.string.action_confirm
                            else R.string.action_ok
                        )
                    )
                }
            },
            dismissButton = if (dialog is JsDialogState.Confirm) {
                {
                    TextButton(
                        onClick = { viewModel.onResolveJsDialog(confirmed = false) },
                        modifier = Modifier.testTag("dialog_cancel_button")
                    ) {
                        Text(text = stringResource(R.string.action_cancel))
                    }
                }
            } else {
                null
            }
        )
    }
}

private fun hasLocationPermission(context: Context): Boolean {
    val fine = ContextCompat.checkSelfPermission(
        context,
        Manifest.permission.ACCESS_FINE_LOCATION
    ) == PackageManager.PERMISSION_GRANTED
    val coarse = ContextCompat.checkSelfPermission(
        context,
        Manifest.permission.ACCESS_COARSE_LOCATION
    ) == PackageManager.PERMISSION_GRANTED
    return fine || coarse
}
