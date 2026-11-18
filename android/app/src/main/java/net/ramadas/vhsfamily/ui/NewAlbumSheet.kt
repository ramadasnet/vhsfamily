package net.ramadas.vhsfamily.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import net.ramadas.vhsfamily.R
import net.ramadas.vhsfamily.VhsApplication
import net.ramadas.vhsfamily.data.AlbumDTO
import net.ramadas.vhsfamily.data.ApiException
import net.ramadas.vhsfamily.data.NewAlbumBody

/** "New album" sheet: name (80 chars) and optional description (500 chars), created via POST /api/albums. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NewAlbumSheet(onDismiss: () -> Unit, onCreated: (AlbumDTO) -> Unit) {
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    ModalBottomSheet(onDismissRequest = { if (!saving) onDismiss() }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.padding(horizontal = 22.dp).navigationBarsPadding().imePadding(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = onDismiss, enabled = !saving) { Text(stringResource(R.string.cancel)) }
                Text(stringResource(R.string.new_album), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Button(
                    enabled = !saving && name.isNotBlank(),
                    onClick = {
                        scope.launch {
                            saving = true
                            try {
                                val album: AlbumDTO = VhsApplication.instance.api.request("/api/albums", "POST", NewAlbumBody(name.trim(), description.ifEmpty { null }))
                                onCreated(album)
                                onDismiss()
                            } catch (failure: ApiException) {
                                error = failure.message
                            } finally {
                                saving = false
                            }
                        }
                    },
                ) {
                    if (saving) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text(stringResource(R.string.create))
                }
            }
            Text(stringResource(R.string.album_label_header), style = MaterialTheme.typography.labelLarge, color = Secondary)
            OutlinedTextField(name, { name = it.take(80) }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.album_name)) }, singleLine = true)
            OutlinedTextField(description, { description = it.take(500) }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.album_description)) }, minLines = 3, maxLines = 5)
            Text(stringResource(R.string.album_label_footer), style = MaterialTheme.typography.bodySmall, color = Secondary)
            error?.let { ErrorBanner(it) }
            Spacer(Modifier.size(12.dp))
        }
    }
}
