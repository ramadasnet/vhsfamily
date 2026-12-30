package com.vhsfamily.app.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import com.vhsfamily.app.R
import com.vhsfamily.app.VhsApplication
import com.vhsfamily.app.data.ApiException
import com.vhsfamily.app.data.CreateInviteBody
import com.vhsfamily.app.data.FamilyDTO
import com.vhsfamily.app.data.FamilyDetailsResponse
import com.vhsfamily.app.data.FamilyInviteDTO
import com.vhsfamily.app.data.FamilyMemberDTO
import com.vhsfamily.app.data.UpdateFamilyBody
import java.text.DateFormat
import java.util.Date
import java.util.Locale

data class FamilySettingsUiState(
    val loading: Boolean = true,
    val details: FamilyDetailsResponse? = null,
    val invites: List<FamilyInviteDTO> = emptyList(),
    val currentUserId: String? = null,
    val isOwner: Boolean = false,
    val savingName: Boolean = false,
    val savedName: Boolean = false,
    val creatingInvite: Boolean = false,
    val inviteCreatedCount: Int = 0,
    /** The last invite created with an email address, to tell whether that email went out. */
    val emailedInvite: FamilyInviteDTO? = null,
    val busyMemberId: String? = null,
    val busyInviteId: String? = null,
    val copiedInviteId: String? = null,
    val error: String? = null,
)

