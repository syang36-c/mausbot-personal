package com.openmausbot.companion.core

/** Whose words a `user` step holds; the same reading as `stepSpeaker` in `shared/external-agents.ts`. */
internal sealed interface StepSpeaker {
    data object Person : StepSpeaker

    /** What makes an open terminal its space's coordinator. */
    data object Brief : StepSpeaker

    /** Another terminal, by `hc send`. */
    data class Terminal(val from: String, val text: String) : StepSpeaker

    /** A notice from `hc` itself. */
    data class Hc(val text: String) : StepSpeaker

    data class Subagent(val text: String) : StepSpeaker

    /** A prompt the program had scheduled. */
    data class Program(val text: String) : StepSpeaker

    companion object {
        private const val COORDINATOR_BRIEF =
            "Read ~/.config/herdr-core/coordinator.md in full and work by it. Reply in one line that you are ready."
        private const val HC_END = "</hc>"
        private val HC_MESSAGE_RE = Regex("""^<hc(?: from="([^"]*)")?[^>]*>([\s\S]*)$""")
        private val PASTE_WRAPPER_RE = Regex("""<pasted_content id="[^"]*">\n?|\n?</pasted_content id="[^"]*">""")
        private val TASK_NOTIFICATION_RE = Regex("""^<task-notification>""", RegexOption.IGNORE_CASE)
        private val XML_TAG_RE = Regex("""<[^>]+>""")
        private val WHITESPACE_RE = Regex("""\s+""")

        /** Without Claude Code's wrapper around a long message typed into its prompt. */
        fun unwrap(recorded: String): String = recorded.replace(PASTE_WRAPPER_RE, "").trim()

        /** Anything not known to come from elsewhere is the person's. */
        fun of(step: ExternalAgentStep, recorded: String): StepSpeaker {
            val text = unwrap(recorded)
            if (TASK_NOTIFICATION_RE.containsMatchIn(text)) {
                return Subagent(text.replace(XML_TAG_RE, " ").replace(WHITESPACE_RE, " ").trim())
            }
            val message = HC_MESSAGE_RE.find(text)
            val from = message?.groupValues?.get(1).orEmpty()
            val body = message?.groupValues?.get(2).orEmpty()
            val said = body.substringBeforeLast(HC_END).trim()
            if (text == COORDINATOR_BRIEF || said == COORDINATOR_BRIEF) return Brief
            if (said.isNotEmpty() && body.substringAfterLast(HC_END, "").isBlank()) {
                return if (from.isEmpty()) Hc(said) else Terminal(from, said)
            }
            return if (step.origin == "program") Program(text) else Person
        }
    }
}
