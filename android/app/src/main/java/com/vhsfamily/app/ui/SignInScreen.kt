package com.vhsfamily.app.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.background
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.vhsfamily.app.R
import com.vhsfamily.app.data.SessionState

/** Sign-in: Sign in with Google first, the server's web flow for every other provider. */
@Composable
fun SignInScreen(state: SessionState, onGoogle: () -> Unit, onOtherOptions: () -> Unit, onSettings: () -> Unit, nativeGoogle: Boolean) {
    CinemaBackground {
        Column(
            Modifier.verticalScroll(rememberScrollState()).statusBarsPadding().navigationBarsPadding().padding(horizontal = 28.dp).padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(26.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(7.dp).clip(CircleShape).background(Brand))
                Spacer(Modifier.size(7.dp))
                Text(stringResource(R.string.family_archive), style = Eyebrow.copy(letterSpacing = 3.sp), color = Tape)
                Spacer(Modifier.weight(1f))
                Text(stringResource(R.string.est_always), style = Mono.copy(fontSize = 11.sp), color = Secondary)
                IconButton(onClick = onSettings) { Icon(Icons.Outlined.Settings, stringResource(R.string.settings)) }
            }
            Box(Modifier.padding(vertical = 24.dp)) {
                TapeArtwork(Modifier.fillMaxWidth().height(224.dp).rotate(-4f).clip(RoundedCornerShape(26.dp)), large = true)
                Text(
                    stringResource(R.string.play_it_back),
                    Modifier.align(Alignment.BottomEnd).rotate(3f).background(Tape).padding(12.dp),
                    style = Eyebrow.copy(fontSize = 12.sp),
                    color = Color.Black,
                )
            }
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(verticalAlignment = Alignment.Bottom) {
                    Text(stringResource(R.string.brand_vhs), color = Brand, fontSize = 46.sp, fontWeight = FontWeight.Black)
                    Text(stringResource(R.string.brand_family), color = Color.White, fontSize = 38.sp, fontWeight = FontWeight.Light)
                }
                Text(stringResource(R.string.sign_in_headline), fontSize = 34.sp, lineHeight = 40.sp, fontWeight = FontWeight.Bold, letterSpacing = (-1).sp)
                Text(stringResource(R.string.sign_in_subtitle), color = Secondary, lineHeight = 22.sp)
            }
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                // Above the buttons, so short screens don't push a failed sign-in's message out of view.
                state.error?.let { ErrorBanner(it) }
                if (nativeGoogle) Button(
                    onClick = onGoogle,
                    enabled = !state.signingIn,
                    modifier = Modifier.fillMaxWidth().height(54.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Color.White, contentColor = Color(0xFF1F1F1F)),
                ) {
                    Image(painterResource(R.drawable.ic_google_g), null, Modifier.size(20.dp))
                    Spacer(Modifier.size(12.dp))
                    Text(stringResource(R.string.sign_in_google), fontWeight = FontWeight.Medium, fontSize = 16.sp)
                }
                OutlinedButton(onClick = onOtherOptions, enabled = !state.signingIn, modifier = Modifier.fillMaxWidth().height(54.dp)) {
                    if (state.signingIn) {
                        CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.size(10.dp))
                    }
                    Text(stringResource(R.string.other_sign_in), color = Color.White)
                }
            }
            Text(
                stringResource(R.string.sign_in_footer),
                Modifier.fillMaxWidth(),
                style = Mono.copy(fontFamily = FontFamily.Default),
                color = Secondary.copy(alpha = 0.7f),
                textAlign = TextAlign.Center,
            )
        }
    }
}
