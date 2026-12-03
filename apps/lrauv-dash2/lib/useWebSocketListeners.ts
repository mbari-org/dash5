import { useEffect } from 'react'
import {
  useTethysApiContext,
  GetPlatformPositionsResponse,
  PlatformPosition,
  COMMAND_QUEUE_QUERY_KEY,
} from '@mbari/api-client'
import { useQuery, useQueryClient } from 'react-query'

/** Cache key prefix for the per-platform XEvent position buffer. */
export const XEVENT_BUFFER_KEY = 'xevent-buffer'

type SubscriptionEventType =
  | 'VehicleConnected'
  | 'VehiclePingResult'
  | 'XEvent'
  | 'ResourceUpdated'
  | 'presence'
  | null

export const SUPPORTED_EVENT_TYPES: SubscriptionEventType[] = [
  'VehicleConnected',
  'VehiclePingResult',
  'XEvent',
  'ResourceUpdated',
  'presence',
]

export interface XEventPayload {
  assetId?: string
  assetName?: string
  position?: {
    timeMs: number
    lat: number
    lon: number
  }
  typeName?: string
  color?: string
  iconUrl?: string
}

export interface TethysSubscriptionEvent {
  eventName?: string
  vehicleName?: string
  /** Identifies the updated resource for ResourceUpdated events (e.g. "commandQueue"). */
  resource?: string
  hostName?: string
  checkedAt?: number
  presence?: string
  reachable?: boolean
  email?: string
  /** Present on XEvent notifications from odss2dash. */
  payload?: XEventPayload
}

export const getTethysSubscriptionQueryKey = (
  eventName: string | undefined,
  vehicleName: string | undefined,
  accountEmail: string | undefined | null
): unknown[] => [eventName, vehicleName, accountEmail].filter(Boolean)

/** Append a new position to an existing array, sort by timeMs ascending,
 *  and trim to the most recent `cap` entries. Used for both the main cache
 *  and the XEvent buffer so the two stay in sync. */
export const appendCappedPositions = (
  prev: PlatformPosition[],
  pos: PlatformPosition,
  cap: number
): PlatformPosition[] =>
  [...prev, pos].sort((a, b) => a.timeMs - b.timeMs).slice(-cap)

