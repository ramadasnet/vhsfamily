package net.ramadas.vhsfamily.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Upload
import androidx.compose.material.icons.outlined.Verified
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import net.ramadas.vhsfamily.R
import net.ramadas.vhsfamily.upload.UploadJob
import net.ramadas.vhsfamily.upload.UploadPhase
import kotlin.math.roundToInt

/** Uploads tab: every job of the signed-in account with progress, status, retry and cancel. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UploadsScreen(
    jobs: List<UploadJob>,
    status: (UploadJob) -> String,
    storageError: String?,
    onRetry: (UploadJob) -> Unit,
    onCancel: (UploadJob) -> Unit,
    onSettings: () -> Unit,
) {
    Scaffold(
        containerColor = Color.Transparent,
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.tab_uploads), fontWeight = FontWeight.Bold) },
                actions = { IconButton(onClick = onSettings) { Icon(Icons.Outlined.AccountCircle, stringResource(R.string.settings)) } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Color.Transparent),
            )
        },
    ) { padding ->
        LazyColumn(Modifier.padding(padding).fillMaxSize(), contentPadding = PaddingValues(22.dp), verticalArrangement = Arrangement.spacedBy(22.dp)) {
            item { Eyebrow(stringResource(R.string.bring_memories_home), Icons.Outlined.Upload) }
            storageError?.let { item { ErrorBanner(it) } }
            if (jobs.isEmpty()) item { CollectionEmpty(stringResource(R.string.uploads_empty_title), stringResource(R.string.uploads_empty_subtitle)) }
            items(jobs, key = { it.id }) { job -> UploadCard(job, status(job), { onRetry(job) }, { onCancel(job) }) }
        }
    }
}

@Composable
private fun UploadCard(job: UploadJob, status: String, onRetry: () -> Unit, onCancel: () -> Unit) {
    val done = job.phase == UploadPhase.Done
    GlassCard {
        Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Box(Modifier.size(48.dp).clip(RoundedCornerShape(14.dp)).background(Color.White.copy(alpha = 0.08f)), Alignment.Center) {
                    Icon(if (done) Icons.Outlined.Verified else Icons.Outlined.Movie, null, tint = if (done) Tape else Brand)
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(job.title ?: stringResource(R.string.preparing_your_film), fontFamily = FontFamily.Serif, style = MaterialTheme.typography.titleMedium, maxLines = 2)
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
