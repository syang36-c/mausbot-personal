package com.openmausbot.companion.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openmausbot.companion.core.APIError
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.permissions.CompanionPermissions
import com.openmausbot.companion.core.PairingInvite
import com.openmausbot.companion.core.PairingRouteError
import com.openmausbot.companion.core.ServerPairingRetryError
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.discovery.DiscoveredService
import com.openmausbot.companion.discovery.DiscoveryState
import com.openmausbot.companion.discovery.toConnection
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Pairing: scan the computer's QR, confirm its identity, and connect — the port
 * of `ios/App/PairingView.swift`.
 *
 * Three ways in, because discovery is allowed to fail. NSD finds the computer by
 * name when the network cooperates; when it does not — a guest network with
 * multicast off, a responder that could not take port 5353 — the address the
 * desktop panel prints is typed instead.
 *
 * Only the first of the three is on screen to begin with. The other two live
 * behind **Other ways to connect**, and opening that is what starts a browse and
 * what asks for the nearby-devices permission a browse needs — the port of
 * `.onChange(of: showingOtherWays)` in `ios/App/PairingView.swift`. This screen
 * used to browse from the moment it existed, so someone who only ever meant to
 * scan the QR code printed on their own computer paid for a local search they
 * never looked at, and met a permission dialog to make it work.
 *
 * A scan never pairs by itself. A scanned or deep-linked invite fills the form
 * and the user confirms the computer's name and address before anything is
 * redeemed (§6).
 */