/** Family settings sheet wired to /api/family and /api/family/invites. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FamilySettingsRoute(onDismiss: () -> Unit) {
    val app = VhsApplication.instance
    val session by app.session.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val user = session.user
    var state by remember {
        mutableStateOf(
            FamilySettingsUiState(
                currentUserId = user?.id,
                isOwner = user?.role == "owner",
            ),
        )
    }

    val load: suspend () -> Unit = {
        state = state.copy(loading = state.details == null, error = null)
        try {
            val (details, invites) = coroutineScope {
                val familyReq = async { app.api.request<FamilyDetailsResponse>("/api/family") }
                val invitesReq = async { app.api.request<List<FamilyInviteDTO>>("/api/family/invites") }
                familyReq.await() to invitesReq.await()
            }
            app.session.updateFamily(details.family)
            val owner = details.members.any { it.id == user?.id && it.role == "owner" } || user?.role == "owner"
            state = state.copy(loading = false, details = details, invites = invites, isOwner = owner, error = null)
        } catch (error: ApiException) {
            state = state.copy(loading = false, error = error.message)
        }
    }

    LaunchedEffect(user?.id) { load() }

    val copyInvite: (FamilyInviteDTO) -> Unit = { invite ->
        val clipboard = context.getSystemService(ClipboardManager::class.java)
        clipboard?.setPrimaryClip(ClipData.newPlainText("Invite", invite.url))
        state = state.copy(copiedInviteId = invite.id)
    }

    val shareSubject = stringResource(R.string.family_share_title, state.details?.family?.name ?: session.family?.name.orEmpty())
    val shareTitle = stringResource(R.string.family_share)
    val shareInvite: (FamilyInviteDTO) -> Unit = { invite ->
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, shareSubject)
            putExtra(Intent.EXTRA_TEXT, invite.url)
        }
        context.startActivity(Intent.createChooser(intent, shareTitle))
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        FamilySettingsContent(
            state = state,
            onDismiss = onDismiss,
            onRetry = { scope.launch { load() } },
            onSaveName = { newName ->
                val trimmed = newName.trim()
                if (trimmed.isEmpty()) return@FamilySettingsContent
                scope.launch {
                    state = state.copy(savingName = true, savedName = false, error = null)
                    try {
                        val updated: FamilyDTO = app.api.request("/api/family", "PATCH", UpdateFamilyBody(trimmed))
                        app.session.updateFamily(updated)
                        state = state.copy(
                            savingName = false,
                            savedName = true,
                            details = state.details?.copy(family = updated),
                        )
                    } catch (error: ApiException) {
                        state = state.copy(savingName = false, error = error.message)
                    }
                }
            },
            onCreateInvite = { email ->
                scope.launch {
                    state = state.copy(creatingInvite = true, emailedInvite = null, error = null)
                    try {
                        val invite: FamilyInviteDTO = app.api.request("/api/family/invites", "POST", CreateInviteBody(email.trim()))
                        state = state.copy(
                            creatingInvite = false,
                            inviteCreatedCount = state.inviteCreatedCount + 1,
                            invites = listOf(invite) + state.invites,
                            emailedInvite = invite.takeIf { !it.email.isNullOrBlank() },
                        )
                        if (invite.emailStatus != "sent") copyInvite(invite)
                    } catch (error: ApiException) {
                        state = state.copy(creatingInvite = false, error = error.message)
                    }
                }
            },
            onCopyInvite = copyInvite,
            onShareInvite = shareInvite,
            onRevokeInvite = { invite ->
                scope.launch {
                    state = state.copy(busyInviteId = invite.id, error = null)
                    try {
                        app.api.requestNoContent("/api/family/invites/${invite.id}", "DELETE")
                        state = state.copy(
                            busyInviteId = null,
                            invites = state.invites.filterNot { it.id == invite.id },
                            emailedInvite = state.emailedInvite?.takeIf { it.id != invite.id },
                        )
                    } catch (error: ApiException) {
                        state = state.copy(busyInviteId = null, error = error.message)
                    }
                }
            },
            onRemoveMember = { member ->
                scope.launch {
                    state = state.copy(busyMemberId = member.id, error = null)
                    try {
                        app.api.requestNoContent("/api/family/members/${member.id}", "DELETE")
                        state = state.copy(
                            busyMemberId = null,
                            details = state.details?.let { current ->
                                current.copy(members = current.members.filterNot { it.id == member.id })
                            },
                        )
                    } catch (error: ApiException) {
                        state = state.copy(busyMemberId = null, error = error.message)
                    }
                }
            },
        )
    }
}

/** Stateless family settings content: family rename, usage, members and invite links. */
@Composable
fun FamilySettingsContent(
    state: FamilySettingsUiState,
    onDismiss: () -> Unit,
    onRetry: () -> Unit,
    onSaveName: (String) -> Unit,
    onCreateInvite: (String) -> Unit,
    onCopyInvite: (FamilyInviteDTO) -> Unit,
    onShareInvite: (FamilyInviteDTO) -> Unit,
    onRevokeInvite: (FamilyInviteDTO) -> Unit,
    onRemoveMember: (FamilyMemberDTO) -> Unit,
) {
    val family = state.details?.family
    var nameInput by remember(family?.name) { mutableStateOf(family?.name.orEmpty()) }
    var inviteEmail by remember(state.inviteCreatedCount) { mutableStateOf("") }
    var pendingRemoval by remember { mutableStateOf<FamilyMemberDTO?>(null) }

    Column(
        Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 22.dp).navigationBarsPadding().imePadding(),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.family_settings), Modifier.weight(1f), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.done)) }
        }

        state.error?.let { error ->
            ErrorBanner(error)
            if (state.details == null) {
                FilledTonalButton(onClick = onRetry) { Text(stringResource(R.string.try_again)) }
            }
        }

        if (state.loading && state.details == null) {
            Box(Modifier.fillMaxWidth().padding(vertical = 48.dp), Alignment.Center) { CircularProgressIndicator() }
        } else if (family != null) {
            FamilySection(stringResource(R.string.family_name)) {
                if (state.isOwner) {
                    OutlinedTextField(
                        value = nameInput,
                        onValueChange = { nameInput = it.take(60) },
                        label = { Text(stringResource(R.string.family_name)) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Button(
                            onClick = { onSaveName(nameInput) },
                            enabled = !state.savingName && nameInput.trim().isNotEmpty() && nameInput.trim() != family.name,
                        ) {
                            Text(stringResource(if (state.savingName) R.string.family_saving else R.string.family_save))
                        }
                        if (state.savedName && nameInput.trim() == family.name) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Icon(Icons.Outlined.CheckCircle, null, tint = Tape, modifier = Modifier.size(18.dp))
                                Text(stringResource(R.string.family_saved), color = Tape, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                } else {
                    Text(family.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    Text(stringResource(R.string.family_owner_only_rename), style = MaterialTheme.typography.bodySmall, color = Secondary)
                }
            }

            state.details.usage?.let { usage ->
                FamilySection(stringResource(R.string.family_usage)) {
                    UsageRow(stringResource(R.string.plan), stringResource(if (family.plan == "premium") R.string.plan_premium else R.string.plan_free), Tape)
                    UsageRow(stringResource(R.string.tab_albums), usage.albums.toString())
                    UsageRow(stringResource(R.string.family_videos), usage.videos.toString())
                    UsageRow(stringResource(R.string.family_storage), formatStorageBytes(usage.storageBytes))
                }
            }

            FamilySection(stringResource(R.string.family_members)) {
                state.details.members.forEachIndexed { index, member ->
                    if (index > 0) HorizontalDivider(color = Color.White.copy(alpha = 0.08f))
                    val isSelf = member.id == state.currentUserId
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Box(Modifier.size(38.dp).clip(CircleShape).background(Brand.copy(alpha = 0.25f)), Alignment.Center) {
                            Text(member.name.take(1).uppercase(), fontWeight = FontWeight.Bold)
                        }
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            val title = if (isSelf) stringResource(R.string.family_member_you, member.name) else member.name
                            Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(member.email ?: stringResource(R.string.family_no_email), style = MaterialTheme.typography.bodySmall, color = Secondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        Text(
                            stringResource(if (member.role == "owner") R.string.family_role_owner else R.string.family_role_member),
                            style = MaterialTheme.typography.labelSmall,
                            color = Tape,
                            modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(Color.White.copy(alpha = 0.08f)).padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                        if (state.isOwner && !isSelf) {
                            IconButton(
                                onClick = { pendingRemoval = member },
                                enabled = state.busyMemberId != member.id,
                            ) {
                                Icon(Icons.Outlined.DeleteOutline, stringResource(R.string.family_remove), tint = MaterialTheme.colorScheme.error)
                            }
                        }
                    }
                }
            }

            FamilySection(stringResource(R.string.family_invites)) {
                Text(stringResource(R.string.family_invite_hint, family.name), style = MaterialTheme.typography.bodySmall, color = Secondary)
                OutlinedTextField(
                    value = inviteEmail,
                    onValueChange = { inviteEmail = it },
                    label = { Text(stringResource(R.string.family_invite_email_placeholder)) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, autoCorrectEnabled = false),
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(
                    onClick = { onCreateInvite(inviteEmail) },
                    enabled = !state.creatingInvite,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Icon(Icons.Outlined.PersonAdd, null, Modifier.size(18.dp))
                    Spacer(Modifier.size(8.dp))
                    val label = if (inviteEmail.isBlank()) {
                        if (state.creatingInvite) R.string.family_creating_invite else R.string.family_create_invite
                    } else {
                        if (state.creatingInvite) R.string.family_sending_invite else R.string.family_send_invite
                    }
                    Text(stringResource(label))
                }
                state.emailedInvite?.let { invite ->
                    val email = invite.email.orEmpty()
                    when (invite.emailStatus) {
                        "sent" -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Outlined.CheckCircle, null, tint = Tape, modifier = Modifier.size(18.dp))
                            Text(stringResource(R.string.family_invite_sent, email), color = Tape, style = MaterialTheme.typography.bodySmall)
                        }
                        "limited" -> ErrorBanner(stringResource(R.string.family_invite_limited, email))
                        else -> ErrorBanner(stringResource(R.string.family_invite_not_sent, email))
                    }
                }
                if (state.invites.isNotEmpty()) {
                    val dateFormat = remember { DateFormat.getDateInstance(DateFormat.MEDIUM) }
                    state.invites.forEach { invite ->
                        HorizontalDivider(color = Color.White.copy(alpha = 0.08f))
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(invite.url, style = Mono, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            val detail = buildString {
                                invite.email?.takeIf { it.isNotBlank() }?.let {
                                    append(stringResource(if (invite.emailedAt != null) R.string.family_invite_emailed_to else R.string.family_invite_not_emailed, it)).append(" · ")
                                }
                                append(stringResource(R.string.family_invite_expires, dateFormat.format(Date(invite.expiresAt.toLong()))))
                            }
                            Text(detail, style = MaterialTheme.typography.bodySmall, color = Secondary)
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                FilledTonalButton(onClick = { onCopyInvite(invite) }) {
                                    Icon(Icons.Outlined.ContentCopy, null, Modifier.size(16.dp))
                                    Spacer(Modifier.size(6.dp))
                                    Text(stringResource(if (state.copiedInviteId == invite.id) R.string.family_copied else R.string.family_copy))
                                }
                                OutlinedButton(onClick = { onShareInvite(invite) }) {
                                    Icon(Icons.Outlined.Share, null, Modifier.size(16.dp))
                                    Spacer(Modifier.size(6.dp))
                                    Text(stringResource(R.string.family_share))
                                }
                                TextButton(
                                    onClick = { onRevokeInvite(invite) },
                                    enabled = state.busyInviteId != invite.id,
                                ) {
                                    Text(stringResource(R.string.family_revoke), color = MaterialTheme.colorScheme.error)
                                }
                            }
                        }
                    }
                }
            }
        }
        Spacer(Modifier.size(16.dp))
    }

    pendingRemoval?.let { member ->
        AlertDialog(
            onDismissRequest = { pendingRemoval = null },
            title = { Text(stringResource(R.string.family_remove_title)) },
            text = { Text(stringResource(R.string.family_remove_text, member.name)) },
            confirmButton = {
                TextButton(onClick = {
                    pendingRemoval = null
                    onRemoveMember(member)
                }) {
                    Text(stringResource(R.string.family_remove), color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingRemoval = null }) {
                    Text(stringResource(R.string.cancel))
                }
            },
        )
    }
}

@Composable
private fun FamilySection(title: String, content: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title.uppercase(), style = MaterialTheme.typography.labelMedium, color = Secondary)
        GlassCard(padding = 18.dp) { Column(verticalArrangement = Arrangement.spacedBy(12.dp), content = content) }
    }
}

@Composable
private fun UsageRow(label: String, value: String, color: Color = Secondary) {
    Row(Modifier.fillMaxWidth()) {
        Text(label, Modifier.weight(1f))
        Text(value, color = color, style = Mono)
    }
}

internal fun formatStorageBytes(bytes: Double): String {
    if (bytes < 1024) return "${bytes.toLong()} B"
    val kb = bytes / 1024.0
    if (kb < 1024) return String.format(Locale.ROOT, "%.1f KB", kb)
    val mb = kb / 1024.0
    if (mb < 1024) return String.format(Locale.ROOT, "%.1f MB", mb)
    val gb = mb / 1024.0
    return String.format(Locale.ROOT, "%.2f GB", gb)
}
