package com.example

import android.webkit.GeolocationPermissions
import android.webkit.JsResult
import androidx.lifecycle.ViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

class ScoutViewModel : ViewModel() {

    private val _uiState = MutableStateFlow(ScoutUiState())
    val uiState: StateFlow<ScoutUiState> = _uiState.asStateFlow()

    fun onPageFinished() {
        _uiState.update { it.copy(isPageFinished = true, isMapReady = true, loadError = null) }
    }

    fun onAppReady() {
        _uiState.update { it.copy(isMapReady = true, loadError = null) }
    }

    fun onLoadError(description: String) {
        _uiState.update { it.copy(loadError = description, isMapReady = true) }
    }

    fun onRetryRequested() {
        _uiState.update { it.copy(loadError = null, isMapReady = false, isPageFinished = false) }
    }

    fun onExportRequested(filename: String, content: String, mimeType: String) {
        _uiState.update {
            it.copy(pendingExport = ExportRequest(filename, content, mimeType))
        }
    }

    fun onExportFinished(feedbackMessage: String?) {
        _uiState.update {
            it.copy(pendingExport = null, snackbarMessage = feedbackMessage)
        }
    }

    fun onJsAlert(message: String, result: JsResult) {
        _uiState.update { current ->
            current.jsDialog?.result?.cancel()
            current.copy(jsDialog = JsDialogState.Alert(message, result))
        }
    }

    fun onJsConfirm(message: String, result: JsResult) {
        _uiState.update { current ->
            current.jsDialog?.result?.cancel()
            current.copy(jsDialog = JsDialogState.Confirm(message, result))
        }
    }

    fun onResolveJsDialog(confirmed: Boolean) {
        val dialog = _uiState.value.jsDialog
        if (dialog != null) {
            if (confirmed) dialog.result.confirm() else dialog.result.cancel()
        }
        _uiState.update { it.copy(jsDialog = null) }
    }

    fun onGeolocationRequested(origin: String, callback: GeolocationPermissions.Callback) {
        _uiState.update {
            it.copy(pendingGeolocation = PendingGeolocation(origin, callback))
        }
    }

    fun onGeolocationResolved(granted: Boolean) {
        val pending = _uiState.value.pendingGeolocation
        pending?.callback?.invoke(pending.origin, granted, false)
        _uiState.update { it.copy(pendingGeolocation = null) }
    }

    fun showSnackbar(message: String) {
        _uiState.update { it.copy(snackbarMessage = message) }
    }

    fun onSnackbarShown() {
        _uiState.update { it.copy(snackbarMessage = null) }
    }

    override fun onCleared() {
        _uiState.value.jsDialog?.result?.cancel()
        _uiState.value.pendingGeolocation?.let { it.callback.invoke(it.origin, false, false) }
        super.onCleared()
    }
}
