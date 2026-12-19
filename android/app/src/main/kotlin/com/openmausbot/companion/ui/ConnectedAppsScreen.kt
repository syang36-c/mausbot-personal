package com.openmausbot.companion.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.ConnectedAppsRules
import com.openmausbot.companion.core.ConnectorAccount
import com.openmausbot.companion.core.ConnectorCard
import com.openmausbot.companion.core.ConnectorCatalog
import com.openmausbot.companion.core.ConnectorStatus
import com.openmausbot.companion.core.ConnectorStatuses
import kotlinx.coroutines.launch

/**
 * The paired-phone inventory for apps connected on the computer.
 *
 * Authorization deliberately leaves the app for the system browser. The
 * desktop owns provider credentials and revocation, and the paired phone only
 * starts an authorization flow and reports the inventory it was given.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ConnectedAppsScreen(
    onBack: () -> Unit,
    /**
     * Where a using bot's name leads. The phone has no per-bot MCP/settings
     * destination; [Destination.Overview] is the one bot-scoped screen that
     * exists, so a caller with a navigator passes that and the rest pass null.
     */
    onOpenBot: ((String) -> Unit)? = null,
    /** False in the right pane of a wide layout, where the roster is the way back. */
    showBackButton: Boolean = true,
) {
    val environment = LocalCompanion.current
    val session = environment.session
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val lang = LocalAppStrings.current.lang

    var catalog by remember { mutableStateOf<ConnectorCatalog?>(null) }
    var inventory by remember { mutableStateOf(ConnectedAppsInventory()) }
    // Everything typed, and the dialog holding it, outlive a rotation: this
    // Activity is recreated on one, and the catalog behind them is re-fetched.
    var query by rememberSaveable { mutableStateOf("") }
    var filterMode by rememberSaveable { mutableStateOf(ConnectedAppsFilter.ALL) }
    var loading by remember { mutableStateOf(true) }
    var refreshing by remember { mutableStateOf(false) }
    var aliasTarget by rememberSaveable(stateSaver = AliasTargetSaver) {
        mutableStateOf<AliasTarget?>(null)
    }
    var alias by rememberSaveable { mutableStateOf("") }

    suspend fun refresh(showProgress: Boolean = false) {
        if (showProgress) refreshing = true
        try {
            session.loadAllConnectorStatuses()?.let { response ->
                inventory = ConnectedAppsPolicy.accept(inventory, response)
            }
        } finally {
            if (showProgress) refreshing = false
        }
    }

    fun authorize(slug: String, accountAlias: String?) {
        scope.launch {
            val url = session.authorizeConnector(slug, accountAlias) ?: return@launch
            try {
                // The core client accepts only a well-formed HTTPS URL. ACTION_VIEW
                // keeps provider cookies, redirects and account choice in the
                // browser instead of placing them in our process.
                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url.toASCIIString())))
            } catch (_: ActivityNotFoundException) {
                session.actionError = lang.pick(en = "This phone has no browser available to open the authorization page.", zh = "这部手机上没有可用来打开授权页面的浏览器。")
            } catch (_: SecurityException) {
                session.actionError = lang.pick(en = "The authorization page could not be opened. Check your browser restrictions and try again.", zh = "无法打开授权页面。请检查浏览器的限制后重试。")
            }
        }
    }

    LaunchedEffect(Unit) {
        loading = true
        try {
            catalog = session.loadConnectorCatalog()
            refresh()
        } finally {
            loading = false
        }
    }

    // Authorization finishes in the browser, so the answer arrives while this
    // screen is away — iOS re-reads on `scenePhase == .active`
    // (`ios/App/ConnectedAppsView.swift:90-92`), without the full-screen
    // spinner its `load` uses. The first resume is this screen's own entry,
    // which the effect above already loaded, so it is skipped rather than
    // asking twice.
    var entered by remember { mutableStateOf(false) }
    LifecycleResumeEffect(Unit) {
        if (entered) scope.launch { refresh() } else entered = true
        onPauseOrDispose {}
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 10.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (showBackButton) HeaderBackButton(onBack)
            Text(LocalAppStrings.current.connectedApps, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
            TextButton(
                onClick = { scope.launch { refresh(showProgress = true) } },
                enabled = !refreshing,
            ) { Text(if (refreshing) "Refreshing…" else "Refresh") }
        }
        HorizontalDivider()

        val filteredCards = remember(catalog, query, filterMode, inventory.statuses) {
            val searched = ConnectedAppsPolicy.filterCards(catalog?.cards.orEmpty(), query)
            when (filterMode) {
                ConnectedAppsFilter.ALL -> searched
                ConnectedAppsFilter.CONNECTED -> searched.filter { card ->
                    inventory.statuses?.get(card.slug)?.connected == true
                }
                ConnectedAppsFilter.MCP -> searched.filter { card ->
                    card.slug.contains("mcp", ignoreCase = true) ||
                        card.label.contains("mcp", ignoreCase = true) ||
                        card.blurb.contains("mcp", ignoreCase = true)
                }
            }
        }
        val sessionState by session.state.collectAsState()
        val bots = sessionState.bots
        val showSetupNotice = remember(catalog, inventory.credentialStoreUnreadable) {
            ConnectedAppsPolicy.showSetupNotice(catalog, inventory.credentialStoreUnreadable)
        }

        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            label = { Text(lang.pick(en = "Search apps", zh = "搜索应用")) },
            singleLine = true,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp, vertical = 10.dp),
        )
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp)
                .padding(bottom = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            ConnectedAppsFilter.entries.forEach { mode ->
                val label = when (mode) {
                    ConnectedAppsFilter.ALL -> lang.pick(en = "All", zh = "全部")
                    ConnectedAppsFilter.CONNECTED -> lang.pick(en = "Connected", zh = "已连接")
                    ConnectedAppsFilter.MCP -> lang.pick(en = "MCP servers", zh = "MCP 服务器")
                }
                FilterChip(
                    selected = filterMode == mode,
                    onClick = { filterMode = mode },
                    label = { Text(label) },
                )
            }
        }

        // The same gesture the roster uses for the same question (RosterScreen.kt:167),
        // and iOS's `.refreshable` (ConnectedAppsView.swift:89).
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = { scope.launch { refresh(showProgress = true) } },
            modifier = Modifier.fillMaxSize(),
        ) {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(horizontal = 20.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (inventory.credentialStoreUnreadable) {
                    item(key = "credential-warning") {
                        CredentialStoreWarning(hasLastKnownInventory = inventory.statuses != null)
                    }
                }

                if (showSetupNotice) {
                    item(key = "setup-notice") {
                        Card(modifier = Modifier.fillMaxWidth()) {
                            Column(
                                modifier = Modifier.padding(16.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Text(LocalAppStrings.current.lang.pick(en = "Connected apps need setup", zh = "连接的应用需要先设置"), fontWeight = FontWeight.SemiBold)
                                Text(
                                    lang.pick(
                                        en = "Configure Composio on your computer first. Provider credentials are never returned to this phone.",
                                        zh = "请先在电脑上配置 Composio。服务商凭据绝不会传回手机。",
                                    ),
                                    color = secondaryTint,
                                    style = MaterialTheme.typography.bodyMedium,
                                )
                            }
                        }
                    }
                }

                items(
                    items = filteredCards,
                    key = { it.slug },
                    contentType = { "connector-card" },
                ) { card ->
                    val usedBy = remember(bots, card.slug) {
                        bots.filter { bot ->
                            bot.alwaysAllow?.any { allowed ->
                                allowed.equals(card.slug, ignoreCase = true) ||
                                    allowed.contains(card.slug, ignoreCase = true)
                            } == true
                        }
                    }
                    ConnectorCardView(
                        card = card,
                        status = inventory.statuses?.get(card.slug),
                        usedByBots = usedBy,
                        onOpenBot = onOpenBot,
                        hasAuthoritativeInventory = inventory.statuses != null,
                        configured = catalog?.configured == true,
                        onConnect = { authorize(card.slug, ConnectedAppsRules.firstAccountAlias) },
                        onAddAccount = {
                            alias = ""
                            aliasTarget = AliasTarget(slug = card.slug, label = card.label)
                        },
                    )
                }

                if (!loading && !catalog?.cards.isNullOrEmpty() && filteredCards.isEmpty()) {
                    item(key = "filtered-empty-apps") {
                        Text(
                            LocalAppStrings.current.lang.pick(en = "No matching apps.", zh = "没有匹配的应用。"),
                            color = secondaryTint,
                        )
                    }
                }

                if (!loading && catalog?.cards.isNullOrEmpty()) {
                    item(key = "empty-apps") {
                        Text(LocalAppStrings.current.lang.pick(en = "No connected apps are available from this computer.", zh = "这台电脑没有可用的连接应用。"), color = secondaryTint)
                    }
                }

                if (loading) {
                    item(key = "loading-apps") {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
                            CircularProgressIndicator(modifier = Modifier.size(28.dp), strokeWidth = 3.dp)
                        }
                    }
                }
            }
        }
    }

    aliasTarget?.let { target ->
        val normalized = ConnectedAppsRules.additionalAccountAlias(alias)
        AlertDialog(
            onDismissRequest = { aliasTarget = null },
            title = { Text(LocalAppStrings.current.lang.pick(en = "Account alias", zh = "账号别名")) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = alias,
                        onValueChange = { alias = it },
                        label = { Text(LocalAppStrings.current.lang.pick(en = "Work, Personal, Client…", zh = "工作、个人、客户…")) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Text(
                        lang.pick(
                            en = "An alias makes the account explicit when an agent uses more than one ${target.label} account.",
                            zh = "当机器人使用多个${target.label}账号时，别名可以明确区分账号。",
                        ),
                        color = secondaryTint,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            },
            confirmButton = {
                TextButton(
                    enabled = normalized != null,
                    onClick = {
                        aliasTarget = null
                        authorize(target.slug, normalized)
                    },
                ) { Text(LocalAppStrings.current.lang.pick(en = "Continue", zh = "继续")) }
            },
            dismissButton = { TextButton(onClick = { aliasTarget = null }) { Text(LocalAppStrings.current.cancel) } },
        )
    }
}

/**
 * What the alias dialog is about: the connector it will authorize and the name
 * it says out loud. Kept apart from [ConnectorCard] because it has to survive a
 * rotation on its own — the catalog it came from is being fetched again at that
 * moment, and a dialog holding typed text cannot wait for the network.
 */
private data class AliasTarget(val slug: String, val label: String)

private val AliasTargetSaver = listSaver<AliasTarget?, String>(
    save = { target -> target?.let { listOf(it.slug, it.label) }.orEmpty() },
    restore = { saved -> saved.takeIf { it.size == 2 }?.let { AliasTarget(it[0], it[1]) } },
)

@Composable
private fun CredentialStoreWarning(hasLastKnownInventory: Boolean) {
    val lang = LocalAppStrings.current.lang
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(LocalAppStrings.current.lang.pick(en = "Accounts could not be re-checked", zh = "无法重新检查账号"), fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.tertiary)
            Text(
                if (hasLastKnownInventory) {
                    lang.pick(
                        en = "Showing what was connected last time. Your computer could not open its credential store just now, so these accounts could not be re-checked. Nothing has been disconnected — restarting OpenMausBot on your computer usually clears this.",
                        zh = "显示的是上次连接的账号。你的电脑刚才无法打开凭据存储，所以无法重新检查这些账号。没有任何账号被断开——在电脑上重启 OpenMausBot 通常就能解决。",
                    )
                } else {
                    lang.pick(
                        en = "Your computer could not open its credential store, so it cannot say which accounts are connected. Nothing has been disconnected — restarting OpenMausBot on your computer usually clears this.",
                        zh = "你的电脑无法打开凭据存储，所以无法确定哪些账号已连接。没有任何账号被断开——在电脑上重启 OpenMausBot 通常就能解决。",
                    )
                },
                color = secondaryTint,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
}

@Composable
private fun ConnectorCardView(
    card: ConnectorCard,
    status: ConnectorStatus?,
    usedByBots: List<Bot>,
    onOpenBot: ((String) -> Unit)?,
    hasAuthoritativeInventory: Boolean,
    configured: Boolean,
    onConnect: () -> Unit,
    onAddAccount: () -> Unit,
) {
    val accounts = status?.accounts.orEmpty()
    val connected = status?.connected == true
    val pending = status?.pending == true
    val lang = LocalAppStrings.current.lang

    Card(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(card.label, fontWeight = FontWeight.SemiBold)
                    Text(card.blurb, color = secondaryTint, style = MaterialTheme.typography.bodyMedium)
                }
                if (pending) Text(lang.pick(en = "Connecting…", zh = "正在连接…"), color = secondaryTint, style = MaterialTheme.typography.bodyMedium)
            }
            if (usedByBots.isEmpty()) {
                Text(
                    text = lang.pick(en = "No bots using this yet", zh = "还没有机器人在使用"),
                    color = secondaryTint,
                    style = MaterialTheme.typography.bodySmall,
                )
            } else {
                // The name is the shortest path to "which bot is this, and
                // where do I change it" — one tap opens the bot's screen.
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = lang.pick(
                            en = "Used by ${usedByBots.size} bot" + if (usedByBots.size == 1) "" else "s",
                            zh = "${usedByBots.size} 个机器人在使用",
                        ),
                        color = secondaryTint,
                        style = MaterialTheme.typography.bodySmall,
                    )
                    usedByBots.forEach { bot ->
                        val target = onOpenBot
                        Text(
                            text = bot.name,
                            color = MaterialTheme.colorScheme.primary,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = if (target != null) {
                                Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 40.dp)
                                    .clickable { target(bot.id) }
                                    .padding(vertical = 10.dp)
                            } else {
                                Modifier
                            },
                        )
                    }
                }
            }

            when {
                !hasAuthoritativeInventory -> Text(LocalAppStrings.current.lang.pick(en = "Connection unknown", zh = "连接状态未知"), color = secondaryTint)
                accounts.isEmpty() && !connected && !pending -> Button(onClick = onConnect, enabled = configured) {
                    Text(LocalAppStrings.current.lang.pick(en = "Connect ${card.label}", zh = "连接 ${card.label}"))
                }
                accounts.isEmpty() -> {
                    Text(
                        if (pending) {
                            lang.pick(en = "Connecting…", zh = "正在连接…")
                        } else {
                            lang.pick(en = "Connected", zh = "已连接")
                        },
                    )
                    Text(
                        lang.pick(
                            en = "Account details are unavailable from this provider. Refresh after authorization finishes.",
                            zh = "无法从该提供方获取账号详情，请在授权完成后刷新。",
                        ),
                        color = secondaryTint,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                else -> {
                    accounts.forEach { account -> ConnectorAccountRow(account) }
                    // Kept and disabled at the limit, so the limit is legible
                    // (`ios/App/ConnectedAppsView.swift:159-163`); hiding the
                    // button leaves the ceiling to be guessed at.
                    TextButton(
                        onClick = onAddAccount,
                        enabled = ConnectedAppsRules.canAddAnotherAccount(accounts),
                    ) { Text(LocalAppStrings.current.lang.pick(en = "Add another account", zh = "添加另一个账号")) }
                }
            }
        }
    }
}