@Composable
fun PairingScreen(onCancel: () -> Unit) {
    val environment = LocalCompanion.current
    val session = environment.session
    val scope = rememberCoroutineScope()
    // `PairingView.swift` fires `Haptics.selection()` on every one of these:
    // scanning, picking a discovered computer, taking a typed address, both
    // submits, and going back to the list.
    val haptics = rememberHaptics()

    val secrets = PairingSecrets

    var manualAddress by rememberSaveable { mutableStateOf("") }
    // Saved instance state holds the computer and a handle, never a secret. A
    // rotation keeps the same process, so PairingSecrets still has the scanned
    // credential and the typed digits; a restore after the system killed the app
    // gets an empty store, and the confirm step asks for a rescan rather than
    // replaying a token that may already have been redeemed (§6).
    var pending by rememberSaveable(stateSaver = PendingPairingSaver) {
        mutableStateOf<PendingPairing?>(null)
    }
    // A pending pairing restored after a process restart carries a handle this
    // store never minted, so writes to it would go nowhere and the next rotation
    // would find the code field empty again. Give a typed pairing a fresh slot
    // before it accepts input; a scanned one stays orphaned, which is the rescan
    // case.
    LaunchedEffect(pending?.handle) {
        val current = pending ?: return@LaunchedEffect
        val rebound = current.rebindingIfOrphaned(secrets)
        if (rebound !== current) pending = rebound
    }
    // Read back out of the process-scoped store, so a rotation does not lose the
    // digits and a process restart does.
    var code by remember(pending?.handle) { mutableStateOf(secrets.code(pending?.handle)) }
    // Presentational only: the spinner and the disabled buttons. Whether an
    // attempt is in flight is the secret store's answer, not this flag's —
    // `PairingSecrets` is the one object that can refuse to replace the slot.
    var pairing by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    var showingScanner by remember { mutableStateOf(false) }
    // "Looking…" forever is not an answer. After a few seconds with nothing
    // found, say the thing that is almost always true.
    var searchedLongEnough by remember { mutableStateOf(false) }
    // Closed to begin with, so the QR path — the one the desktop points at — is
    // the whole screen until somebody asks for more.
    var showingOtherWays by rememberSaveable { mutableStateOf(false) }

    val permissionSnapshot by environment.permissions.snapshot.collectAsState()

    LaunchedEffect(showingOtherWays) {
        searchedLongEnough = false
        if (!showingOtherWays) return@LaunchedEffect
        // Nearby devices, and on API 37 the local network, are asked for here
        // and nowhere else in the app. This is the first moment the app has any
        // use for them, and the person has just said what that use is.
        val missing = environment.permissions.discoveryPermissions()
        if (missing.isNotEmpty()) environment.requestPermissions(missing)
        delay(8_000)
        searchedLongEnough = true
    }

    // The credential goes to the process-scoped store; only the handle is ever
    // held by composition state, and the handle is minted with the computer it
    // belongs to, so this screen never has two halves to line up.
    fun openPending(connection: Connection, fromScan: Boolean) {
        val opened = PendingPairing.opening(secrets, connection, fromScan) ?: return
        pending = opened
        code = ""
        failure = null
    }

    // Android 17 blocks the Wi-Fi socket of a pairing until local network access is allowed, and the
    // pairing only becomes the app's connection after it is redeemed, so ask while the form is open.
    LaunchedEffect(pending?.handle) {
        val connection = pending?.connection ?: return@LaunchedEffect
        if (environment.permissions.localNetworkNeeded(connection)) {
            environment.requestPermissions(arrayOf(CompanionPermissions.PERMISSION_ACCESS_LOCAL_NETWORK))
        }
    }

    val invite by session.pairingInvite.collectAsState()
    // One key, and it is the invite. `takeInvite` refuses while a redemption
    // holds the slot, and what brings the refused invitation back is not a
    // second key on this effect but `endAttemptTaking` in submit's `finally` —
    // releasing the slot is the retry. Opening the confirmation and emptying
    // the queue are one transaction on the other side of the boundary, which is
    // what `accept(_:)` in `ios/App/PairingView.swift` expresses as
    // `guard submission.allowsNavigation`.
    LaunchedEffect(invite) {
        val accepted = invite ?: return@LaunchedEffect
        val next = secrets.takeInvite(pending, accepted, session::consumePairingInvite)
        if (next !== pending) {
            pending = next
            code = ""
            failure = null
        }
    }

    // Session raises pairing problems through actionError; on this screen they
    // belong next to the form rather than in a modal on top of it.
    val actionError by session.actionErrorFlow.collectAsState()
    LaunchedEffect(actionError) {
        val message = actionError ?: return@LaunchedEffect
        failure = message
        session.actionError = null
    }

    // Cold, and collected only while the panel is open: collecting is what
    // starts the browse, and cancelling the collection is what stops it. The key
    // is the panel, so closing it tears the browse down the way `.onDisappear`
    // does on iOS — and entering this screen starts nothing at all.
    val discovery by produceState<DiscoveryState>(DiscoveryState.Idle, showingOtherWays) {
        if (!showingOtherWays) {
            value = DiscoveryState.Idle
            return@produceState
        }
        environment.discovery.discover().collect { value = it }
    }

    // System Back goes one step back, like the visible exits: scanner to the form,
    // confirmation to the list, and nothing at all while a redemption is in flight.
    BackHandler(enabled = showingScanner) { showingScanner = false }
    BackHandler(enabled = !showingScanner && pending != null && !pairing) {
        val current = pending ?: return@BackHandler
        pending = null
        code = ""
        secrets.clear(current.handle)
        failure = null
    }
    BackHandler(enabled = pairing) {}

    if (showingScanner) {
        QrScannerScreen(
            onCancel = { showingScanner = false },
            validate = { payload ->
                val scanned = PairingInvite.parse(payload)
                val scanLang = environment.chatPreferences.language.value.ui
                if (scanned == null) {
                    scanLang.pick(
                        en = "That isn't an OpenMausBot pairing QR code.",
                        zh = "这不是 OpenMausBot 的配对二维码。",
                    )
                } else if (scanned.relayOnly) {
                    scanLang.pick(
                        en = PairingCopy.RELAY_ONLY,
                        zh = "这个二维码只能通过 MausBot Relay 连接，本应用暂不支持。请在电脑上开启 Tailscale 或公网地址后重新扫描。",
                    )
                } else {
                    // Session decides whether this invite may be accepted at all
                    // (already paired, credential already burned) and publishes
                    // it as `pairingInvite` for the confirm step above.
                    session.receivePairingURL(payload)
                    showingScanner = false
                    null
                }
            },
        )
        return
    }

    fun submit(connection: Connection, credential: String, cameFromScanner: Boolean) {
        val selectedHandle = pending?.handle
        val pairRequestId = secrets.pairRequestId(selectedHandle) ?: return
        // Claims the slot for this redemption. It refuses a second submit, and
        // from here the store will not open a slot for an arriving deep link,
        // so the credential being redeemed cannot be replaced under it.
        if (!secrets.beginAttempt(selectedHandle)) return
        pairing = true
        failure = null
        scope.launch {
            try {
                session.pair(connection, credential, pairRequestId)
                // Every cleanup below names the handle this attempt owns. The
                // slot may already belong to a newer invite, and erasing that
                // one would cost the user a trip back to the computer (§6).
                secrets.clear(selectedHandle)
            } catch (error: Throwable) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                failure = session.actionError
                    ?: (error as? APIError)?.message(environment.chatPreferences.language.value.ui)
                    ?: error.message
                    ?: environment.chatPreferences.language.value.ui.pick(en = "Pairing failed.", zh = "配对失败。")
                session.actionError = null
                when (pairingFailureDisposition(error, cameFromScanner)) {
                    PairingFailureDisposition.RETAIN_ATTEMPT -> {
                        // Neither the credential nor its request id leaves memory: Retry is the
                        // same idempotent logical request, possibly recovering a lost response.
                    }
                    PairingFailureDisposition.DROP_SCANNED_ATTEMPT -> {
                        if (pending?.handle == selectedHandle) pending = null
                        secrets.clear(selectedHandle)
                    }
                    PairingFailureDisposition.RESET_TYPED_ATTEMPT -> {
                        if (pending?.handle == selectedHandle) code = ""
                        secrets.resetAttempt(selectedHandle)
                    }
                }
            } finally {
                // Releasing the slot is also the retry. An invite that landed in
                // the window before Session marked this attempt was published
                // rather than deferred, and refused above; this is where it is
                // finally taken, in the same step that frees the slot.
                val next = secrets.endAttemptTaking(
                    handle = selectedHandle,
                    current = pending,
                    invite = session.pairingInvite.value,
                    consume = session::consumePairingInvite,
                )
                if (next !== pending) {
                    pending = next
                    code = ""
                    failure = null
                }
                pairing = false
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 24.dp),
        verticalArrangement = Arrangement.spacedBy(24.dp),
    ) {
        val language by environment.chatPreferences.language.collectAsState()
        val lang = language.ui
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = lang.pick(en = "Pair with a computer", zh = "与电脑配对"),
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f),
            )
            // The way back out, which the first run needs and which iOS puts in
            // the same place. Refused while a redemption is in flight, because a
            // credential that may already have reached the computer must not be
            // abandoned halfway (§6) — the port of `.disabled(!allowsNavigation)`.
            TextButton(onClick = onCancel, enabled = !pairing) { Text(lang.pick(en = "Not now", zh = "以后再说")) }
        }

        val selected = pending
        if (selected != null) {
            CodeSection(
                lang = lang,
                confirmation = PairingConfirmation.of(selected, secrets),
                code = code,
                onCodeChange = { value ->
                    val normalized = value.uppercase(java.util.Locale.ROOT)
                        .filter { it in 'A'..'Z' || it in '0'..'9' }.take(12)
                    code = normalized
                    secrets.setCode(selected.handle, normalized)
                },
                pairing = pairing,
                onSubmit = { credential ->
                    haptics.play(HapticCue.SELECT)
                    submit(selected.connection, credential, selected.fromScan)
                },
                onCancel = {
                    haptics.play(HapticCue.SELECT)
                    pending = null
                    code = ""
                    secrets.clear(selected.handle)
                    failure = null
                },
            )
        } else {
            SetupSection(
                lang = lang,
                onScan = {
                    haptics.play(HapticCue.SELECT)
                    failure = null
                    showingScanner = true
                },
            )
            OtherWaysSection(
                lang = lang,
                expanded = showingOtherWays,
                onToggle = {
                    haptics.play(HapticCue.SELECT)
                    showingOtherWays = !showingOtherWays
                },
            ) {
                DiscoverySection(
                    lang = lang,
                    discovery = discovery,
                    searchedLongEnough = searchedLongEnough,
                    onChoose = { service ->
                        haptics.play(HapticCue.SELECT)
                        failure = null
                        val connection = service.toConnection()
                        if (connection == null) {
                            failure = lang.pick(
                                en = "That computer did not answer with an address. " +
                                    "Enter the address shown in Phone settings instead.",
                                zh = "这台电脑没有返回地址。请输入电脑上“设置 → 设备”里手机页面显示的地址。",
                            )
                        } else {
                            openPending(connection, fromScan = false)
                        }
                    },
                )
                // Next to the list it makes empty, and only once the search it
                // describes is the thing on screen.
                if (permissionSnapshot.discoveryNeedsRequest) {
                    Text(
                        text = lang.pick(
                            en = "Searching this network needs " +
                                "${permissionSnapshot.missingDiscovery.joinToString()}, which is " +
                                "still off. The QR code and the address below work without it.",
                            zh = "搜索此网络需要 ${permissionSnapshot.missingDiscovery.joinToString()} 权限，目前仍未开启。不开启也可以通过二维码或下方的地址连接。",
                        ),
                        style = MaterialTheme.typography.bodyMedium,
                        color = secondaryTint,
                    )
                }
                ManualSection(
                    lang = lang,
                    address = manualAddress,
                    onAddressChange = { manualAddress = it },
                    onContinue = {
                        haptics.play(HapticCue.SELECT)
                        failure = null
                        val pastedLink = manualAddress.trim()
                        val pasted = PairingInvite.parse(pastedLink)
                        if (pasted != null) {
                            if (pasted.relayOnly) {
                                failure = lang.pick(
                                    en = PairingCopy.RELAY_ONLY,
                                    zh = "这个链接只能通过 MausBot Relay 连接，本应用暂不支持。请在电脑上开启 Tailscale 或公网地址后重新复制。",
                                )
                            } else {
                                session.receivePairingURL(pastedLink)
                                manualAddress = ""
                            }
                            return@ManualSection
                        }
                        val connection = Connection.parse(manualAddress)
                        if (connection == null) {
                            failure = lang.pick(
                                en = AddressEdit.INVALID,
                                zh = "请输入安全的 https:// 地址、192.168.1.42:8810，或类似 macbook.tail1234.ts.net 的名称。",
                            )
                        } else {
                            openPending(connection, fromScan = false)
                        }
                    },
                )
            }
        }

        failure?.let {
            Text(text = it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

/**
 * The QR code is the way in; this is everything else, folded away until asked
 * for. Opening it is a decision with a cost — a local search, and the permission
 * that search needs — so it is a decision the person makes, not one the screen
 * makes for them.
 */
@Composable
private fun OtherWaysSection(
    lang: UiLanguage = UiLanguage.EN,
    expanded: Boolean,
    onToggle: () -> Unit,
    content: @Composable () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        TextButton(onClick = onToggle, modifier = Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = lang.pick(en = "Other ways to connect", zh = "其他连接方式"),
                    modifier = Modifier.weight(1f),
                    textAlign = TextAlign.Start,
                    fontWeight = FontWeight.SemiBold,
                )
                Icon(
                    imageVector = if (expanded) {
                        Icons.Filled.KeyboardArrowUp
                    } else {
                        Icons.Filled.KeyboardArrowDown
                    },
                    contentDescription = null,
                )
            }
        }
        if (expanded) {
            Column(verticalArrangement = Arrangement.spacedBy(24.dp)) { content() }
        }
    }
}

