package com.quiquecove.musicdownloader.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

// Los mismos colores que la app de escritorio (src/App.css).
private val Light = lightColorScheme(
    primary = Color(0xFFE0245E),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFFFD9E1),
    onPrimaryContainer = Color(0xFF5C0A25),
    secondaryContainer = Color(0xFFFFE3E9),
    onSecondaryContainer = Color(0xFF8E1239),
    background = Color(0xFFF4F4F6),
    onBackground = Color(0xFF1D1D1F),
    surface = Color(0xFFF4F4F6),
    onSurface = Color(0xFF1D1D1F),
    surfaceVariant = Color(0xFFE3E3E8),
    onSurfaceVariant = Color(0xFF6B6B76),
    surfaceContainerLow = Color.White,
    surfaceContainer = Color.White,
    surfaceContainerHigh = Color.White,
    surfaceContainerHighest = Color(0xFFE9E9EE),
    outlineVariant = Color(0xFFE3E3E8),
)

private val Dark = darkColorScheme(
    primary = Color(0xFFFF5C8A),
    onPrimary = Color(0xFF3E0016),
    primaryContainer = Color(0xFF8E1239),
    onPrimaryContainer = Color(0xFFFFD9E1),
    secondaryContainer = Color(0xFF4A1F2C),
    onSecondaryContainer = Color(0xFFFFB1C4),
    background = Color(0xFF151518),
    onBackground = Color(0xFFF2F2F4),
    surface = Color(0xFF151518),
    onSurface = Color(0xFFF2F2F4),
    surfaceVariant = Color(0xFF2E2E35),
    onSurfaceVariant = Color(0xFF9C9CA6),
    surfaceContainerLow = Color(0xFF1F1F24),
    surfaceContainer = Color(0xFF1F1F24),
    surfaceContainerHigh = Color(0xFF26262C),
    surfaceContainerHighest = Color(0xFF2E2E35),
    outlineVariant = Color(0xFF2E2E35),
)

@Composable
fun AppTheme(content: @Composable () -> Unit) =
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) Dark else Light, content = content)
