/** What the person answered to Claude Code 2.1's question tool, as its own screen repeats it: a line for each question. */
export function claudeAnswers(result: unknown): string | undefined {
  const answers = (result as { answers?: unknown } | null | undefined)?.answers;
  if (!answers || typeof answers !== "object") return undefined;
  return Object.entries(answers).filter(([, answer]) => typeof answer === "string").map(([question, answer]) => `${question} → ${answer}`).join("\n") || undefined;
}

/** The same for Antigravity 1.6, which numbers the answers and leaves the questions out. */
export function agyAnswers(result: string, question: string | undefined): string | undefined {
  const answers = [...result.matchAll(/^A\d+: (.+)$/gm)].map((match) => match[1]!.trim());
  return (question && answers.length === 1 ? `${question} → ${answers[0]}` : answers.join("\n")) || undefined;
}