internal enum class PairingFailureDisposition {
    RETAIN_ATTEMPT,
    DROP_SCANNED_ATTEMPT,
    RESET_TYPED_ATTEMPT,
}

/** Route ambiguity and retryable server refusals keep the same logical request alive. */
internal fun pairingFailureDisposition(
    error: Throwable,
    cameFromScanner: Boolean,
): PairingFailureDisposition = when {
    error is PairingRouteError || error is ServerPairingRetryError -> PairingFailureDisposition.RETAIN_ATTEMPT
    cameFromScanner -> PairingFailureDisposition.DROP_SCANNED_ATTEMPT
    else -> PairingFailureDisposition.RESET_TYPED_ATTEMPT
}

@Composable
private fun SetupSection(lang: UiLanguage = UiLanguage.EN, onScan: () -> Unit) {
    SectionCard(title = lang.pick(en = "On your computer", zh = "在电脑上操作")) {
        Text(
            lang.pick(en = "1.  Open OpenMausBot → Settings → Devices", zh = "1.  打开 OpenMausBot → 设置 → 设备"),
            style = MaterialTheme.typography.bodyMedium,
        )
        Text(
            lang.pick(en = "2.  Choose Add a device, then Phone", zh = "2.  选择“添加设备”，再选“手机”"),
            style = MaterialTheme.typography.bodyMedium,
        )
        Button(onClick = onScan, modifier = Modifier.fillMaxWidth()) {
            Text(lang.pick(en = "Scan QR Code", zh = "扫描二维码"))
        }
        Text(
            text = lang.pick(
                en = "Scan the QR code, check the computer name, and confirm. The address and " +
                    "one-time credential are filled securely for you.",
                zh = "扫描二维码，核对电脑名称并确认即可，地址和一次性凭据会安全地自动填入。",
            ),
            style = MaterialTheme.typography.bodyMedium,
            color = secondaryTint,
        )
    }
}

