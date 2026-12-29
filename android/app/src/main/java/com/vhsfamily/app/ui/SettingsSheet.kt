package com.vhsfamily.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.vhsfamily.app.R
import com.vhsfamily.app.data.FamilyDTO
import com.vhsfamily.app.data.SessionUser
import com.vhsfamily.app.holiday.HolidayUiState
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

data class SettingsState(
    val user: SessionUser? = null,
    val family: FamilyDTO? = null,
    val cellular: Boolean = false,
    val reminders: Boolean = false,
    val holidays: HolidayUiState = HolidayUiState(),
    val serverUrl: String = "",
    val showDevelopment: Boolean = false,
)

/** Settings sheet: family, upload network, holiday reminders and home city, debug server URL and sign-out. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsSheet(
    state: SettingsState,
    onDismiss: () -> Unit,
    onFamilySettings: () -> Unit,
    onCellular: (Boolean) -> Unit,
    onReminders: (Boolean) -> Unit,
    onUseLocation: () -> Unit,
    onServer: (HttpUrl) -> Unit,
    onSignOut: () -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SettingsContent(state, onDismiss, onFamilySettings, onCellular, onReminders, onUseLocation, onServer, onSignOut)
    }
}

@Composable
fun SettingsContent(
    state: SettingsState,
    onDismiss: () -> Unit,
    onFamilySettings: () -> Unit,
    onCellular: (Boolean) -> Unit,
    onReminders: (Boolean) -> Unit,
    onUseLocation: () -> Unit,
    onServer: (HttpUrl) -> Unit,
    onSignOut: () -> Unit,
) {
    var server by remember(state.serverUrl) { mutableStateOf(state.serverUrl) }
    var error by remember { mutableStateOf<String?>(null) }
    val invalidServer = stringResource(R.string.invalid_server_url)
    Column(
        Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 22.dp).navigationBarsPadding().imePadding(),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.settings), Modifier.weight(1f), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.done)) }
        }
        state.user?.let { user ->
            Section(stringResource(R.string.your_family)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                    Box(Modifier.size(52.dp).clip(CircleShape).background(Brand.copy(alpha = 0.3f)), Alignment.Center) {
                        Text(user.name.take(1), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(user.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                        user.email?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Secondary) }
                    }
                }
                Labeled(stringResource(R.string.family), state.family?.name.orEmpty())
                Labeled(stringResource(R.string.plan), stringResource(if (state.family?.plan == "premium") R.string.plan_premium else R.string.plan_free), Tape)
                FilledTonalButton(onClick = onFamilySettings, modifier = Modifier.fillMaxWidth()) {
                    Icon(Icons.Outlined.Groups, null, Modifier.size(18.dp))
                    Spacer(Modifier.size(8.dp))
                    Text(stringResource(R.string.family_settings))
                }
            }
        }
        Section(stringResource(R.string.make_room)) {
            Toggle(stringResource(R.string.upload_over_cellular), state.cellular, onCellular)
            Toggle(stringResource(R.string.holiday_reminders), state.reminders, onReminders)
            Labeled(stringResource(R.string.home_city), state.holidays.homeName ?: stringResource(R.string.not_set))
            FilledTonalButton(onClick = onUseLocation, enabled = !state.holidays.locatingHome) {
                Icon(Icons.Outlined.LocationOn, null, Modifier.size(18.dp))
                Spacer(Modifier.size(8.dp))
                Text(stringResource(R.string.use_current_location))
            }
            state.holidays.error?.let { ErrorBanner(it) }
            Text(stringResource(R.string.settings_footer), style = MaterialTheme.typography.bodySmall, color = Secondary)
        }
        if (state.showDevelopment) {
            Section(stringResource(R.string.development)) {
                OutlinedTextField(
                    server, { server = it }, Modifier.fillMaxWidth(),
                    label = { Text(stringResource(R.string.server_url)) }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false),
                )
                OutlinedButton(onClick = {
                    val url = server.trim().toHttpUrlOrNull()
                    if (url == null || url.username.isNotEmpty() || url.password.isNotEmpty() || url.query != null || url.fragment != null || url.encodedPath != "/") {
                        error = invalidServer
                    } else {
                        error = null
                        onServer(url)
                    }
                }) { Text(stringResource(R.string.apply_server)) }
                Text(stringResource(R.string.development_footer), style = MaterialTheme.typography.bodySmall, color = Secondary)
            }
        }
        error?.let { ErrorBanner(it) }
        if (state.user != null) {
            TextButton(onClick = onSignOut, Modifier.fillMaxWidth()) { Text(stringResource(R.string.sign_out), color = MaterialTheme.colorScheme.error) }
        }
        Column(Modifier.fillMaxWidth().padding(bottom = 24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(stringResource(R.string.vhs_family_caps), style = Eyebrow.copy(letterSpacing = 4.sp))
            Text(stringResource(R.string.made_for_moments), style = MaterialTheme.typography.labelSmall, color = Secondary, textAlign = TextAlign.Center)
        }
    }
}

@Composable
private fun Section(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title.uppercase(), style = MaterialTheme.typography.labelMedium, color = Secondary)
        GlassCard(padding = 18.dp) { Column(verticalArrangement = Arrangement.spacedBy(14.dp), content = content) }
    }
}

@Composable
private fun Labeled(label: String, value: String, color: Color = Secondary) {
    Row(Modifier.fillMaxWidth()) {
        Text(label, Modifier.weight(1f))
        Text(value, color = color)
    }
}

@Composable
private fun Toggle(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f))
        Switch(checked, onChange)
    }
}
