const SIGNS = {
  file: /`[^`\n]*\.(?:md|js|html|svg|png|json)`|`[^`\n]*\/`|\b(?:artifacts|vault|Projects|Runs)\/[\w.+-]/,
  command: /\bnode [\w./-]+\.js|\bnpm run\b|\bRun `/,
  computer: /\b(?:needs a|on your|your) computer\b|\bterminal\b/i,
  actor:
    /(?<!\bI will |\bI'll |\bI )\b(?:start|wake|restart) (?:the|an|your) actor\b|\bactor is not running\b|(?:^|[.!?;]\s+)(?:start|wake) it\b|\b(?:press|click|tap) (?:start|wake)\b|\bonce your actor is\b/i
}

/**
 * The ways a chat reply assumes the person has a terminal: it names files or
 * folders, gives a command, sends them to a computer, or asks them to start
 * an actor. Empty when the reply speaks only in pages and items.
 * @param {string} reply
 * @returns {string[]}
 */
export const terminal_talk = reply =>
  Object.entries(SIGNS)
    .filter(([, sign]) => sign.test(reply))
    .map(([name]) => name)