@Composable
private fun DiscoverySection(
    lang: UiLanguage = UiLanguage.EN,
    discovery: DiscoveryState,
    searchedLongEnough: Boolean,
    onChoose: (DiscoveredService) -> Unit,
) {
    val active = discovery as? DiscoveryState.Active
    SectionCard(title = lang.pick(en = "On this network", zh = "在此网络上")) {
        val problem = active?.failure
        when {
            problem != null -> Text(problem, style = MaterialTheme.typography.bodyMedium, color = secondaryTint)

            active == null || active.found.isEmpty() -> {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                    Text(lang.pick(en = "Looking…", zh = "正在查找…"), color = secondaryTint, style = MaterialTheme.typography.bodyMedium)
                }
                if (searchedLongEnough) {
                    // NSD is multicast: it does not cross subnets, and guest
                    // networks usually block it between clients even within one.
                    // Different Wi-Fi on the two devices is by far the most
                    // common reason this list stays empty.
                    Text(
                        text = lang.pick(
                            en = "Nothing found yet. Check that this phone and your computer are on " +
                                "the same Wi-Fi network — a guest network often blocks them from seeing " +
                                "each other. You can always enter the address below instead.",
                            zh = "还没有找到。请确认手机和电脑连接的是同一个 Wi-Fi（访客网络通常会阻止设备互相发现）。你也可以直接在下方输入地址。",
                        ),
                        style = MaterialTheme.typography.bodyMedium,
                        color = secondaryTint,
                    )
                    // The honest answer when a network refuses to cooperate.
                    Text(
                        text = lang.pick(
                            en = "If it never appears, install Tailscale on both and sign in to the " +
                                "same account — Phone settings will then show a name ending in " +
                                ".ts.net to enter below.",
                            zh = "如果一直找不到，请在两台设备上安装 Tailscale 并登录同一个账号，然后在下方输入“设置 → 设备”里手机页面显示的以 .ts.net 结尾的地址。",
                        ),
                        style = MaterialTheme.typography.bodyMedium,
                        color = secondaryTint,
                    )
                }
            }

            else -> Unit
        }

        active?.found?.forEach { service ->
            TextButton(
                onClick = { onChoose(service) },
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(service.name, modifier = Modifier.fillMaxWidth(), textAlign = TextAlign.Start)
            }
        }
    }
}

