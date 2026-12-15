package com.example

import android.webkit.GeolocationPermissions
import android.webkit.JsResult

data class ExportRequest(
    val filename: String,
    val content: String,
    val mimeType: String
)

sealed interface JsDialogState {
    val message: String
    val result: JsResult

    data class Alert(
        override val message: String,
        override val result: JsResult
    ) : JsDialogState

    data class Confirm(
        override val message: String,
        override val result: JsResult
    ) : JsDialogState
}

data class PendingGeolocation(
    val origin: String,
    val callback: GeolocationPermissions.Callback
)

data class ScoutUiState(
    val isMapReady: Boolean = false,
    val isPageFinished: Boolean = false,
    val loadError: String? = null,
    val pendingExport: ExportRequest? = null,
    val jsDialog: JsDialogState? = null,
    val pendingGeolocation: PendingGeolocation? = null,
    val snackbarMessage: String? = null
)