@Composable
private fun ConnectorAccountRow(account: ConnectorAccount) {
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(modifier = Modifier.weight(1f)) {
            Text(account.displayName)
            Text(ConnectedAppsPolicy.statusLabel(account.status), color = secondaryTint, style = MaterialTheme.typography.bodySmall)
            SelectionContainer { Text(account.id, color = secondaryTint, style = MaterialTheme.typography.labelSmall) }
        }
        val lang = LocalAppStrings.current.lang
        Text(
            if (account.isActive) {
                lang.pick(en = "Active", zh = "已启用")
            } else {
                lang.pick(en = "Pending", zh = "待处理")
            },
            color = secondaryTint,
            style = MaterialTheme.typography.bodySmall,
        )
    }
}

/** Pure state transition so an unavailable store can never erase a known inventory. */
data class ConnectedAppsInventory(
    val statuses: Map<String, ConnectorStatus>? = null,
    val credentialStoreUnreadable: Boolean = false,
)

object ConnectedAppsPolicy {
    fun accept(previous: ConnectedAppsInventory, response: ConnectorStatuses): ConnectedAppsInventory =
        if (response.isAuthoritative) {
            ConnectedAppsInventory(statuses = response.services)
        } else {
            previous.copy(credentialStoreUnreadable = true)
        }

    /**
     * The provider's own wire word, made readable —
     * `status.replacingOccurrences(of: "_", with: " ").capitalized` in
     * `ios/App/ConnectedAppsView.swift:144`. Case is fixed, not the phone's
     * locale: these are ASCII protocol words, not prose.
     */
    fun statusLabel(status: String): String =
        status.replace('_', ' ').split(' ').joinToString(" ") { word ->
            word.lowercase().replaceFirstChar(Char::uppercaseChar)
        }

    fun showSetupNotice(catalog: ConnectorCatalog?, credentialStoreUnreadable: Boolean): Boolean =
        catalog?.configured == false && !credentialStoreUnreadable

    fun filterCards(cards: List<ConnectorCard>, query: String): List<ConnectorCard> {
        val needle = query.trim()
        if (needle.isEmpty()) return cards
        return cards.filter { card ->
            card.label.contains(needle, ignoreCase = true) || card.slug.contains(needle, ignoreCase = true)
        }
    }
}

private enum class ConnectedAppsFilter {
    ALL,
    CONNECTED,
    MCP,
}
