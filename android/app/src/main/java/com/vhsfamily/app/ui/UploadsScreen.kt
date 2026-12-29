package com.vhsfamily.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material.icons.outlined.Photo
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Upload
import androidx.compose.material.icons.outlined.Verified
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.vhsfamily.app.R
import com.vhsfamily.app.upload.UploadJob
import com.vhsfamily.app.upload.UploadPhase
import kotlin.math.roundToInt

/** Compact inline upload status banner shown when uploads are in flight, failed, or have a storage error. */
@Composable
fun UploadStatusBanner(
    jobs: List<UploadJob>,
    storageError: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val active = jobs.filter { !it.terminal && it.error == null }
    val failed = jobs.filter { !it.terminal && it.error != null }
    if (active.isEmpty() && failed.isEmpty() && storageError == null) return
    val progress = if (active.isNotEmpty()) active.map { it.progress }.average().toFloat() else 0f
    val hasFailure = failed.isNotEmpty() || storageError != null

    GlassCard(
        modifier = modifier.clickable(onClick = onClick),
        shape = RoundedCornerShape(18.dp),
        padding = 16.dp,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Icon(
                    if (hasFailure && active.isEmpty()) Icons.Outlined.ErrorOutline else Icons.Outlined.Upload,
                    null,
                    tint = if (hasFailure && active.isEmpty()) MaterialTheme.colorScheme.error else Tape,
                    modifier = Modifier.size(20.dp),
                )
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    val headline = when {
                        active.isNotEmpty() -> pluralStringResource(R.plurals.uploads_in_progress, active.size, active.size)
                        failed.isNotEmpty() -> pluralStringResource(R.plurals.uploads_failed_count, failed.size, failed.size)
                        else -> storageError.orEmpty()
                    }
                    Text(headline, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                    if (active.isNotEmpty() && failed.isNotEmpty()) {
                        Text(
                            pluralStringResource(R.plurals.uploads_failed_count, failed.size, failed.size),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error,
                        )
                    } else {
                        Text(stringResource(R.string.uploads_tap_to_manage), style = MaterialTheme.typography.bodySmall, color = Secondary)
                    }
                }
                if (active.isNotEmpty()) {
                    Text("${(progress * 100).roundToInt()}%", style = Mono, color = Tape)
                }
            }
            if (active.isNotEmpty()) {
                LinearProgressIndicator(progress = { progress }, modifier = Modifier.fillMaxWidth(), color = Brand)
            }
        }
    }
}

/** Modal bottom sheet for managing queued, active, failed and finished uploads without a dedicated tab. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UploadsSheet(
    jobs: List<UploadJob>,
    status: (UploadJob) -> String,
    storageError: String?,
    onRetry: (UploadJob) -> Unit,
    onCancel: (UploadJob) -> Unit,
    onClearFinished: () -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        UploadsSheetContent(jobs, status, storageError, onRetry, onCancel, onClearFinished, onDismiss)
    }
}

/** Stateless upload queue content used in [UploadsSheet] and screenshot tests. */
@Composable
fun UploadsSheetContent(
    jobs: List<UploadJob>,
    status: (UploadJob) -> String,
    storageError: String?,
    onRetry: (UploadJob) -> Unit,
    onCancel: (UploadJob) -> Unit,
    onClearFinished: () -> Unit,
    onDismiss: () -> Unit,
) {
    val hasFinished = jobs.any { it.terminal }
    LazyColumn(
        Modifier.padding(horizontal = 22.dp).navigationBarsPadding(),
        contentPadding = PaddingValues(bottom = 34.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.uploads_title), Modifier.weight(1f), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                if (hasFinished) {
                    TextButton(onClick = onClearFinished) { Text(stringResource(R.string.uploads_clear_finished)) }
                }
                TextButton(onClick = onDismiss) { Text(stringResource(R.string.done)) }
            }
        }
        storageError?.let { item { ErrorBanner(it) } }
        if (jobs.isEmpty()) {
            item { CollectionEmpty(stringResource(R.string.uploads_empty_title), stringResource(R.string.uploads_empty_subtitle)) }
        }
        items(jobs, key = { it.id }) { job ->
            UploadCard(job, status(job), { onRetry(job) }, { onCancel(job) })
        }
    }
}

@Composable
private fun UploadCard(job: UploadJob, status: String, onRetry: () -> Unit, onCancel: () -> Unit) {
    val done = job.phase == UploadPhase.Done
    val isPhoto = job.metadata?.mediaType == "photo"
    GlassCard {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(48.dp).clip(RoundedCornerShape(14.dp)).background(Color.White.copy(alpha = 0.08f)), Alignment.Center) {
                    Icon(
                        when {
                            done -> Icons.Outlined.Verified
                            isPhoto -> Icons.Outlined.Photo
                            else -> Icons.Outlined.Movie
                        },
                        null,
                        tint = if (done) Tape else Brand,
                    )
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(job.title ?: stringResource(R.string.preparing_your_media), fontFamily = FontFamily.Serif, style = MaterialTheme.typography.titleMedium, maxLines = 2)
                    Text(status, style = Mono, color = Secondary)
                }
                Text("${(job.progress * 100).roundToInt()}%", style = Mono, color = Tape)
            }
            LinearProgressIndicator(progress = { job.progress.toFloat() }, Modifier.fillMaxWidth(), color = if (done) Tape else Brand)
            job.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
            if (!job.terminal) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (job.error != null) {
                        Button(onClick = onRetry) {
                            Icon(Icons.Outlined.Refresh, null, Modifier.size(18.dp))
                            Spacer(Modifier.size(6.dp))
                            Text(stringResource(R.string.retry))
                        }
                    }
                    if (!job.cancelRequested && !job.videoComplete) {
                        OutlinedButton(onClick = onCancel) {
                            Icon(Icons.Outlined.Close, null, Modifier.size(18.dp))
                            Spacer(Modifier.size(6.dp))
                            Text(stringResource(R.string.cancel))
                        }
                    }
                }
            }
        }
    }
}
