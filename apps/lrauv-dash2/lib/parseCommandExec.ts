/**
 * Match "after mission" directives to the current run via CommandExec
 * logImportant events. The vehicle emits a burst just before starting:
 *
 *   got command load ./Missions/Transport/keepstation.tl
 *   got command set keepstation.MissionTimeout 2 hour
 *   got command run
 */

export interface CommandExecLoad {
  missionPath: string
  params: Map<string, string>
}

// Bare 's' is excluded — it appears in compound units like 'm/s'.
const normalizeValue = (value: string): string =>
  value
    .replace(/\bhours?\b/g, 'hour')
    .replace(/\bhrs?\b/g, 'hour')
    .replace(/\bh\b/g, 'hour')
    .replace(/\bminutes?\b/g, 'minute')
    .replace(/\bmins?\b/g, 'minute')
    .replace(/\bmin\b/g, 'minute')
    .replace(/\bseconds?\b/g, 'second')
    .replace(/\bsecs?\b/g, 'second')
    .replace(/\bsec\b/g, 'second')
    .trim()

// Parses "set <mission>.<param> <value>" (with or without "got command " prefix).
// [\w:.-]+ covers dot, colon, and hyphen separators (e.g. "Mission:Section.Param").
const parseSetText = (text: string): [string, string] | null => {
  const m = text?.match(/(?:got command )?set\s+[\w:.-]+\.([\w-]+)\s+(.+)$/)
  if (!m) return null
  return [m[1].toLowerCase(), normalizeValue(m[2])]
}

/** Parse a CommandExec logImportant burst into mission path + param map.
 *
 * Events arrive newest-first (ascending: 'n'). The load line is the FIRST
 * occurrence in that order (most recent chronologically). Set params are
 * collected only from events before the load index — those are the params
 * sent between the load and run commands, not from any earlier aborted load.
 */
export function parseCommandExecLoad(texts: string[]): CommandExecLoad | null {
  const loadIdx = texts.findIndex((t) => t?.startsWith('got command load '))
  if (loadIdx < 0) return null

  // In newest-first order, run comes before load (lower index).
  // No run, or run after load, means the load was aborted — reject.
  const runIdx = texts.findIndex((t) => t?.trim() === 'got command run')
  if (runIdx < 0 || runIdx >= loadIdx) return null

  const pathMatch = texts[loadIdx].match(
    /^got command load (?:\.\/Missions\/)?(.+)$/
  )
  if (!pathMatch) return null

  const missionPath = pathMatch[1]
  const params = new Map<string, string>()
  // Collect only set lines that are newer than the load (indices before loadIdx).
  // Keep the first (newest) value for each param — do not overwrite with older ones.
  for (let i = 0; i < loadIdx; i++) {
    const parsed = parseSetText(texts[i])
    if (parsed && !params.has(parsed[0])) params.set(parsed[0], parsed[1])
  }

  return { missionPath, params }
}

// Strip multi-SBD chunk framing and return the payload ready for param parsing.
// Input:  'sched 20250616T0415 "load ...;set keepstation.Speed 1 m/s;run" 41tnk 1 6'
// Output: 'load ...;set keepstation.Speed 1 m/s;run'
// The '}?' in the timestamp pattern handles a legacy YYYYMMDD}THHMM format.
const extractDirectivePayload = (data: string): string => {
  const cleaned = data
    .replace(/^sched\s+(?:\d{8}}?T\d{2,4}|asap)?\s*/i, '')
    .trim()
  const quoted = cleaned.match(/^"([\s\S]*)"/)
  return quoted ? quoted[1].trim() : cleaned
}

/** Parse set-param pairs from a directive data/text string. */
export function parseDirectiveParams(data: string): Map<string, string> {
  const params = new Map<string, string>()
  const segments = extractDirectivePayload(data).split(/[;\n]/)
  for (const seg of segments) {
    const parsed = parseSetText(seg.trim())
    if (parsed) params.set(parsed[0], parsed[1])
  }
  return params
}

/**
 * Score how closely a directive matches the CommandExec burst.
 *
 * Rule: every param that appears in BOTH the directive and the burst must
 * agree. A single contradiction (shared param with a different value) rejects
 * the directive entirely (returns 0).
 *
 * Params in the burst but NOT in the directive are neutral — they come from
 * standalone `set` updates the operator sent separately and don't disqualify
 * the directive.
 *
 * Returns 1 for bare load;run when the burst or directive has no set params.
 */
export function scoreDirectiveMatch(
  directiveData: string,
  commandExec: CommandExecLoad
): number {
  if (!directiveData) return 0
  const directiveParams = parseDirectiveParams(directiveData)
  // Both bare (no params on either side) — path match is enough.
  if (commandExec.params.size === 0 && directiveParams.size === 0) return 1
  // Bare directive against a parameterized burst: the operator sent load;run
  // with no set lines, so there is nothing to contradict. Count as a full match.
  if (directiveParams.size === 0) return 1
  // Parameterized directive against a bare burst: cannot verify the params were
  // applied — treat as no match.
  if (commandExec.params.size === 0) return 0

  let score = 0
  let contradictions = 0
  directiveParams.forEach((directiveValue, name) => {
    const burstValue = commandExec.params.get(name)
    if (burstValue === undefined) return // in directive, not in burst → neutral
    if (burstValue === directiveValue) score++
    else contradictions++
  })

  // Any contradiction disqualifies; otherwise return matched count.
  return contradictions > 0 ? 0 : score
}