@Composable
private fun ManualSection(
    lang: UiLanguage = UiLanguage.EN,
    address: String,
    onAddressChange: (String) -> Unit,
    onContinue: () -> Unit,
) {
    SectionCard(title = lang.pick(en = "Or enter the address", zh = "或输入地址")) {
        OutlinedTextField(
            value = address,
            onValueChange = onAddressChange,
            placeholder = { Text(lang.pick(en = "Address, or the pairing link you copied", zh = "地址，或复制的配对链接")) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
            modifier = Modifier.fillMaxWidth(),
        )
        Button(
            onClick = onContinue,
            enabled = address.isNotBlank(),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text(lang.pick(en = "Continue", zh = "继续"))
        }
        Text(
            text = lang.pick(
                en = "Whatever Phone settings on your computer shows — a secure https:// " +
                    "address, an address on this network, or a Tailscale name like " +
                    "macbook.tail1234.ts.net:8810.",
                zh = "输入电脑上“设置 → 设备”里手机页面显示的地址，例如 https:// 地址、本地网络地址，或 macbook.tail1234.ts.net:8810 这样的 Tailscale 名称。",
            ),
            style = MaterialTheme.typography.bodyMedium,
            color = secondaryTint,
        )
    }
}

@Composable
private fun CodeSection(
    lang: UiLanguage = UiLanguage.EN,
    confirmation: PairingConfirmation,
    code: String,
    onCodeChange: (String) -> Unit,
    pairing: Boolean,
    onSubmit: (String) -> Unit,
    onCancel: () -> Unit,
) {
    SectionCard(title = lang.pick(en = "Confirm computer", zh = "确认电脑")) {
        // Name and address sit above the branch, as they do in `PairingView.swift`:
        // the user is confirming which computer at which address, and that is the
        // same question whether the credential came from a QR code or the six
        // digits are about to be typed.
        Text(confirmation.name, style = MaterialTheme.typography.titleMedium)
        Row(modifier = Modifier.fillMaxWidth()) {
            Text(lang.pick(en = "Address", zh = "地址"), color = secondaryTint, style = MaterialTheme.typography.bodyMedium)
            Spacer(Modifier.weight(1f))
            Text(confirmation.address, style = MaterialTheme.typography.bodyMedium, fontFamily = FontFamily.Monospace)
        }
        val localizedNotice = when (lang) {
            UiLanguage.EN -> confirmation.notice
            UiLanguage.ZH -> when (confirmation.step) {
                is PairingConfirmation.Step.Confirm -> if (confirmation.encrypted) {
                    "仅当这是你刚扫描的二维码对应的电脑时才继续。确认后将建立端到端加密连接，只有这部手机和那台电脑能读取内容。"
                } else {
                    "仅当这是你刚扫描的二维码对应的电脑时才继续。请使用可信的 Wi-Fi 网络或 Tailnet。"
                }
                PairingConfirmation.Step.EnterCode ->
                    "请输入电脑或服务器上显示的配对码："
                PairingConfirmation.Step.Rescan ->
                    "应用已重新启动，请再次扫描二维码。"
            }
        }
        Text(localizedNotice, style = MaterialTheme.typography.bodyMedium, color = secondaryTint)

        when (val step = confirmation.step) {
            is PairingConfirmation.Step.Confirm -> Button(
                onClick = { onSubmit(step.credential) },
                enabled = !pairing,
                modifier = Modifier.fillMaxWidth(),
            ) {
                if (pairing) {
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                } else {
                    Text(lang.pick(en = "Pair with this computer", zh = "与这台电脑配对"))
                }
            }

            PairingConfirmation.Step.EnterCode -> {
                OutlinedTextField(
                    value = code,
                    onValueChange = onCodeChange,
                    placeholder = { Text(lang.pick(en = "6-digit or ABCD-EFGH-JKLM code", zh = "6 位数字或 ABCD-EFGH-JKLM 格式的配对码")) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii),
                    textStyle = MaterialTheme.typography.headlineSmall.copy(
                        fontFamily = FontFamily.Monospace,
                        textAlign = TextAlign.Center,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(
                    onClick = { onSubmit(code) },
                    enabled = PairingInvite.isPairingCode(code) && !pairing,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    if (pairing) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                        )
                    } else {
                        Text(lang.pick(en = "Connect", zh = "连接"))
                    }
                }
            }

            // The app was restarted between the scan and the confirmation. The
            // token may already have reached the computer, and §6 is absolute
            // about never sending one twice, so there is nothing to retry here —
            // only the computer's name and address, and the way back.
            PairingConfirmation.Step.Rescan -> Unit
        }

        OutlinedButton(onClick = onCancel, enabled = !pairing, modifier = Modifier.fillMaxWidth()) {
            Text(lang.pick(en = "Choose a different computer", zh = "选择其他电脑"))
        }
    }
}

@Composable
private fun SectionCard(title: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(
            text = title.uppercase(),
            style = MaterialTheme.typography.labelMedium,
            color = secondaryTint,
        )
        HorizontalDivider()
        Spacer(Modifier.height(2.dp))
        content()
    }
}
