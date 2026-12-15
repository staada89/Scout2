package com.example

import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface

class ScoutJsBridge(
    private val onExportFile: (filename: String, content: String, mimeType: String) -> Unit,
    private val onReady: () -> Unit
) {
    private val mainHandler = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun exportTextFile(filename: String, content: String, mimeType: String) {
        val safeName = filename.ifBlank { "rauchtown-export.json" }
        val safeMime = mimeType.ifBlank { "application/octet-stream" }
        mainHandler.post {
            onExportFile(safeName, content, safeMime)
        }
    }

    @JavascriptInterface
    fun onAppReady() {
        mainHandler.post {
            onReady()
        }
    }
}
