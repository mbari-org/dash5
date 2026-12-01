import React, { useState, useRef, useMemo, useEffect } from 'react'
import {
  AccessoryButton,
  AccordionCells,
  ScheduleCell,
  ScheduleCellProps,
  ScheduleCellBackgrounds,
  Input,
  Dropdown,
  ScheduleCellStatus,
  LogsToolbar,
  LoadMoreButton,
} from '@mbari/react-ui'
import { DateTime } from 'luxon'
import { formatElapsedTime } from '@mbari/utils'
import { faPlus, faWrench } from '@fortawesome/free-solid-svg-icons'
import clsx from 'clsx'
import { Select } from '@mbari/react-ui/dist/Fields/Select'
import {
  EventType,
  GetEventsResponse,
  useDeploymentCommandStatus,
  useEvents,
  useInfiniteEvents,
  useMissionStartedEvent,
  getVia,
  useCommsEvents,
  useDeleteCommandQueue,
  useCreateNote,
  timeoutExpiredRegEx,
  freezeSbdInTransitForTerminalStatus,
  SbdChunkProgress,
  useTethysApiContext,
  getScript,
  useMissionList,
} from '@mbari/api-client'
import { useQueryClient, useQueries } from 'react-query'
import useGlobalModalId from '../lib/useGlobalModalId'
import {
  missionNameFromStartedText,
  missionNameFromEventData,
  missionPathFromEventData,
  rawMissionPathFromEventData,
  normalizeMissionName,
  normalizeMissionPath,
} from '../lib/missionUtils'
import {
  parseCommandExecLoad,
  scoreDirectiveMatch,
} from '../lib/parseCommandExec'
import { toast } from 'react-hot-toast'
import { useConfirm } from './ConfirmContext'

export interface ScheduleSectionProps {
  className?: string
  style?: React.CSSProperties
  /** Required so callers cannot silently omit auth and hide write controls. */
  authenticated: boolean
  vehicleName: string
  currentDeploymentId?: number
  activeDeployment?: boolean
  isRecovered?: boolean
  /** Deployment start unix-time (ms) — used to scope the comms fetch */
  deploymentStartTime?: number
}

export interface CommandStatusItem {
  event: {
    data?: string
    note?: string
    user?: string
    unixTime?: number
    eventId: number
    eventType: string
    text?: string
  }
  status: string
  endedAt?: number
  /** Unix time (ms) when the vehicle actually started executing — from missionStarted telemetry */
  startedAt?: number
  /** True for synthetic rows representing an automatic Default mission (not operator-commanded) */
  isDefaultMission?: boolean
  /** Vehicle GPS position at the moment this mission started (from missionStarted telemetry) */
  fix?: { latitude: number; longitude: number }
  /** Vehicle-reported mission ID from missionStarted telemetry (e.g. "keepstation",
   *  "follow_that_car"). Preferred display name over the raw command text. */
  missionId?: string
}

const VALID_SCHEDULE_CELL_STATUSES: ScheduleCellStatus[] = [
  'pending',
  'running',
  'cancelled',
  'completed',
  'paused',
  'sent',
  'ack',
  'timeout',
]

const toScheduleCellStatus = (status: string): ScheduleCellStatus => {
  const s = status.trim().toLowerCase()
  if (s === 'tbd') return 'pending'
  return VALID_SCHEDULE_CELL_STATUSES.includes(s as ScheduleCellStatus)
    ? (s as ScheduleCellStatus)
    : 'pending'
}

/** Returns true when the missionStarted text refers to the vehicle's automatic Default mission. */
const isDefaultMissionName = (name?: string) =>
  name?.trim().toLowerCase() === 'default'

const missionKeysMatch = (leftPath: string, rightPath: string) => {
  if (!leftPath || !rightPath) return false
  const leftHasPath = leftPath.includes('/')
  const rightHasPath = rightPath.includes('/')

  if (leftHasPath && rightHasPath) return leftPath === rightPath

  return normalizeMissionName(leftPath) === normalizeMissionName(rightPath)
}

export const parseMissionCommand = (name: string) => {
  const keywords = new Set(['run', 'sched', 'asap'])
  // Strip sched <timestamp_or_asap> prefix so scheduled missions parse cleanly
  // (e.g. "sched 20250616T0415 load ...;run" → "load ...;run").
  // Also extract the payload from surrounding quotes when present — the
  // chunked cell-comms form wraps each chunk in quotes:
  //   sched 20250616T0415 "load ...;set ...;run" 41tnk 1 6
  // The quoted content is extracted so the chunk ID suffix is discarded.
  let cleaned = name
    .replace(/^sched\s+(?:\d{8}}?T\d{2,4}|asap)?\s*/i, '')
    .trim()
  const quoted = cleaned.match(/^"([\s\S]*)"/)
  if (quoted) cleaned = quoted[1].trim()

  const info = cleaned
    .split(' ')
    .filter((s) => !keywords.has(s))
    .join(' ')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s && !keywords.has(s))
  return {
    name: info[0],
    parameters: info[1],
  }
}

/**
 * Detects if a command is actually a mission command by checking if it contains
 * "load" followed by a mission file path and "run"
 */
export const isMissionCommand = (
  commandData?: string,
  commandText?: string
): boolean => {
  const text = commandText || commandData || ''
  // Accept load paths with or without file extension.
  const hasLoad = /\bload\s+[A-Za-z0-9_/.-]+(?:\.(?:xml|tl))?\b/i.test(text)
  const hasRun = /\brun\b/i.test(text)
  return hasLoad && hasRun
}

// Detects parameter update commands: "set <missionName>.<paramName> <value>"
// These are ephemeral, mission-scoped tweaks to a currently-running mission.
export const isParamCommand = (
  commandData?: string,
  commandText?: string
): boolean => {
  const text = commandData ?? commandText ?? ''
  return /^\s*set\s+\w+\.\w+/i.test(text)
}

// Detects vehicle configuration commands: "configSet <pathOrSubsystem...> <value> [persist]"
// Unlike mission param updates (set <x>.<y>), these modify the vehicle's persistent
// config store and are independent of any running mission — a vehicle-level change.
// Treat any configSet invocation with arguments as a config update, except "configSet list"
// (which is a read-only query, not a write).
export const isConfigSetCommand = (
  commandData?: string,
  commandText?: string
): boolean => {
  const text = commandData ?? commandText ?? ''
  if (/^\s*configSet\s+list\s*$/i.test(text)) return false
  return /^\s*configSet\s+\S+/i.test(text)
}

// Parses the scheduled UTC start time from "sched YYYYMMDDTHHMM" (or hour-only
// YYYYMMDDTHH, or legacy YYYYMMDD}THHMM) command strings.
const parseScheduledUnixTime = (
  data?: string,
  text?: string
): number | undefined => {
  const raw = data ?? text ?? ''
  const m = raw.match(/sched\s+(\d{4})(\d{2})(\d{2})}?T(\d{2})(\d{2})?/)
  if (!m) return undefined
  const dt = DateTime.fromObject(
    {
      year: parseInt(m[1]),
      month: parseInt(m[2]),
      day: parseInt(m[3]),
      hour: parseInt(m[4]),
      minute: m[5] ? parseInt(m[5]) : 0,
    },
    { zone: 'utc' }
  )
  return dt.isValid ? dt.toMillis() : undefined
}

// True when refTime predates the satellite delivery window for a given mission start.
const SATELLITE_DELAY_WINDOW_MS = 30 * 60 * 1000
const isOutsideSatelliteWindow = (
  refTime: number,
  missionStartedAt: number
): boolean => refTime < missionStartedAt - SATELLITE_DELAY_WINDOW_MS

/** True when item is eligible to match the current run — ACK-confirmed or within
 *  the satellite delay window. Returns false when currentStartedAt is unknown
 *  to avoid binding prior-run commands. */
const isInSatelliteWindowForCurrentRun = (
  item: CommandStatusItem,
  currentStartedAt: number | null | undefined,
  ackedTimeMap: Map<number, number>
): boolean => {
  const ackTime = ackedTimeMap.get(item.event.eventId)
  if (
    ackTime != null &&
    currentStartedAt != null &&
    ackTime >= currentStartedAt
  )
    return true
  if (currentStartedAt == null) return false
  const refTime =
    parseScheduledUnixTime(item.event.data, item.event.text) ??
    item.event.unixTime ??
    0
  return !isOutsideSatelliteWindow(refTime, currentStartedAt)
}

