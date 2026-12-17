const sleeps = /(^|[\s;&|(`{])(sleep\s+\d|watch\s+-n)/
const dns = /(^|[\s;&|(`])(dig|nslookup|host|whois)\s/
const reason = `Blocked by timer guard: a fixed sleep waits whether or not the thing is ready. Wait for its signal instead:
- a server: read its log until the ready line, e.g. tail -f log | grep -m1 listening
- a URL: curl --retry 30 --retry-connrefused --retry-delay 0
- a process: wait <pid>, or a command that returns when it ends
- a page: agent-browser wait --load networkidle
Polling is allowed only for a DNS change, which sends no signal.`

/** True when a bash command waits a fixed time and is not watching a DNS change. @param {string} command */
export const waits_on_timer = command => sleeps.test(command) && !dns.test(command)

/** @param {{ on: (event: string, handler: (event: any) => any) => void }} pi */
export default function (pi) {
  pi.on('tool_call', event => {
    if (event.toolName !== 'bash') return undefined
    const command = event.input?.command ?? ''
    return waits_on_timer(command) ? { block: true, reason } : undefined
  })
}
