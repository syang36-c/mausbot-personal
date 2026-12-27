package com.openmausbot.companion.core

/** A message sent to a working terminal: [text] as it went, [typed] without its files' paths, [after] the newest step at that time. */
data class SentMessage(val text: String, val typed: String, val after: Int, val hurried: Boolean = false)

private val COMMAND_NAME_RE = Regex("""^[/$]\S+""")
private val BLANKS_RE = Regex("""\s+""")

private fun ExternalAgentStep.reads(message: SentMessage): Boolean {
    val recorded = content?.takeIf(String::isNotBlank) ?: summary
    if (role != "user" || index <= message.after || StepSpeaker.of(this, recorded) != StepSpeaker.Person) return false
    return message.typed.replace(COMMAND_NAME_RE, "").replace(BLANKS_RE, "") in recorded.replace(BLANKS_RE, "")
}

/** The messages the conversation has not recorded yet. A terminal reads them in order, so one it has recorded ends the wait of those before it. */
fun unreadMessages(sent: List<SentMessage>, steps: List<ExternalAgentStep>): List<SentMessage> =
    sent.drop(sent.indexOfLast { message -> steps.any { it.reads(message) } } + 1)