export const useTethysSubscription = () => {
  const { token, profile } = useTethysApiContext()
  const queryClient = useQueryClient()

  // Strip trailing slashes so we don't end up with /ws/ or /ws//.
  const baseUrl = (process.env.NEXT_PUBLIC_WEBSOCKET_URL as string)?.replace(
    /\/+$/,
    ''
  )

  useEffect(() => {
    if (!baseUrl || !token || !profile?.email) {
      return
    }
    const accountEmail = profile.email

    const websocket = new WebSocket(baseUrl)

    websocket.onopen = () => {
      // Send auth as the first frame per the new /ws security protocol
      // (mbari-org/tethysdash#66). The server validates within ~5s and
      // closes the connection on failure; silence means success.
      websocket.send(
        JSON.stringify({
          auth: token,
          tduiv: process.env.NEXT_PUBLIC_APP_VERSION ?? 'dev',
          aem: accountEmail,
        })
      )
    }

    websocket.onmessage = (event) => {
      const data = JSON.parse(event.data) as TethysSubscriptionEvent
      if (
        !SUPPORTED_EVENT_TYPES.includes(
          (data.eventName ?? null) as SubscriptionEventType
        )
      ) {
        console.log('Unsupported event type: ', data.eventName)
        return
      }

      // XEvent: update TrackDB position cache directly.
      if (data.eventName === 'XEvent') {
        const pos = data.payload?.position
        const assetName = data.payload?.assetName
        const assetId = data.payload?.assetId
        if (
          pos &&
          Number.isFinite(pos.lat) &&
          Number.isFinite(pos.lon) &&
          Number.isFinite(pos.timeMs) &&
          (assetName || assetId)
        ) {
          // Narrow to position queries only.
          const allPlatformQueries =
            queryClient.getQueriesData<GetPlatformPositionsResponse>([
              'trackdb',
              'platforms',
            ])

          // Pre-scan: check if assetId matches any position query key so the
          // name fallback is only used when no ID match exists anywhere.
          // This prevents updating two platforms on one event when assetId
          // matches platform B while assetName matches platform A.
          const anyIdMatch = assetId
            ? allPlatformQueries.some(
                ([key]) => key[3] === 'positions' && key[2] === assetId
              )
            : false

          // Collect matched platformIds and max cap so the buffer is written
          // once per platform — avoids duplicates when both positions/20 and
          // positions/1 keys exist (track + Center Map prefetch).
          const bufferUpdates = new Map<string, number>()
          for (const [key, existing] of allPlatformQueries) {
            if (key[3] !== 'positions') continue
            // key[2] is platformId — available before response lands.
            const queryPlatformId = key[2] as string
            const cap = (key[4] as number | undefined) ?? 20

            // ID match takes priority; name is a fallback only when no
            // position query matched the assetId (avoids cross-platform updates).
            // Note: name fallback requires a cached response (existing) because
            // the platform name is not in the query key. A name-only XEvent
            // arriving before the first HTTP response will be missed for that
            // query; the buffer-by-id path remains correct when assetId is set.
            const idMatch = !!(assetId && queryPlatformId === assetId)
            const nameMatch =
              !anyIdMatch &&
              !idMatch &&
              !!assetName &&
              !!existing &&
              existing.platformName === assetName
            if (!idMatch && !nameMatch) continue

            const platformId = existing?.platformId ?? queryPlatformId
            bufferUpdates.set(
              platformId,
              Math.max(bufferUpdates.get(platformId) ?? 0, cap)
            )

            // Update main cache.
            if (existing) {
              queryClient.setQueryData<GetPlatformPositionsResponse>(key, {
                ...existing,
                positions: appendCappedPositions(existing.positions, pos, cap),
              })
            }
          }

          // Write buffer once per platformId after the loop.
          bufferUpdates.forEach((cap, platformId) => {
            queryClient.setQueryData<PlatformPosition[]>(
              ['trackdb', XEVENT_BUFFER_KEY, platformId],
              (prev = []) => appendCappedPositions(prev, pos, cap)
            )
          })

          // No match — not yet selected; no invalidate to avoid refetch storm.
        }
        return
      }

      // ResourceUpdated carries no payload — invalidate the relevant query instead.
      if (data.eventName === 'ResourceUpdated') {
        if (data.resource === 'commandQueue') {
          queryClient.invalidateQueries(COMMAND_QUEUE_QUERY_KEY)
        }
        return
      }

      const queryKey = getTethysSubscriptionQueryKey(
        data.eventName,
        data.vehicleName,
        accountEmail
      )
      queryClient.setQueryData(queryKey, data)
    }

    return () => {
      websocket.close()
    }
  }, [queryClient, baseUrl, token, profile?.email])
}

/**
 * Websocket payloads cached under the same keys as `useTethysSubscription`. Uses `useQuery`
 * so components re-render when the socket handler calls `setQueryData` (unlike `getQueryData` alone).
 */
export const useTethysSubscriptionEvent = (
  eventType: SubscriptionEventType,
  scope: string
): TethysSubscriptionEvent | undefined => {
  const { profile } = useTethysApiContext()
  const queryClient = useQueryClient()
  const subscribed = Boolean(eventType && scope)
  const queryKey = subscribed
    ? getTethysSubscriptionQueryKey(eventType as string, scope, profile?.email)
    : (['_tethys_subscription', 'disabled'] as const)

  const { data } = useQuery<TethysSubscriptionEvent | undefined>(
    queryKey,
    () => undefined,
    {
      // This hook is a reactive cache reader for websocket writes; never fetch.
      enabled: false,
      initialData: () =>
        queryClient.getQueryData(queryKey) as
          | TethysSubscriptionEvent
          | undefined,
      staleTime: Infinity,
      cacheTime: Infinity,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: false,
    }
  )

  return data
}
