package com.example.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val ForestBackground = Color(0xFF0D120F)
private val ForestSurface = Color(0xFF111714)
private val ForestSurfaceVariant = Color(0xFF1C2520)
private val HunterOrange = Color(0xFFE07A22)
private val PineGreen = Color(0xFF4CAF6E)
private val WindCyan = Color(0xFF38BDF8)
private val AlertRed = Color(0xFFE04F4F)
private val TextPrimary = Color(0xFFEEF3EF)
private val TextMuted = Color(0xFF9EB0A4)

private val RauchtownDarkColorScheme = darkColorScheme(
    primary = HunterOrange,
    onPrimary = Color.White,
    primaryContainer = Color(0xFF4D2808),
    onPrimaryContainer = Color(0xFFFFDCC2),
    secondary = PineGreen,
    onSecondary = Color(0xFF06210F),
    secondaryContainer = Color(0xFF153D23),
    onSecondaryContainer = Color(0xFFC5F2D2),
    tertiary = WindCyan,
    onTertiary = Color(0xFF002536),
    background = ForestBackground,
    onBackground = TextPrimary,
    surface = ForestSurface,
    onSurface = TextPrimary,
    surfaceVariant = ForestSurfaceVariant,
    onSurfaceVariant = TextMuted,
    outline = Color(0x24FFFFFF),
    error = AlertRed,
    onError = Color.White
)

@Composable
fun RauchtownScoutTheme(
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colorScheme = RauchtownDarkColorScheme,
        typography = Typography(),
        content = content
    )
}