export const ScheduleSection: React.FC<ScheduleSectionProps> = ({
  authenticated,
  currentDeploymentId,
  activeDeployment,
  vehicleName,
  deploymentStartTime,
  isRecovered,
}) => {
  const confirm = useConfirm()
  const { setGlobalModalId } = useGlobalModalId()
  const { axiosInstance, token } = useTethysApiContext()
  // gitRef scopes script lookups to the deployment's branch.
  const { data: missionListData, isError: missionListError } = useMissionList({
    reload: 'y',
  })
  const gitRef = missionListData?.gitRef ?? 'master'
  const [scheduleFilter, setScheduleFilter] = useState<string>('')
  const [scheduleSearch, setScheduleSearch] = useState<string>('')
  const [deploymentLogsOnly, setDeploymentLogsOnly] = useState(false)
  const toggleDeploymentLogsOnly = () => {
    setDeploymentLogsOnly((prev) => !prev)
  }

  const deploymentResponse = useDeploymentCommandStatus(
    {
      deploymentId: currentDeploymentId ?? 0,
    },
    {
      enabled: !!currentDeploymentId,
    }
  )

  const allLogsParams = useMemo(
    () => ({
      vehicles: [vehicleName],
      eventTypes: ['command', 'run'] as EventType[],
      from: 0,
      limit: 500,
      ascending: 'n' as const,
    }),
    [vehicleName]
  )

  const allLogsResponse = useInfiniteEvents(allLogsParams)

  // Fetch comms events (SBD send/receipt/receive + notes) scoped to deployment
  // start so we can derive ack/timeout status for dispatched commands.
  const commsEventsFrom = deploymentStartTime ?? 0
  const commsEventsResponse = useCommsEvents({
    vehicles: [vehicleName],
    from: commsEventsFrom,
  })
  const { dispatchedEventIds } = commsEventsResponse

  // Poll comms events every 30 s (matches mission-started poll rate) so that
  // Sent → Ack → Timeout transitions appear on schedule rows without a page refresh.
  const { refetch: refetchComms } = commsEventsResponse
  useEffect(() => {
    const id = setInterval(() => {
      refetchComms()
    }, 30_000)
    return () => clearInterval(id)
  }, [refetchComms])

  // eventId → comms status lookup ('queued'|'sent'|'ack'|'timeout')
  const commsLookup = useMemo(() => {
    const map = new Map<number, string>()
    commsEventsResponse.data.forEach((e) => {
      if (e.eventId != null) map.set(e.eventId, e.status)
    })
    return map
  }, [commsEventsResponse.data])

  // eventId → ACK receipt time (ms). If the ACK arrived after a completed
  // interval ended, the vehicle received the command too late to execute
  // during that run — it belongs to the next run instead.
  const ackedTimeMap = useMemo(() => {
    const map = new Map<number, number>()
    commsEventsResponse.data.forEach((e) => {
      if (e.eventId != null && e.status === 'ack' && e.commsIsoTime != null) {
        const t = new Date(e.commsIsoTime).getTime()
        if (!isNaN(t)) map.set(e.eventId, t)
      }
    })
    return map
  }, [commsEventsResponse.data])

  // eventId → multi-SBD chunk progress for Schedule row boxes (#797)
  const commsSbdChunksLookup = useMemo(() => {
    const map = new Map<number, SbdChunkProgress>()
    commsEventsResponse.data.forEach((e) => {
      if (e.eventId != null && e.sbdChunks) {
        map.set(e.eventId, e.sbdChunks)
      }
    })
    return map
  }, [commsEventsResponse.data])

  // eventId → { mtmsn, momsn } for sat commands with Iridium sequence number
  // data. Includes pre-ACK sat sends (MTMSN only) as well as fully ACKed
  // commands (both MTMSN and MOMSN). 0 is a sentinel for "not present" in
  // TethysDash so both values are normalized to undefined when falsy.
  const commsMsgIdLookup = useMemo(() => {
    const map = new Map<number, { mtmsn?: number; momsn?: number }>()
    commsEventsResponse.data.forEach((e) => {
      if (e.eventId != null && (e.mtmsn || e.momsn)) {
        map.set(e.eventId, {
          mtmsn: e.mtmsn || undefined,
          momsn: e.momsn || undefined,
        })
      }
    })
    return map
  }, [commsEventsResponse.data])

  const { isLoading, isFetching, refetch } = deploymentLogsOnly
    ? deploymentResponse
    : allLogsResponse

  // Fetch recent mission-started events to derive real running/ended status.
  // The API returns newest-first: index 0 = currently running mission.
  // Poll every 30s so running→ended transitions appear without a page refresh.
  const missionStartedResponse = useMissionStartedEvent(
    { vehicle: vehicleName, limit: 50 },
    { enabled: !!vehicleName, staleTime: 15 * 1000, refetchInterval: 30 * 1000 }
  )

  // Fetch note events that record operator cancellations so we can stamp
  // schedule items as 'cancelled' instead of incorrectly showing 'completed'.
  // The TethysDash backend writes a note with text matching:
  //   "Cancelled request {eventId} for '{vehicle}': ..."
  const cancellationNotesResponse = useEvents(
    {
      vehicles: [vehicleName],
      eventTypes: ['note'] as EventType[],
      from: 0,
      limit: 500,
    },
    { enabled: !!vehicleName, staleTime: 10 * 1000, refetchInterval: 10 * 1000 }
  )

  // Build a Set of eventIds that were explicitly cancelled by an operator.
  const cancelledEventIds = useMemo(() => {
    const ids = new Set<number>()
    cancellationNotesResponse.data?.forEach((note) => {
      const match = note.note?.match(/Cancelled request (\d+)/)
      if (match) ids.add(parseInt(match[1], 10))
    })
    return ids
  }, [cancellationNotesResponse.data])

  // Fetch timeout notes across all history so that older timed-out commands
  // are detected even when commsEventsResponse hasn't paginated that far back.
  // from: 1 (non-zero) enables recursive backfill, which re-executes on every
  // refetch — keep the interval long (60 s) to avoid repeated multi-page fetches.
  // New timeouts in the current session are already captured by commsEventsResponse.
  const timeoutNotesResponse = useEvents(
    {
      vehicles: [vehicleName],
      eventTypes: ['note'] as EventType[],
      from: 1, // non-zero so useEvents recursive backfill fetches all history
      limit: 500,
    },
    { enabled: !!vehicleName, staleTime: 60 * 1000, refetchInterval: 60 * 1000 }
  )

  // Build a Set of eventIds that have a recorded timeout note.
  const timedOutEventIds = useMemo(() => {
    const ids = new Set<number>()
    timeoutNotesResponse.data?.forEach((note) => {
      const match = note.note?.match(timeoutExpiredRegEx)
      if (match) ids.add(parseInt(match[1], 10))
    })
    return ids
  }, [timeoutNotesResponse.data])

  // Timeline: events[0] = running (endedAt: undefined), rest = completed.
  const missionTimeline = useMemo(() => {
    const events = missionStartedResponse.data ?? []
    return events.map((evt, idx) => ({
      name: missionNameFromStartedText(evt.text ?? ''),
      startedAt: evt.unixTime,
      endedAt: idx > 0 ? events[idx - 1].unixTime : undefined,
      status: idx === 0 ? ('running' as const) : ('completed' as const),
    }))
  }, [missionStartedResponse.data])

  // Fetch CommandExec logImportant events just before the current mission started.
  // Used to match "after mission" directives that have no predefined scheduled time.
  const currentMissionStartedAt = missionTimeline[0]?.startedAt

  // Poll every 5 s until a complete CommandExec burst (load + run lines present)
  // is available. SupportedQueryOptions.refetchInterval is number | false, so
  // we track this in state.
  const [commandExecPolling, setCommandExecPolling] = useState(true)
  useEffect(() => {
    setCommandExecPolling(true)
  }, [currentMissionStartedAt])

  const commandExecResponse = useEvents(
    {
      vehicles: [vehicleName],
      eventTypes: ['logImportant'] as EventType[],
      from: (currentMissionStartedAt ?? 0) - 120 * 1000,
      to: (currentMissionStartedAt ?? 0) + 5 * 1000,
      limit: 50,
      ascending: 'n' as const,
    },
    {
      enabled: !!currentMissionStartedAt,
      staleTime: 60 * 1000,
      refetchInterval: commandExecPolling ? 5000 : false,
    }
  )

  // Returns CommandExec event texts that belong to the pre-start burst.
  // Uses startedAt + 5 s to tolerate slight clock skew between got command run
  // and the missionStarted event. Both polling and matching use this helper so
  // their filters stay in sync.
  const commandExecTextsBeforeStart = (
    startedAt: number | null | undefined
  ): string[] =>
    (commandExecResponse.data ?? [])
      .filter(
        (e) =>
          e.component === 'CommandExec' &&
          (e.unixTime ?? 0) <= (startedAt ?? 0) + 5000
      )
      .map((e) => e.text ?? '')

  // Stop polling once a complete CommandExec burst for the current mission is available.
  // Check the burst path against the running mission so an older burst in the
  // 120 s window does not stop polling before the real burst arrives.
  useEffect(() => {
    if (!commandExecPolling) return
    const burst = parseCommandExecLoad(
      commandExecTextsBeforeStart(currentMissionStartedAt)
    )
    if (
      burst !== null &&
      missionKeysMatch(
        normalizeMissionPath(burst.missionPath),
        missionTimeline[0]?.name ?? ''
      )
    )
      setCommandExecPolling(false)
  }, [
    commandExecResponse.data,
    commandExecPolling,
    currentMissionStartedAt,
    missionTimeline,
  ])

  const missions: CommandStatusItem[] = useMemo(() => {
    let items: CommandStatusItem[]

    if (deploymentLogsOnly) {
      const cs = deploymentResponse.data?.commandStatuses ?? []
      items = cs as unknown as CommandStatusItem[]
    } else {
      const pages = allLogsResponse.data?.pages ?? []
      const flat = pages.flat()
      items = flat.map((evt: GetEventsResponse) => ({
        event: {
          data: evt?.data,
          note: evt?.note,
          user: evt?.user,
          unixTime: evt?.unixTime,
          eventId: evt?.eventId,
          eventType: evt?.eventType,
          text: evt?.text,
        },
        status: 'TBD',
      }))
    }

    // Enrich each item from missionStarted events: interval match first,
    // nearest-by-time fallback. Uses scheduled time for pre-queued missions.
    const MATCH_WINDOW_MS = 10 * 60 * 1000

    const enriched = items.map((item) => {
      if (item.status !== 'TBD') return item
      const missionPath =
        missionPathFromEventData(item.event.data) ||
        missionPathFromEventData(item.event.text)
      if (!missionPath || item.event.unixTime == null) return item

      // Use scheduled time as reference if available, else fall back to send time
      const scheduledTime = parseScheduledUnixTime(
        item.event.data,
        item.event.text
      )
      const referenceTime = scheduledTime ?? item.event.unixTime

      const candidates = missionTimeline.filter((t) =>
        missionKeysMatch(normalizeMissionPath(t.name), missionPath)
      )
      if (!candidates.length) return item

      const inInterval = candidates.find(
        (candidate) =>
          referenceTime >= candidate.startedAt &&
          (candidate.endedAt == null || referenceTime < candidate.endedAt)
      )
      if (inInterval) {
        // Completed interval: check for a satellite-delayed transition.
        // ACK after interval end → redirect to newer run; still in-flight → pending.
        if (inInterval.status === 'completed') {
          const ackTime = ackedTimeMap.get(item.event.eventId)
          const confirmedSatelliteDelayed =
            ackTime != null &&
            inInterval.endedAt != null &&
            ackTime >= inInterval.endedAt
          if (confirmedSatelliteDelayed) {
            const newerRun = candidates
              .filter((c) => c.startedAt >= (inInterval.endedAt as number))
              .sort((a, b) => a.startedAt - b.startedAt)[0]
            if (newerRun) {
              return {
                ...item,
                status: newerRun.status,
                endedAt: newerRun.endedAt,
                startedAt: newerRun.startedAt,
                missionId: newerRun.name,
              }
            }
            // ACK confirmed but missionStarted not in window yet — hold as pending.
            return { ...item, status: 'pending' as const }
          }
          // No ACK — hold as pending only if still in-flight ('sent').
          const commsStatus = commsLookup.get(item.event.eventId)
          if (commsStatus === 'sent') {
            return { ...item, status: 'pending' as const }
          }
        }
        return {
          ...item,
          status: inInterval.status,
          endedAt: inInterval.endedAt,
          startedAt: inInterval.startedAt,
          missionId: inInterval.name,
        }
      }

      // Fallback: pick nearest timeline entry by start time.
      const best = candidates.reduce((prev, curr) =>
        Math.abs(curr.startedAt - referenceTime) <
        Math.abs(prev.startedAt - referenceTime)
          ? curr
          : prev
      )

      // Only enrich if within the match window to avoid false positives.
      if (Math.abs(best.startedAt - referenceTime) > MATCH_WINDOW_MS)
        return item

      return {
        ...item,
        status: best.status,
        endedAt: best.endedAt,
        startedAt: best.startedAt,
        missionId: best.name,
      }
    })

    // Ensure the currently running mission is represented as running.
    // If it already exists but isn't marked running, promote that row to running.
    // Otherwise inject a synthetic running row at the top.
    const currentMissionEntry = missionTimeline[0]
    if (currentMissionEntry) {
      const currentMissionPath = normalizeMissionPath(currentMissionEntry.name)
      if (!currentMissionPath)
        return enriched.map((item) =>
          cancelledEventIds.has(item.event.eventId)
            ? { ...item, status: 'cancelled' as const }
            : item
        )

      // Demote any other rows for the same mission still marked running.
      const demoteOtherRunningRows = (skipIdx: number) => {
        for (let i = 0; i < enriched.length; i++) {
          if (i === skipIdx) continue
          const item = enriched[i]
          if (item.status !== 'running') continue
          const fromDataPath = missionPathFromEventData(item.event.data)
          const fromTextPath = missionPathFromEventData(item.event.text)
          if (
            missionKeysMatch(fromDataPath, currentMissionPath) ||
            missionKeysMatch(fromTextPath, currentMissionPath)
          ) {
            enriched[i] = {
              ...item,
              status: 'completed',
              endedAt: currentMissionEntry.startedAt,
            }
          }
        }
      }

      const matchingMissionIndex = enriched.reduce((bestIdx, item, idx) => {
        const fromDataPath = missionPathFromEventData(item.event.data)
        const fromTextPath = missionPathFromEventData(item.event.text)
        if (
          !missionKeysMatch(fromDataPath, currentMissionPath) &&
          !missionKeysMatch(fromTextPath, currentMissionPath)
        )
          return bestIdx
        if (item.event.unixTime == null) return bestIdx
        // Skip interval-confirmed completed rows — they belong to a prior run.
        if (item.status === 'completed') return bestIdx
        // Skip future-scheduled commands — queued for a later run, not this one.
        const itemScheduledTime = parseScheduledUnixTime(
          item.event.data,
          item.event.text
        )
        if (
          itemScheduledTime != null &&
          currentMissionEntry.startedAt != null &&
          itemScheduledTime > currentMissionEntry.startedAt
        )
          return bestIdx
        // Skip prior-run commands outside the satellite delay window.
        // Uses the shared helper so ACK confirmation overrides the window check,
        // matching the same eligibility logic used in inFlightPendingIdx / sourceEventIdx.
        const startedAtMatchesCurrent =
          item.startedAt != null &&
          item.startedAt === currentMissionEntry.startedAt
        if (!startedAtMatchesCurrent) {
          if (
            !isInSatelliteWindowForCurrentRun(
              item,
              currentMissionEntry.startedAt,
              ackedTimeMap
            )
          )
            return bestIdx
          // Pending: not yet confirmed for this run via enrichment redirect.
          if (item.status === 'pending') return bestIdx
        }
        if (bestIdx === -1) return idx
        // Interval-confirmed running rows beat unconfirmed TBD candidates.
        const itemMatchedCurrentRun =
          item.status === 'running' && startedAtMatchesCurrent
        const bestMatchedCurrentRun =
          enriched[bestIdx].status === 'running' &&
          enriched[bestIdx].startedAt === currentMissionEntry.startedAt
        if (itemMatchedCurrentRun && !bestMatchedCurrentRun) return idx
        if (!itemMatchedCurrentRun && bestMatchedCurrentRun) return bestIdx
        // Prefer the most recently sent command for back-to-back reruns.
        const bestSentTime = enriched[bestIdx].event.unixTime ?? 0
        return (item.event.unixTime ?? 0) > bestSentTime ? idx : bestIdx
      }, -1)

      // Check for a pending in-flight sat send for this mission within the window.
      // Computed before the matchingMissionIndex check so it can override a stale
      // TBD match (bug: TBD from an older send wins over a more recent pending send).
      // Uses reduce (not findIndex) to pick the most recently sent pending row when
      // multiple back-to-back sat resends are in the event list.
      const inFlightPendingIdx = enriched.reduce((bestIdx, item, idx) => {
        if (item.status !== 'pending') return bestIdx
        const fromDataPath = missionPathFromEventData(item.event.data)
        const fromTextPath = missionPathFromEventData(item.event.text)
        if (
          !missionKeysMatch(fromDataPath, currentMissionPath) &&
          !missionKeysMatch(fromTextPath, currentMissionPath)
        )
          return bestIdx
        if (
          !isInSatelliteWindowForCurrentRun(
            item,
            currentMissionEntry.startedAt,
            ackedTimeMap
          )
        )
          return bestIdx
        if (bestIdx === -1) return idx
        return (item.event.unixTime ?? 0) >
          (enriched[bestIdx].event.unixTime ?? 0)
          ? idx
          : bestIdx
      }, -1)

      if (matchingMissionIndex >= 0) {
        const matchedItem = enriched[matchingMissionIndex]
        // If the best confirmed match is TBD and a more recently sent pending
        // in-flight sat send exists, promote the pending row instead to avoid
        // showing both a TBD-promoted running row and the pending row together.
        const preferPending =
          inFlightPendingIdx >= 0 &&
          matchedItem.status === 'TBD' &&
          (enriched[inFlightPendingIdx].event.unixTime ?? 0) >
            (matchedItem.event.unixTime ?? 0)
        const promoteIdx = preferPending
          ? inFlightPendingIdx
          : matchingMissionIndex
        const promoteItem = enriched[promoteIdx]
        if (promoteItem.status !== 'running') {
          enriched[promoteIdx] = {
            ...promoteItem,
            status: 'running',
            endedAt: undefined,
            startedAt: currentMissionEntry.startedAt,
            missionId: currentMissionEntry.name,
          }
        } else if (!promoteItem.startedAt) {
          enriched[promoteIdx] = {
            ...promoteItem,
            startedAt: currentMissionEntry.startedAt,
            missionId: currentMissionEntry.name,
          }
        }
        demoteOtherRunningRows(promoteIdx)
      } else {
        if (inFlightPendingIdx >= 0) {
          enriched[inFlightPendingIdx] = {
            ...enriched[inFlightPendingIdx],
            status: 'running',
            endedAt: undefined,
            startedAt: currentMissionEntry.startedAt,
            missionId: currentMissionEntry.name,
          }
          demoteOtherRunningRows(inFlightPendingIdx)
        }
        // Default rows are injected separately via the missionTimeline pass below.
        if (
          inFlightPendingIdx < 0 &&
          !isDefaultMissionName(currentMissionEntry.name)
        ) {
          const currentRawEvent = missionStartedResponse.data?.[0]
          if (currentRawEvent) {
            // Filename ≠ missionId (e.g. tail_acoustic_contact.tl → follow_that_car):
            // find the original command via "set <missionId>." parameter syntax.
            const setDot = `set ${currentMissionEntry.name}.`
            const setColon = `set ${currentMissionEntry.name}:`
            const sourceEventIdx = enriched.reduce((bestIdx, item, idx) => {
              const d = (item.event.data ?? item.event.text ?? '').toLowerCase()
              // Must be a load+run command, not a standalone param update.
              if (
                !isMissionCommand(item.event.data, item.event.text) ||
                (!d.includes(setDot.toLowerCase()) &&
                  !d.includes(setColon.toLowerCase()))
              )
                return bestIdx
              // Only TBD or pending — completed rows belong to a prior interval.
              if (item.status !== 'TBD' && item.status !== 'pending')
                return bestIdx
              // Accept if ACK confirms this command triggered the current run,
              // or if it is within the satellite delay window.
              if (
                !isInSatelliteWindowForCurrentRun(
                  item,
                  currentMissionEntry.startedAt,
                  ackedTimeMap
                )
              )
                return bestIdx
              // Pick the most recently sent candidate.
              if (bestIdx === -1) return idx
              return (item.event.unixTime ?? 0) >
                (enriched[bestIdx].event.unixTime ?? 0)
                ? idx
                : bestIdx
            }, -1)
            if (sourceEventIdx >= 0) {
              // Promote in-place so no duplicate history entry appears.
              enriched[sourceEventIdx] = {
                ...enriched[sourceEventIdx],
                status: 'running',
                endedAt: undefined,
                startedAt: currentMissionEntry.startedAt,
                missionId: currentMissionEntry.name,
              }
              // Demote any other rows for the same mission still running.
              demoteOtherRunningRows(sourceEventIdx)
            } else {
              // Last resort: match via CommandExec logImportant burst.
              // Covers "after mission" directives with no predefined scheduled time.
              const commandExecTexts = commandExecTextsBeforeStart(
                currentMissionEntry.startedAt
              )
              const commandExec = parseCommandExecLoad(commandExecTexts)
              // Guard: burst must refer to the same mission that actually started.
              // If the wrong load line was chosen the missionPath would diverge.
              const commandExecMatchIdx =
                commandExec != null &&
                missionKeysMatch(
                  normalizeMissionPath(commandExec.missionPath),
                  currentMissionPath
                )
                  ? enriched.reduce<{ idx: number; score: number }>(
                      (best, item, idx) => {
                        // Allow TBD, pending, and completed candidates.
                        // Completed directives from the previous interval are
                        // exactly the "after mission" case this fallback recovers.
                        if (
                          item.status !== 'TBD' &&
                          item.status !== 'pending' &&
                          item.status !== 'completed'
                        )
                          return best
                        if (!isMissionCommand(item.event.data, item.event.text))
                          return best
                        // Skip directives with an explicit scheduled time —
                        // matchingMissionIndex handles those.
                        if (
                          parseScheduledUnixTime(
                            item.event.data,
                            item.event.text
                          ) != null
                        )
                          return best
                        // Bound to the interval preceding this mission: after the
                        // previous mission started (or deployment start) and before
                        // the current mission started. Prevents completed directives
                        // from earlier runs of the same mission being re-promoted.
                        const prevIntervalStart =
                          missionTimeline[1]?.startedAt ??
                          deploymentStartTime ??
                          0
                        if ((item.event.unixTime ?? 0) < prevIntervalStart)
                          return best
                        if (
                          currentMissionEntry.startedAt != null &&
                          (item.event.unixTime ?? 0) >=
                            currentMissionEntry.startedAt
                        )
                          return best
                        const fromDataPath = missionPathFromEventData(
                          item.event.data
                        )
                        const fromTextPath = missionPathFromEventData(
                          item.event.text
                        )
                        const normalizedExecPath = normalizeMissionPath(
                          commandExec.missionPath
                        )
                        if (
                          !missionKeysMatch(fromDataPath, normalizedExecPath) &&
                          !missionKeysMatch(fromTextPath, normalizedExecPath)
                        )
                          return best
                        const score = scoreDirectiveMatch(
                          item.event.data ?? item.event.text ?? '',
                          commandExec
                        )
                        if (score === 0) return best
                        // Higher score wins; ties broken by most recently sent.
                        if (best.idx === -1 || score > best.score)
                          return { idx, score }
                        if (score < best.score) return best
                        return (item.event.unixTime ?? 0) >
                          (enriched[best.idx].event.unixTime ?? 0)
                          ? { idx, score }
                          : best
                      },
                      { idx: -1, score: 0 }
                    ).idx
                  : -1

              if (commandExecMatchIdx >= 0) {
                enriched[commandExecMatchIdx] = {
                  ...enriched[commandExecMatchIdx],
                  status: 'running',
                  endedAt: undefined,
                  startedAt: currentMissionEntry.startedAt,
                  missionId: currentMissionEntry.name,
                }
                demoteOtherRunningRows(commandExecMatchIdx)
              } else {
                // No matching command event — inject a synthetic running row.
                enriched.unshift({
                  event: {
                    data: `load ${currentMissionEntry.name};run`,
                    unixTime: currentRawEvent.unixTime,
                    eventId: currentRawEvent.eventId,
                    eventType: 'run',
                    text: currentRawEvent.text,
                  },
                  status: 'running',
                  endedAt: undefined,
                  missionId: currentMissionEntry.name,
                })
              }
            }
          }
        }
      }
    }

    // Promote stale TBD rows that predate the current mission start to completed.
    const currentRunningStartedAt = missionTimeline[0]?.startedAt
    if (currentRunningStartedAt) {
      for (let i = 0; i < enriched.length; i++) {
        const item = enriched[i]
        if (item.status !== 'TBD') continue
        const scheduledTime = parseScheduledUnixTime(
          item.event.data,
          item.event.text
        )
        const referenceTime = scheduledTime ?? item.event.unixTime ?? 0
        if (referenceTime < currentRunningStartedAt) {
          enriched[i] = { ...item, status: 'completed' }
        }
      }
    }

    // Recovered: remaining pending/TBD commands will never execute.
    if (isRecovered) {
      return enriched
        .map((item) =>
          item.status === 'pending' || item.status === 'TBD'
            ? { ...item, status: 'completed' }
            : item
        )
        .map((item) =>
          cancelledEventIds.has(item.event.eventId)
            ? { ...item, status: 'cancelled' as const }
            : item
        )
    }

    // Inject Default mission rows from missionTimeline.
    // Brief transitions (< 60s) are suppressed — they are inter-mission noise.
    // Extended runs (≥ 60s) and any still-running Default are shown as rows so
    // operators can see when and why the vehicle fell back to automatic mode.
    const DEFAULT_MIN_DURATION_MS = 60 * 1000
    const defaultEntries = missionTimeline.filter((entry) => {
      if (!isDefaultMissionName(entry.name)) return false
      if (entry.endedAt == null) return true // still running — always show
      return entry.endedAt - entry.startedAt >= DEFAULT_MIN_DURATION_MS
    })
    for (const defaultEntry of defaultEntries) {
      const rawEvent = missionStartedResponse.data?.find(
        (evt) => Math.abs(evt.unixTime - defaultEntry.startedAt) < 1000
      )
      enriched.push({
        event: {
          data: '__default_mission__',
          unixTime: defaultEntry.startedAt,
          eventId: rawEvent?.eventId ?? -1,
          eventType: 'run',
          text: rawEvent?.text ?? 'Started mission Default',
        },
        status: defaultEntry.status,
        startedAt: defaultEntry.startedAt,
        endedAt: defaultEntry.endedAt,
        isDefaultMission: true,
        fix: rawEvent?.fix,
      })
    }

    if (isRecovered) {
      return enriched
        .map((item) =>
          item.status === 'pending' ? { ...item, status: 'completed' } : item
        )
        .map((item) =>
          cancelledEventIds.has(item.event.eventId)
            ? { ...item, status: 'cancelled' as const }
            : item
        )
    }
    return enriched.map((item) =>
      cancelledEventIds.has(item.event.eventId)
        ? { ...item, status: 'cancelled' as const }
        : item
    )
  }, [
    deploymentLogsOnly,
    deploymentResponse.data,
    allLogsResponse.data,
    missionTimeline,
    missionStartedResponse.data,
    isRecovered,
    cancelledEventIds,
    ackedTimeMap,
    commsLookup,
    commandExecResponse.data,
    deploymentStartTime,
  ])

  const scheduledTypes = ['pending', 'running']
  const staticHeaderCellOffset = activeDeployment ? 1 : 0

  const handleScheduleSearch = (e: React.ChangeEvent<HTMLInputElement>) => {
    setScheduleSearch(e.target.value)
  }

  // Determines whether an item belongs in the "active/scheduled" zone above
  // the separator (true) or in the history section below (false).
  // Non-mission commands are ALWAYS dispatched — they go to history unless they
  // have a specific future schedule date (e.g. `gfscan sched 20260401T1200`).
  const isAboveSeparator = (v: CommandStatusItem): boolean => {
    const raw = toScheduleCellStatus(v.status)
    if (!scheduledTypes.includes(raw)) return false
    if (raw !== 'pending') return true // running stays above

    const rawText = v.event?.data ?? v.event?.text ?? ''

    // A timeout note is ground truth — always demote to history so the
    // operator sees the failed command alongside completed/cancelled items.
    // This applies even when the payload carries an explicit scheduled
    // timestamp: once the schedule time passes and the vehicle fails to
    // receive the command the timeout overrides the "intentionally queued"
    // intent and the row must move to history.
    if (v.event?.eventId != null) {
      if (commsLookup.get(v.event.eventId) === 'timeout') return false
    }

    const schedDateMatch = rawText.match(/sched\s+(\d{8}}?T\d{2,4})/i)
    const scheduleDate = rawText.match(/sched\s+asap/i)
      ? 'asap'
      : schedDateMatch
      ? schedDateMatch[1]
      : undefined
    const hasScheduledTimestamp = !!(scheduleDate && scheduleDate !== 'asap')

    if (isMissionCommand(v.event?.data, v.event?.text)) return true
    // Non-mission commands: only stay above separator if they have a specific
    // scheduled timestamp. Bare-sched quoted commands like `sched "restart logs"`
    // (no timestamp or asap token) are treated as ASAP/dispatched → history.
    return hasScheduledTimestamp
  }

  const scheduledCells = missions?.filter(isAboveSeparator)?.sort((a, b) => {
    // Running row sits at the bottom of the queue, just above the separator.
    const aRunning = toScheduleCellStatus(a.status) === 'running' ? 1 : 0
    const bRunning = toScheduleCellStatus(b.status) === 'running' ? 1 : 0
    if (aRunning !== bRunning) return aRunning - bRunning
    // Pending items newest-queued first: most recently sent command at top.
    return (b.event.unixTime ?? 0) - (a.event.unixTime ?? 0)
  })

  const allHistoricCells = missions?.filter((v) => !isAboveSeparator(v))

  const historicCells = allHistoricCells
    ?.filter(
      (v) =>
        !scheduleFilter ||
        scheduleFilter === 'all' ||
        toScheduleCellStatus(v.status) === scheduleFilter
    )
    .filter(
      (v) =>
        !scheduleSearch ||
        scheduleSearch.length < 1 ||
        `${v.event.data}${v.event.note}${v.event.user}`
          .toLowerCase()
          .includes(scheduleSearch.toLowerCase())
    )
    .sort((a, b) => (b.event.unixTime ?? 0) - (a.event.unixTime ?? 0))

  // Use unfiltered history so the header row (with search input) is always shown.
  const hasPastSchedule = (allHistoricCells?.length ?? 0) > 0
  const staticFilterCellOffset = hasPastSchedule ? 1 : 0

  const results = [scheduledCells, historicCells].flat()

  // Pre-fetch script IDs for rows without a vehicle-reported missionId.
  const pendingScriptPaths = useMemo(() => {
    const paths = new Set<string>()
    for (const m of results ?? []) {
      if (!m.missionId) {
        const p = rawMissionPathFromEventData(m.event.data ?? m.event.text)
        if (p) paths.add(p)
      }
    }
    return Array.from(paths)
  }, [results])

  const scriptIdQueries = useQueries(
    pendingScriptPaths.map((path) => ({
      // Cache key matches useScript so CommandModal and useMissionData share it.
      queryKey: ['commands', 'script', { path, gitRef }],
      queryFn: () =>
        getScript(
          { path, gitRef },
          {
            instance: axiosInstance,
            headers: { Authorization: `Bearer ${token}` },
          }
        ),
      staleTime: Infinity, // mission definitions don't change mid-deployment
      enabled:
        (missionListData !== undefined || missionListError) &&
        !!axiosInstance &&
        !!path &&
        !!token,
    }))
  )

  // Build a path → mission ID lookup for use in cellAtIndex.
  const scriptIdByPath = useMemo(() => {
    const map = new Map<string, string>()
    pendingScriptPaths.forEach((path, i) => {
      const id = scriptIdQueries[i]?.data?.id
      if (id) map.set(path, id)
    })
    return map
  }, [pendingScriptPaths, scriptIdQueries])

  // Show the history separator whenever there are historic items.
  const hasSeparator = (historicCells?.length ?? 0) > 0
  const staticSeparatorCellOffset = hasSeparator ? 1 : 0
  const indexOfSeparator = hasSeparator
    ? staticHeaderCellOffset +
      staticFilterCellOffset +
      (scheduledCells?.length ?? 0)
    : -1
  const baseTotalCellCount =
    results.length +
    staticFilterCellOffset +
    staticHeaderCellOffset +
    staticSeparatorCellOffset
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = allLogsResponse
  const showLoadMore = !deploymentLogsOnly && !!hasNextPage
  const totalCellCount = baseTotalCellCount + (showLoadMore ? 1 : 0)

  const menuRef = useRef<HTMLDivElement | null>(null)
  const [currentMoreMenu, setCurrentMoreMenu] = useState<{
    eventId?: number
    commandType: 'mission' | 'command'
    status: ScheduleCellStatus
    rect: DOMRect
    isDefaultMission?: boolean
  } | null>(null)
  const closeMoreMenu = () => setCurrentMoreMenu(null)
  const openMoreMenu = (
    target: Parameters<ScheduleCellProps['onMoreClick']>[0] & {
      isDefaultMission?: boolean
    },
    rect?: DOMRect
  ) => {
    if (rect) {
      setCurrentMoreMenu({ ...target, rect })
    }
  }

  const scheduleStatus: ScheduleCellProps['scheduleStatus'] | null =
    // Find most recent pause/resume — missions[0] may be a synthetic injection.
    missions?.find(
      (m) => m.event.data === 'sched pause' || m.event.data === 'sched resume'
    )?.event.data === 'sched pause'
      ? 'paused'
      : 'running'

  const toggleSchedule = () => {
    setGlobalModalId({
      id: 'newCommand',
      meta: {
        command: scheduleStatus === 'paused' ? 'sched resume' : 'sched pause',
      },
    })
  }

  const handleLoadMore = () => {
    if (!deploymentLogsOnly) {
      fetchNextPage()
    }
  }

  const cellAtIndex = (index: number) => {
    if (index === 0 && activeDeployment) {
      return (
        <div
          className={clsx(
            'flex px-4 py-2 text-sm',
            scheduleStatus === 'running'
              ? 'bg-violet-100'
              : ScheduleCellBackgrounds.paused
          )}
        >
          <span className="my-auto mr-2 text-xs font-bold">
            Schedule is running
          </span>
          {authenticated && (
            <AccessoryButton
              label={scheduleStatus === 'running' ? 'Stop All' : 'Resume All'}
              className="my-auto"
              onClick={toggleSchedule}
              tight
            />
          )}
        </div>
      )
    }
    if (index === staticHeaderCellOffset && hasPastSchedule) {
      return (
        <div className="grid grid-cols-3 gap-2 px-4 py-2">
          <span className="flex flex-col">
            <span className="text-xs font-bold">Schedule History</span>
            <span className="text-xs text-stone-500">
              End times are approximate
              <br />
              See Logs for exact times
            </span>
          </span>
          <Select
            name="scheduleFilters"
            options={[
              { name: 'All', id: 'all' },
              { name: 'Completed', id: 'completed' },
              { name: 'Cancelled', id: 'cancelled' },
            ]}
            value={scheduleFilter}
            placeholder="Filter"
            onSelect={(id) => setScheduleFilter(id ?? 'all')}
          />
          <Input
            name="search"
            placeholder="Search"
            value={scheduleSearch}
            onChange={handleScheduleSearch}
          />
        </div>
      )
    }
    if (showLoadMore && index === baseTotalCellCount) {
      return (
        <LoadMoreButton
          onClick={handleLoadMore}
          isLoading={isFetchingNextPage}
          label="Load more logs"
        />
      )
    }
    if (index === indexOfSeparator) {
      return (
        <div className="flex items-center gap-2 px-4 py-1.5">
          <div className="h-px flex-1 bg-stone-200" />
          <span className="text-[10px] font-semibold uppercase tracking-widest text-stone-400">
            Previous Vehicle Directives
          </span>
          <div className="h-px flex-1 bg-stone-200" />
        </div>
      )
    }
    // Header, filter bar, and separator are offsets — subtract all to reach
    // the correct results[] index.
    const indexOffset = -(
      staticHeaderCellOffset +
      staticFilterCellOffset +
      (index > indexOfSeparator && indexOfSeparator >= 0
        ? staticSeparatorCellOffset
        : 0)
    )
    const mission = results[index + indexOffset]

    // Default mission rows have their own rendering path — they are not
    // operator-commanded so none of the normal label/param/comms logic applies.
    if (mission?.isDefaultMission) {
      const defStatus = toScheduleCellStatus(mission.status)
      const startMs = mission.startedAt ?? mission.event.unixTime ?? Date.now()
      const nowMs = Date.now()
      const elapsedMs = (mission.endedAt ?? nowMs) - startMs
      const durationStr = formatElapsedTime(elapsedMs)
      const startDt = DateTime.fromMillis(startMs)
      const isToday = startDt.hasSame(DateTime.now(), 'day')
      const timeStr = isToday
        ? startDt.toFormat('H:mm')
        : startDt.toFormat('MMM d, H:mm')
      const description =
        defStatus === 'running'
          ? `Since ${timeStr} (${durationStr})`
          : `${timeStr} — ${durationStr}`
      return (
        <ScheduleCell
          key={mission.event.eventId}
          className="border-b border-stone-200"
          label="Default Mission"
          secondary="Automatic fallback"
          status={defStatus}
          scheduleStatus={defStatus === 'running' ? 'running' : undefined}
          name=""
          description={description}
          eventId={mission.event.eventId}
          commandType="mission"
          onSelect={() => {
            setGlobalModalId({
              id: 'scheduleEventDetails',
              meta: {
                scheduleEvent: {
                  eventId: mission.event.eventId,
                  commandType: 'mission',
                  status: defStatus,
                  label: 'Default Mission',
                  startedAt: startMs,
                  endedAt: mission.endedAt,
                  vehicleName,
                  isDefaultMission: true,
                  fix: mission.fix,
                },
              },
            })
          }}
          onMoreClick={(target, rect) =>
            openMoreMenu({ ...target, isDefaultMission: true }, rect)
          }
        />
      )
    }

    const commandData = mission?.event.data ?? mission?.event.text ?? ''
    const { name: parsedMissionName, parameters: missionParams } =
      parseMissionCommand(commandData)
    // Display name priority (|| so empty strings fall through to the next level):
    // 1. missionId — vehicle-reported ID from missionStarted telemetry. Most accurate.
    // 2. scriptId — ID from getScript (GET /commands/script), resolved at queue time before
    //    the vehicle reports back. Handles cases where filename ≠ mission ID (e.g. _vt files).
    // 3. missionNameFromEventData — filename without path/extension. Fallback when
    //    the script lookup is still loading or returns no result.
    // 4. parsedMissionName — last resort for edge cases.
    const scriptPath = rawMissionPathFromEventData(
      mission?.event.data ?? mission?.event.text
    )
    const missionName =
      mission?.missionId ||
      (scriptPath ? scriptIdByPath.get(scriptPath) : undefined) ||
      missionNameFromEventData(mission?.event.data) ||
      missionNameFromEventData(mission?.event.text) ||
      parsedMissionName
    const isMission =
      mission?.event?.eventType === 'run' ||
      isMissionCommand(mission?.event?.data, mission?.event?.text)
    // Narrower check: only load+run missions (load <file>;[set ...;]run) can
    // carry parameter overrides. Legacy bare-run events (run Science/mbts_sci2.tl)
    // are still classified as missions but never have parameters.
    const isLoadRunMission = isMissionCommand(
      mission?.event?.data,
      mission?.event?.text
    )
    const isParam =
      !isMission && isParamCommand(mission?.event?.data, mission?.event?.text)
    const isConfigSet =
      !isMission &&
      !isParam &&
      isConfigSetCommand(mission?.event?.data, mission?.event?.text)
    const cellCommandType: 'mission' | 'command' = isMission
      ? 'mission'
      : 'command'
    const rawText = mission?.event.data ?? mission?.event.text ?? ''
    // Also accept the legacy }T format for historical events in the database.
    const schedDateMatch = rawText.match(/sched\s+(\d{8}}?T\d{2,4})/i)
    const scheduleDate = rawText.match(/sched\s+asap/i)
      ? 'asap'
      : schedDateMatch
      ? schedDateMatch[1]
      : undefined
    const cellStatus: ScheduleCellStatus = (() => {
      const raw = toScheduleCellStatus(mission?.status ?? '')
      // Operator cancel outranks timeout. The original send window can still
      // expire (client-side inference or a backend timeout note) after Cancel
      // this Directive — the row must stay cancelled.
      if (
        raw === 'cancelled' ||
        (mission.event.eventId != null &&
          cancelledEventIds.has(mission.event.eventId))
      )
        return 'cancelled'
      if (isParam || isConfigSet) {
        // Dispatched one-shots — use comms lookup to upgrade to ack/timeout.
        const commsStatus = commsLookup.get(mission.event.eventId)
        if (commsStatus === 'ack') return 'ack'
        const isDispatched =
          mission.event.eventId != null &&
          dispatchedEventIds.get(mission.event.eventId)?.dispatched === true
        if (
          commsStatus === 'timeout' ||
          (!isDispatched &&
            mission.event.eventId != null &&
            timedOutEventIds.has(mission.event.eventId))
        )
          return 'timeout'
        return 'sent'
      }
      // A timeout note is ground truth versus pending/completed/etc., but not
      // versus an operator cancel (handled above). timedOutEventIds covers
      // full history; commsLookup covers the current window. Skip the
      // timedOutEventIds override when the backend queue confirms dispatched.
      const commsStatusForTimeout = commsLookup.get(mission.event.eventId)
      const isDispatchedForTimeout =
        mission.event.eventId != null &&
        dispatchedEventIds.get(mission.event.eventId)?.dispatched === true
      if (
        commsStatusForTimeout === 'timeout' ||
        (!isDispatchedForTimeout &&
          mission.event.eventId != null &&
          timedOutEventIds.has(mission.event.eventId))
      )
        return 'timeout'
      // For any pending command with no specific future scheduled start,
      // use the comms lookup to upgrade status based on actual vehicle
      // receipt. The API status is not fully reliable for missions — it can
      // return 'TBD' (pending), 'completed', or other values depending on
      // the code path; comms lookup is the authoritative source for ack/timeout.
      if (raw === 'pending' && !(scheduleDate && scheduleDate !== 'asap')) {
        const commsStatus = commsStatusForTimeout
        if (commsStatus === 'ack') return 'ack'
        if (commsStatus === 'sent') return 'sent'
        // Non-mission commands are always dispatched immediately. If no comms
        // entry exists (outside the fetch window), default to 'sent'. But if
        // comms reports 'queued' (sbdSend not yet dispatched), preserve
        // 'pending' so the row doesn't mislead the operator.
        if (!isMission && commsStatus !== 'queued') return 'sent'
      }
      return raw
    })()

    // For non-mission commands, join all semicolon-separated segments with
    // ' · ' so the full command intent is visible in green on the row.
    // Strip scheduling wrappers before splitting so queued commands like
    //   sched 20260505T1844 "cmd1;cmd2"  →  cmd1 · cmd2
    //   sched asap "restart logs"        →  restart logs
    //   sched "restart logs"             →  restart logs
    // Only strip `sched` when it is acting as a scheduling wrapper (followed
    // by a timestamp, `asap`, or a quoted payload). Bare `sched <subcommand>`
    // forms (e.g. `sched pause`, `sched resume`) are scheduler-control
    // commands where `sched` is the verb — leave those intact so they display
    // as "sched pause" / "sched resume" rather than just "pause" / "resume".
    const commandPayload = rawText
      .replace(/^sched\s+(?:\d{8}}?T\d{2,4}|asap)\s*/i, '')
      .replace(/^sched\s+(?=")/i, '')
      .replace(/^"([\s\S]*)"$/, '$1')
      .trim()
    const commandLabel = isMission
      ? missionName ?? 'Unknown'
      : commandPayload
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean)
          .join(' · ') ||
        commandPayload.trim() ||
        'Unknown'

    return mission ? (
      <ScheduleCell
        label={commandLabel}
        secondary={
          isLoadRunMission ? missionParams ?? 'No parameters' : undefined
        }
        status={cellStatus}
        statusTooltip={
          cellStatus === 'ack' ? `Received by ${vehicleName}` : undefined
        }
        sbdChunks={freezeSbdInTransitForTerminalStatus(
          cellStatus,
          mission.event.eventId != null
            ? commsSbdChunksLookup.get(mission.event.eventId)
            : undefined
        )}
        name={mission.event.user ?? 'Unknown'}
        scheduleStatus={
          (['pending', 'running'].includes(cellStatus) && scheduleStatus) ||
          undefined
        }
        className="border-b border-stone-200"
        description={(() => {
          if (mission.event.unixTime == null) return ''
          // For running missions, prefer the vehicle's actual startedAt time over
          // the command-sent time so the user can tell which run is active at a glance.
          const baseMs =
            cellStatus === 'running' && mission.startedAt != null
              ? mission.startedAt
              : mission.event.unixTime
          const dt = DateTime.fromMillis(baseMs)
          const isQueued =
            (cellStatus === 'pending' || cellStatus === 'sent') &&
            !!scheduleDate &&
            scheduleDate !== 'asap'

          // For queued items, parse the scheduled start time so we display
          // WHEN it will run, not when the command was sent.
          const scheduledDt = (() => {
            if (!isQueued || !scheduleDate) return null
            // Strip legacy } (from older makeCommand builds) before parsing.
            const clean = scheduleDate.replace('}', '')
            const m =
              clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})$/) ||
              clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})$/)
            if (!m) return null
            return DateTime.fromObject(
              {
                year: +m[1],
                month: +m[2],
                day: +m[3],
                hour: +m[4],
                minute: m[5] ? +m[5] : 0,
              },
              { zone: 'utc' }
            )
          })()

          if (isQueued && scheduledDt?.isValid) {
            const now = DateTime.now()
            const isToday = scheduledDt.hasSame(now, 'day')
            const timeStr = isToday
              ? scheduledDt.toFormat('H:mm')
              : scheduledDt.toFormat('MMM d, H:mm')
            return `Sent and Queued for ${timeStr} UTC`
          }

          const now = DateTime.now()
          const elapsedMs = now.toMillis() - dt.toMillis()
          const relativePart =
            elapsedMs >= 0 ? ` (${formatElapsedTime(elapsedMs)} ago)` : ''
          const isToday = dt.hasSame(now, 'day')
          const timeStr = isToday
            ? dt.toFormat('H:mm')
            : dt.toFormat('MMM d, H:mm')
          const verb =
            cellStatus === 'cancelled'
              ? 'Cancelled'
              : cellStatus === 'timeout'
              ? 'Timed out'
              : isParam || isConfigSet
              ? 'Sent'
              : cellStatus === 'pending'
              ? scheduleDate && scheduleDate !== 'asap'
                ? 'Queued'
                : isMission
                ? 'Scheduled'
                : 'Sent'
              : cellStatus === 'running'
              ? 'Started'
              : cellStatus === 'ack'
              ? // Comms ACK means the vehicle received the command via comms
                // (cell or sat) — not that the mission started executing.
                'Received'
              : cellStatus === 'sent'
              ? 'Sent'
              : isMission
              ? 'Started'
              : 'Ran'
          return `${verb} ${timeStr}${relativePart}`
        })()}
        description2={
          isParam || isConfigSet
            ? undefined
            : cellStatus === 'timeout'
            ? 'Ended: N/A'
            : cellStatus === 'pending' &&
              scheduleDate &&
              scheduleDate !== 'asap'
            ? 'Starts: scheduled time above'
            : cellStatus === 'running' || cellStatus === 'pending'
            ? 'Ended: TBD'
            : mission.endedAt
            ? `Ended: ~${(() => {
                const endDt = DateTime.fromMillis(mission.endedAt)
                const isEndToday = endDt.hasSame(DateTime.now(), 'day')
                return isEndToday
                  ? endDt.toFormat('H:mm')
                  : endDt.toFormat('MMM d, H:mm')
              })()}`
            : 'Ended: N/A (see Logs)'
        }
        badge={
          isParam
            ? {
                text: 'param',
                tooltip: 'Mission parameter update — sent to vehicle',
              }
            : isConfigSet
            ? {
                text: 'config',
                tooltip: 'Vehicle config update — sent to vehicle',
                icon: faWrench,
                variant: 'blue' as const,
              }
            : undefined
        }
        onSelect={() => {
          setGlobalModalId({
            id: 'scheduleEventDetails',
            meta: {
              scheduleEvent: {
                eventId: mission.event.eventId,
                commandType: cellCommandType,
                status: cellStatus,
                label: commandLabel,
                // For load+run missions: structured params summary from parsing.
                // For param/configSet updates: the raw command text IS the
                // parameter, so use it as the summary rather than showing
                // 'No parsed parameters available' as a misleading fallback.
                secondary: isLoadRunMission
                  ? missionParams ?? undefined
                  : isParam || isConfigSet
                  ? rawText || undefined
                  : undefined,
                user: mission.event.user ?? undefined,
                note: mission.event.note ?? undefined,
                eventData: mission.event.data ?? undefined,
                eventText: mission.event.text ?? undefined,
                startedAt:
                  cellStatus === 'running' && mission.startedAt != null
                    ? mission.startedAt
                    : mission.event.unixTime,
                endedAt: mission.endedAt,
                vehicleName,
                scheduleDate,
                via: getVia(mission.event.note) ?? undefined,
                isParamUpdate: isParam,
                isConfigSetUpdate: isConfigSet,
                isLoadRunMission,
                commsStatus: commsLookup.get(mission.event.eventId),
                ...commsMsgIdLookup.get(mission.event.eventId),
                sbdChunks: freezeSbdInTransitForTerminalStatus(
                  cellStatus,
                  mission.event.eventId != null
                    ? commsSbdChunksLookup.get(mission.event.eventId)
                    : undefined
                ),
              },
            },
          })
        }}
        onMoreClick={openMoreMenu}
        eventId={mission.event.eventId}
        commandType={cellCommandType}
      />
    ) : (
      <p className="mx-2 my-2 rounded bg-stone-100 p-2">No Data</p>
    )
  }

  const handleDuplicate = ({
    eventId,
    commandType,
  }: {
    eventId: number
    commandType: string
  }) => {
    const event = results.find((r) => r?.event.eventId === eventId)?.event

    // Check if this is actually a mission command based on content, not just commandType
    const isMission = isMissionCommand(event?.data, event?.text)

    if (commandType === 'mission' || isMission) {
      const missionPath =
        rawMissionPathFromEventData(event?.data) ||
        rawMissionPathFromEventData(event?.text) ||
        ''
      setGlobalModalId({
        id: 'newMission',
        meta: {
          mission: missionPath,
          eventId: eventId,
          eventData: event?.data ?? event?.text ?? null,
          eventUser: event?.user ?? null,
          eventNote: event?.note ?? null,
          eventIsoTime: event?.unixTime
            ? new Date(event.unixTime).toISOString()
            : null,
          eventVehicleName: vehicleName,
        },
      })
    } else {
      const mission = parseMissionCommand(event?.data ?? '')
      setGlobalModalId({
        id: 'newCommand',
        meta: {
          command: event?.text ?? event?.data ?? '',
          mission: mission.name,
          params: mission.parameters,
        },
      })
    }
  }

  const queryClient = useQueryClient()
  const deleteCommandQueueMutation = useDeleteCommandQueue()
  const createNoteMutation = useCreateNote()

  const handleDelete = async ({
    eventId,
    commandType,
  }: {
    eventId: number
    commandType: 'mission' | 'command'
  }) => {
    const isConfirmed = await confirm({
      title: `Are you sure you want to discard this ${commandType} directive (event ID ${eventId})? This will remove it from the shore-side queue.`,
    })
    if (isConfirmed) {
      try {
        await deleteCommandQueueMutation.mutateAsync({
          vehicle: vehicleName,
          refEventId: eventId,
        })
      } catch (e) {
        toast.error(
          `Failed to cancel directive ${eventId}. It may have already been sent to the vehicle.`
        )
        return
      }

      // Refresh schedule immediately after the DELETE succeeds, regardless of note outcome.
      queryClient.invalidateQueries(['event', 'events'])
      queryClient.invalidateQueries(['events'])
      queryClient.invalidateQueries(['event', 'missionStarted'])

      toast.success(`Cancelled directive ${eventId}.`)

      const matchedResult = results.find((r) => r?.event.eventId === eventId)
      const rawCommandText =
        matchedResult?.event?.data ?? matchedResult?.event?.text ?? ''
      const normalizedCommandText = rawCommandText.replace(/\s+/g, ' ').trim()
      const commandText =
        normalizedCommandText.length > 200
          ? `${normalizedCommandText.slice(0, 200)}…`
          : normalizedCommandText
      try {
        await createNoteMutation.mutateAsync({
          vehicle: vehicleName,
          note: `Cancelled request ${eventId} for '${vehicleName}': '${commandText}'`,
        })
        queryClient.invalidateQueries(['event', 'events'])
      } catch (e) {
        toast.error(
          `Directive ${eventId} was cancelled, but the cancellation note could not be recorded.`
        )
      }
    }
  }

  const handleDownload = ({
    eventId,
    commandType,
  }: {
    eventId: number
    commandType: string
  }) => {
    toast.success(`Saved ${commandType}-${eventId}.txt`)
    const event = results.find((r) => r?.event.eventId === eventId)?.event
    const element = document.createElement('a')
    element.setAttribute(
      'href',
      'data:text/plain;charset=utf-8,' + encodeURIComponent(event?.data ?? '')
    )
    element.setAttribute('download', `${commandType}-${eventId}.txt`)
    element.style.display = 'none'
    document.body.appendChild(element)
    element.click()
    element.remove()
  }

  const handleMoveInQueue = ({
    eventId,
    commandType,
  }: {
    eventId: number
    commandType: string
    direction: 'up' | 'down'
  }) => {
    console.log('should move in queue:', eventId, commandType)
  }

  const handleRefresh = () => {
    refetch()
  }

  return (
    <>
      <header className="flex flex-col p-2">
        <div className="flex justify-between">
          <div className="flex">
            {authenticated && (
              <>
                <AccessoryButton
                  label="Mission"
                  icon={faPlus}
                  className="mx-2"
                  onClick={() => {
                    setGlobalModalId({ id: 'newMission' })
                  }}
                  tight
                />
                <AccessoryButton
                  label="Command"
                  icon={faPlus}
                  tight
                  onClick={() => {
                    setGlobalModalId({ id: 'newCommand' })
                  }}
                />
              </>
            )}
          </div>
          <LogsToolbar
            deploymentLogsOnly={deploymentLogsOnly}
            toggleDeploymentLogsOnly={toggleDeploymentLogsOnly}
            disabled={isLoading || isFetching}
            handleRefresh={handleRefresh}
          />
        </div>
      </header>
      <AccordionCells cellAtIndex={cellAtIndex} count={totalCellCount} />
      {currentMoreMenu && (
        <div
          className="fixed mr-2 mb-2 min-w-[140px] whitespace-nowrap"
          ref={menuRef}
          style={{
            top:
              (currentMoreMenu?.rect?.top ?? 0) -
              (menuRef.current?.offsetHeight ?? 0),
            right:
              typeof window !== 'undefined'
                ? window.innerWidth - (currentMoreMenu?.rect?.right ?? 0)
                : 0,
            zIndex: 1001,
          }}
        >
          <Dropdown
            className="min-w-[240px]"
            onDismiss={closeMoreMenu}
            options={[
              ...(authenticated
                ? [
                    {
                      label: `Use for new ${currentMoreMenu.commandType}`,
                      onSelect: () => {
                        handleDuplicate({
                          eventId: currentMoreMenu?.eventId as number,
                          commandType: currentMoreMenu?.commandType,
                        })
                        closeMoreMenu()
                      },
                    },
                    ...(!currentMoreMenu.isDefaultMission &&
                    currentMoreMenu.status === 'pending'
                      ? [
                          {
                            label: 'Cancel this Directive',
                            onSelect: () => {
                              handleDelete({
                                eventId: currentMoreMenu?.eventId as number,
                                commandType: currentMoreMenu?.commandType,
                              })
                              closeMoreMenu()
                            },
                          },
                        ]
                      : []),
                  ]
                : []),
              {
                label: 'Download SBDs',
                onSelect: () => {
                  handleDownload({
                    eventId: currentMoreMenu?.eventId as number,
                    commandType: currentMoreMenu?.commandType,
                  })
                  closeMoreMenu()
                },
              },
              ...(authenticated
                ? [
                    {
                      label: 'Move Up',
                      onSelect: () => {
                        handleMoveInQueue({
                          eventId: currentMoreMenu?.eventId as number,
                          commandType: currentMoreMenu?.commandType,
                          direction: 'up',
                        })
                        closeMoreMenu()
                      },
                    },
                    {
                      label: 'Move Down',
                      onSelect: () => {
                        handleMoveInQueue({
                          eventId: currentMoreMenu?.eventId as number,
                          commandType: currentMoreMenu?.commandType,
                          direction: 'down',
                        })
                        closeMoreMenu()
                      },
                    },
                  ].filter(
                    () =>
                      ['running', 'pending'].includes(currentMoreMenu.status) &&
                      !currentMoreMenu.isDefaultMission
                  )
                : []),
            ]}
          />
        </div>
      )}
    </>
  )
}

ScheduleSection.displayName = 'components.ScheduleSection'
