import '@testing-library/jest-dom'
import React from 'react'
import { render, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from 'react-query'
import {
  TethysApiContext,
  GetPlatformPositionsResponse,
  COMMAND_QUEUE_QUERY_KEY,
} from '@mbari/api-client'
import {
  useTethysSubscription,
  XEVENT_BUFFER_KEY,
  appendCappedPositions,
} from '../lib/useWebSocketListeners'

// Mock WebSocket globally
class MockWebSocket {
  static instances: MockWebSocket[] = []
  url: string
  onopen: (() => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  sentMessages: string[] = []

  constructor(url: string) {
    this.url = url
    MockWebSocket.instances.push(this)
  }
  send(data: string) {
    this.sentMessages.push(data)
  }
  close() {}
}

const originalWebSocket = global.WebSocket
const originalWsUrl = process.env.NEXT_PUBLIC_WEBSOCKET_URL
const originalAppVersion = process.env.NEXT_PUBLIC_APP_VERSION

beforeEach(() => {
  MockWebSocket.instances = []
  // @ts-expect-error mocking global WebSocket
  global.WebSocket = MockWebSocket
  process.env.NEXT_PUBLIC_WEBSOCKET_URL = 'wss://okeanids.mbari.org/ws/'
  process.env.NEXT_PUBLIC_APP_VERSION = '5.1.31'
})

afterEach(() => {
  global.WebSocket = originalWebSocket
  process.env.NEXT_PUBLIC_WEBSOCKET_URL = originalWsUrl
  process.env.NEXT_PUBLIC_APP_VERSION = originalAppVersion
})

const makeWrapper = (token: string | null, email: string | null) => {
  const Wrapper = ({ children }: { children: React.ReactNode }) => {
    const queryClient = new QueryClient()
    return (
      <QueryClientProvider client={queryClient}>
        <TethysApiContext.Provider
          value={
            {
              token,
              profile: email
                ? { email, firstName: 'Test', lastName: 'User' }
                : null,
              axiosInstance: {} as any,
            } as any
          }
        >
          {children}
        </TethysApiContext.Provider>
      </QueryClientProvider>
    )
  }
  Wrapper.displayName = 'TestWrapper'
  return Wrapper
}

const Probe: React.FC = () => {
  useTethysSubscription()
  return null
}

describe('useTethysSubscription', () => {
  test('connects to NEXT_PUBLIC_WEBSOCKET_URL without token in URL', () => {
    const wrapper = makeWrapper('test-token-123', 'user@mbari.org')
    render(<Probe />, { wrapper })

    expect(MockWebSocket.instances).toHaveLength(1)
    expect(MockWebSocket.instances[0].url).toBe('wss://okeanids.mbari.org/ws')
  })

  test('strips trailing slashes from base URL', () => {
    process.env.NEXT_PUBLIC_WEBSOCKET_URL = 'wss://okeanids.mbari.org/ws//'
    const wrapper = makeWrapper('test-token-123', 'user@mbari.org')
    render(<Probe />, { wrapper })

    expect(MockWebSocket.instances[0].url).toBe('wss://okeanids.mbari.org/ws')
  })

  test('sends auth frame with token, tduiv, and aem on open', () => {
    const wrapper = makeWrapper('test-token-123', 'user@mbari.org')
    render(<Probe />, { wrapper })

    const ws = MockWebSocket.instances[0]
    ws.onopen?.()

    expect(ws.sentMessages).toHaveLength(1)
    const frame = JSON.parse(ws.sentMessages[0])
    expect(frame).toEqual({
      auth: 'test-token-123',
      tduiv: '5.1.31',
      aem: 'user@mbari.org',
    })
  })

  test('does not connect when token is missing', () => {
    const wrapper = makeWrapper(null, 'user@mbari.org')
    render(<Probe />, { wrapper })

    expect(MockWebSocket.instances).toHaveLength(0)
  })

  test('does not connect when profile email is missing', () => {
    const wrapper = makeWrapper('test-token-123', null)
    render(<Probe />, { wrapper })

    expect(MockWebSocket.instances).toHaveLength(0)
  })

  test('appends XEvent position to matching TrackDB platform cache entry', () => {
    const queryClient = new QueryClient()

    // Seed a cached platform positions entry for "rcsn_sim"
    const platformKey = [
      'trackdb',
      'platforms',
      'platform-abc',
      'positions',
      20,
      undefined,
      undefined,
    ]
    queryClient.setQueryData(platformKey, {
      platformId: 'platform-abc',
      platformName: 'rcsn_sim',
      positions: [{ timeMs: 1700000000000, lat: 36.6, lon: -122.0 }],
    })

    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <TethysApiContext.Provider
          value={
            {
              token: 'test-token-123',
              profile: {
                email: 'user@mbari.org',
                firstName: 'T',
                lastName: 'U',
              },
              axiosInstance: {} as any,
            } as any
          }
        >
          {children}
        </TethysApiContext.Provider>
      </QueryClientProvider>
    )
    Wrapper.displayName = 'TestWrapper'

    render(<Probe />, { wrapper: Wrapper })
    const ws = MockWebSocket.instances[0]
    ws.onopen?.()

    act(() => {
      ws.onmessage?.({
        data: JSON.stringify({
          eventName: 'XEvent',
          appName: 'odss2dash',
          payload: {
            assetName: 'rcsn_sim',
            position: { timeMs: 1700000060000, lat: 36.7, lon: -122.1 },
            typeName: 'ship',
          },
        }),
      } as MessageEvent)
    })

    const updated = queryClient.getQueryData<{
      positions: { timeMs: number; lat: number; lon: number }[]
    }>(platformKey)
    expect(updated?.positions).toHaveLength(2)
    expect(updated?.positions[1]).toEqual({
      timeMs: 1700000060000,
      lat: 36.7,
      lon: -122.1,
    })

    // XEvent buffer should also be written so positions survive HTTP refetch.
    const buffer = queryClient.getQueryData<
      { timeMs: number; lat: number; lon: number }[]
    >(['trackdb', XEVENT_BUFFER_KEY, 'platform-abc'])
    expect(buffer).toHaveLength(1)
    expect(buffer?.[0]).toEqual({
      timeMs: 1700000060000,
      lat: 36.7,
      lon: -122.1,
    })
  })

  test('invalidates command queue queries on ResourceUpdated commandQueue', () => {
    const queryClient = new QueryClient()
    // Seed a cached entry so we can observe it being invalidated.
    const queueKey = [...COMMAND_QUEUE_QUERY_KEY, 'sim']
    queryClient.setQueryData(queueKey, { sim: [] })

    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <TethysApiContext.Provider
          value={
            {
              token: 'test-token-123',
              profile: {
                email: 'user@mbari.org',
                firstName: 'T',
                lastName: 'U',
              },
              axiosInstance: {} as any,
            } as any
          }
        >
          {children}
        </TethysApiContext.Provider>
      </QueryClientProvider>
    )
    Wrapper.displayName = 'TestWrapper'

    render(<Probe />, { wrapper: Wrapper })
    const ws = MockWebSocket.instances[0]
    ws.onopen?.()

    act(() => {
      ws.onmessage?.({
        data: JSON.stringify({
          eventName: 'ResourceUpdated',
          resource: 'commandQueue',
          key: 'sim',
        }),
      } as MessageEvent)
    })

    // The cached entry should now be stale (invalidated).
    const state = queryClient.getQueryState(queueKey)
    expect(state?.isInvalidated).toBe(true)
  })

  test('writes XEvent buffer when platform query exists but is still pending (no response yet)', () => {
    const queryClient = new QueryClient()
    // Seed a position query key with no data (simulates in-flight initial fetch)
    const platformKey = [
      'trackdb',
      'platforms',
      'mongo-id-pending',
      'positions',
      20,
      undefined,
      undefined,
    ]
    // setQueryData(key, undefined) is a no-op in React Query 3 and does not create a
    // cache entry. Use prefetchQuery with a never-resolving function to create a real
    // in-flight cache entry (data: undefined) that getQueriesData will see.
    queryClient.prefetchQuery(
      platformKey,
      () => new Promise<GetPlatformPositionsResponse>(() => {})
    )

    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <TethysApiContext.Provider
          value={
            {
              token: 'test-token-123',
              profile: {
                email: 'user@mbari.org',
                firstName: 'T',
                lastName: 'U',
              },
              axiosInstance: {} as any,
            } as any
          }
        >
          {children}
        </TethysApiContext.Provider>
      </QueryClientProvider>
    )
    Wrapper.displayName = 'TestWrapper'

    render(<Probe />, { wrapper: Wrapper })
    const ws = MockWebSocket.instances[0]
    ws.onopen?.()

    act(() => {
      ws.onmessage?.({
        data: JSON.stringify({
          eventName: 'XEvent',
          appName: 'odss2dash',
          payload: {
            assetId: 'mongo-id-pending',
            position: { timeMs: 1700000060000, lat: 36.7, lon: -122.1 },
          },
        }),
      } as MessageEvent)
    })

    // Main cache should still be undefined (no response yet)
    const main = queryClient.getQueryData(platformKey)
    expect(main).toBeUndefined()

    // XEvent buffer should be written so PlatformPath can merge on mount
    const buffer = queryClient.getQueryData<
      { timeMs: number; lat: number; lon: number }[]
    >(['trackdb', XEVENT_BUFFER_KEY, 'mongo-id-pending'])
    expect(buffer).toHaveLength(1)
    expect(buffer?.[0]).toEqual({
      timeMs: 1700000060000,
      lat: 36.7,
      lon: -122.1,
    })
  })

  test('does not throw and does not invalidate when XEvent has no matching platform in cache', () => {
    const queryClient = new QueryClient()
    // Seed a position query — it should NOT be invalidated
    const posKey = ['trackdb', 'platforms', 'p1', 'positions', 20]
    queryClient.setQueryData(posKey, {
      platformId: 'p1',
      platformName: 'other_ship',
      positions: [],
    })

    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <TethysApiContext.Provider
          value={
            {
              token: 'test-token-123',
              profile: {
                email: 'user@mbari.org',
                firstName: 'T',
                lastName: 'U',
              },
              axiosInstance: {} as any,
            } as any
          }
        >
          {children}
        </TethysApiContext.Provider>
      </QueryClientProvider>
    )
    Wrapper.displayName = 'TestWrapper'

    render(<Probe />, { wrapper: Wrapper })
    const ws = MockWebSocket.instances[0]
    ws.onopen?.()

    expect(() => {
      act(() => {
        ws.onmessage?.({
          data: JSON.stringify({
            eventName: 'XEvent',
            payload: {
              assetName: 'unknown_ship',
              position: { timeMs: 1700000000000, lat: 36.0, lon: -122.0 },
            },
          }),
        } as MessageEvent)
      })
    }).not.toThrow()

    // No invalidation when no platform matches — not yet selected or mounted.
    const state = queryClient.getQueryState(posKey)
    expect(state?.isInvalidated).toBe(false)
  })

  test('XEvent with non-finite lat/lon is dropped before buffer write', () => {
    const queryClient = new QueryClient()
    const platformKey = [
      'trackdb',
      'platforms',
      'plat-nan',
      'positions',
      20,
      undefined,
      undefined,
    ]
    queryClient.setQueryData(platformKey, {
      platformId: 'plat-nan',
      platformName: 'nan_ship',
      positions: [],
    })

    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <TethysApiContext.Provider
          value={
            {
              token: 'test-token-123',
              profile: {
                email: 'user@mbari.org',
                firstName: 'T',
                lastName: 'U',
              },
              axiosInstance: {} as any,
            } as any
          }
        >
          {children}
        </TethysApiContext.Provider>
      </QueryClientProvider>
    )
    Wrapper.displayName = 'TestWrapper'

    render(<Probe />, { wrapper: Wrapper })
    const ws = MockWebSocket.instances[0]
    ws.onopen?.()

    act(() => {
      ws.onmessage?.({
        data: JSON.stringify({
          eventName: 'XEvent',
          appName: 'odss2dash',
          payload: {
            assetId: 'plat-nan',
            position: { timeMs: 1700000060000, lat: NaN, lon: -122.1 },
          },
        }),
      } as MessageEvent)
    })

    // NaN lat — buffer must NOT be written
    const buffer = queryClient.getQueryData([
      'trackdb',
      XEVENT_BUFFER_KEY,
      'plat-nan',
    ])
    expect(buffer).toBeUndefined()
  })

  test('XEvent with non-finite timeMs is dropped before buffer write', () => {
    const queryClient = new QueryClient()
    const platformKey = [
      'trackdb',
      'platforms',
      'plat-badtime',
      'positions',
      20,
      undefined,
      undefined,
    ]
    queryClient.setQueryData(platformKey, {
      platformId: 'plat-badtime',
      platformName: 'badtime_ship',
      positions: [],
    })

    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <TethysApiContext.Provider
          value={
            {
              token: 'test-token-123',
              profile: {
                email: 'user@mbari.org',
                firstName: 'T',
                lastName: 'U',
              },
              axiosInstance: {} as any,
            } as any
          }
        >
          {children}
        </TethysApiContext.Provider>
      </QueryClientProvider>
    )
    Wrapper.displayName = 'TestWrapper'

    render(<Probe />, { wrapper: Wrapper })
    const ws = MockWebSocket.instances[0]
    ws.onopen?.()

    act(() => {
      ws.onmessage?.({
        data: JSON.stringify({
          eventName: 'XEvent',
          appName: 'odss2dash',
          payload: {
            assetId: 'plat-badtime',
            position: { timeMs: NaN, lat: 36.8, lon: -122.1 },
          },
        }),
      } as MessageEvent)
    })

    // NaN timeMs — buffer must NOT be written
    const buffer = queryClient.getQueryData([
      'trackdb',
      XEVENT_BUFFER_KEY,
      'plat-badtime',
    ])
    expect(buffer).toBeUndefined()
  })

  test('matches XEvent by assetId and writes to XEVENT_BUFFER_KEY', () => {
    const queryClient = new QueryClient()
    const platformKey = [
      'trackdb',
      'platforms',
      'mongo-id-123',
      'positions',
      20,
      undefined,
      undefined,
    ]
    queryClient.setQueryData(platformKey, {
      platformId: 'mongo-id-123',
      platformName: 'rcsn_sim',
      positions: [{ timeMs: 1700000000000, lat: 36.6, lon: -122.0 }],
    })

    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <TethysApiContext.Provider
          value={
            {
              token: 'test-token-123',
              profile: {
                email: 'user@mbari.org',
                firstName: 'T',
                lastName: 'U',
              },
              axiosInstance: {} as any,
            } as any
          }
        >
          {children}
        </TethysApiContext.Provider>
      </QueryClientProvider>
    )
    Wrapper.displayName = 'TestWrapper'

    render(<Probe />, { wrapper: Wrapper })
    const ws = MockWebSocket.instances[0]
    ws.onopen?.()

    act(() => {
      ws.onmessage?.({
        data: JSON.stringify({
          eventName: 'XEvent',
          appName: 'odss2dash',
          payload: {
            assetId: 'mongo-id-123',
            assetName: 'different_name', // assetId should take precedence
            position: { timeMs: 1700000060000, lat: 36.7, lon: -122.1 },
          },
        }),
      } as MessageEvent)
    })

    // Main cache updated
    const updated = queryClient.getQueryData<{
      positions: { timeMs: number; lat: number; lon: number }[]
    }>(platformKey)
    expect(updated?.positions).toHaveLength(2)

    // XEvent buffer written
    const buffer = queryClient.getQueryData<
      { timeMs: number; lat: number; lon: number }[]
    >(['trackdb', XEVENT_BUFFER_KEY, 'mongo-id-123'])
    expect(buffer).toHaveLength(1)
    expect(buffer?.[0]).toEqual({
      timeMs: 1700000060000,
      lat: 36.7,
      lon: -122.1,
    })
  })

  test('buffer written once with max cap when positions/20 and positions/1 both match', () => {
    const queryClient = new QueryClient()
    const platformId = 'platform-dual'

    // Two query variants for the same platform (track=cap20, Center Map prefetch=cap1)
    const trackKey = [
      'trackdb',
      'platforms',
      platformId,
      'positions',
      20,
      undefined,
      undefined,
    ]
    const prefetchKey = [
      'trackdb',
      'platforms',
      platformId,
      'positions',
      1,
      undefined,
      undefined,
    ]
    queryClient.setQueryData(trackKey, {
      platformId,
      platformName: 'dual_ship',
      positions: [{ timeMs: 1700000000000, lat: 36.6, lon: -122.0 }],
    })
    queryClient.setQueryData(prefetchKey, {
      platformId,
      platformName: 'dual_ship',
      positions: [{ timeMs: 1700000000000, lat: 36.6, lon: -122.0 }],
    })

    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <TethysApiContext.Provider
          value={
            {
              token: 'test-token-123',
              profile: {
                email: 'user@mbari.org',
                firstName: 'T',
                lastName: 'U',
              },
              axiosInstance: {} as any,
            } as any
          }
        >
          {children}
        </TethysApiContext.Provider>
      </QueryClientProvider>
    )
    Wrapper.displayName = 'TestWrapper'

    render(<Probe />, { wrapper: Wrapper })
    const ws = MockWebSocket.instances[0]
    ws.onopen?.()

    act(() => {
      ws.onmessage?.({
        data: JSON.stringify({
          eventName: 'XEvent',
          appName: 'odss2dash',
          payload: {
            assetName: 'dual_ship',
            position: { timeMs: 1700000060000, lat: 36.7, lon: -122.1 },
          },
        }),
      } as MessageEvent)
    })

    // Buffer must contain exactly 1 new position (not 2 from double-write)
    // and use cap=20 (max of 20 and 1), not cap=1 which would truncate.
    const buffer = queryClient.getQueryData<{ timeMs: number }[]>([
      'trackdb',
      XEVENT_BUFFER_KEY,
      platformId,
    ])
    expect(buffer).toHaveLength(1)
    expect(buffer?.[0].timeMs).toBe(1700000060000)
  })

  test('falls back to name matching when assetId is present but does not match query key', () => {
    const queryClient = new QueryClient()
    const platformKey = [
      'trackdb',
      'platforms',
      'platform-abc',
      'positions',
      20,
      undefined,
      undefined,
    ]
    queryClient.setQueryData(platformKey, {
      platformId: 'platform-abc',
      platformName: 'rcsn_sim',
      positions: [{ timeMs: 1700000000000, lat: 36.6, lon: -122.0 }],
    })

    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <TethysApiContext.Provider
          value={
            {
              token: 'test-token-123',
              profile: {
                email: 'user@mbari.org',
                firstName: 'T',
                lastName: 'U',
              },
              axiosInstance: {} as any,
            } as any
          }
        >
          {children}
        </TethysApiContext.Provider>
      </QueryClientProvider>
    )
    Wrapper.displayName = 'TestWrapper'

    render(<Probe />, { wrapper: Wrapper })
    const ws = MockWebSocket.instances[0]
    ws.onopen?.()

    act(() => {
      ws.onmessage?.({
        data: JSON.stringify({
          eventName: 'XEvent',
          appName: 'odss2dash',
          payload: {
            // ID present but does not match — should still match via name fallback
            assetId: 'unknown-id',
            assetName: 'rcsn_sim',
            position: { timeMs: 1700000060000, lat: 36.7, lon: -122.1 },
          },
        }),
      } as MessageEvent)
    })

    // Main cache should also be updated via name fallback
    const updated = queryClient.getQueryData<{
      positions: { timeMs: number }[]
    }>(platformKey)
    expect(updated?.positions).toHaveLength(2)

    const buffer = queryClient.getQueryData<{ timeMs: number }[]>([
      'trackdb',
      XEVENT_BUFFER_KEY,
      'platform-abc',
    ])
    expect(buffer).toHaveLength(1)
    expect(buffer?.[0].timeMs).toBe(1700000060000)
  })

  test('name-only XEvent against pending query does not write buffer (assetId path required for pending)', () => {
    const queryClient = new QueryClient()
    // Seed a pending query (no data) — platform-pending has no cached response
    const platformKey = [
      'trackdb',
      'platforms',
      'platform-pending',
      'positions',
      20,
      undefined,
      undefined,
    ]
    queryClient.prefetchQuery(
      platformKey,
      () => new Promise<GetPlatformPositionsResponse>(() => {})
    )

    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <TethysApiContext.Provider
          value={
            {
              token: 'test-token-123',
              profile: {
                email: 'user@mbari.org',
                firstName: 'T',
                lastName: 'U',
              },
              axiosInstance: {} as any,
            } as any
          }
        >
          {children}
        </TethysApiContext.Provider>
      </QueryClientProvider>
    )
    Wrapper.displayName = 'TestWrapper'

    render(<Probe />, { wrapper: Wrapper })
    const ws = MockWebSocket.instances[0]
    ws.onopen?.()

    act(() => {
      ws.onmessage?.({
        data: JSON.stringify({
          eventName: 'XEvent',
          appName: 'odss2dash',
          payload: {
            // Name-only event — no assetId — cannot match pending query
            assetName: 'pending_ship',
            position: { timeMs: 1700000060000, lat: 36.7, lon: -122.1 },
          },
        }),
      } as MessageEvent)
    })

    // Buffer not written — name fallback requires existing cache data
    const buffer = queryClient.getQueryData([
      'trackdb',
      XEVENT_BUFFER_KEY,
      'platform-pending',
    ])
    expect(buffer).toBeUndefined()
  })

  test('anyIdMatch guard: ID matches platform B, name matches platform A — A is not updated', () => {
    const queryClient = new QueryClient()

    // Platform A — name match target
    const keyA = [
      'trackdb',
      'platforms',
      'platform-a',
      'positions',
      20,
      undefined,
      undefined,
    ]
    queryClient.setQueryData(keyA, {
      platformId: 'platform-a',
      platformName: 'target_ship',
      positions: [{ timeMs: 1700000000000, lat: 36.6, lon: -122.0 }],
    })

    // Platform B — assetId match target
    const keyB = [
      'trackdb',
      'platforms',
      'platform-b',
      'positions',
      20,
      undefined,
      undefined,
    ]
    queryClient.setQueryData(keyB, {
      platformId: 'platform-b',
      platformName: 'other_ship',
      positions: [{ timeMs: 1700000000000, lat: 37.0, lon: -123.0 }],
    })

    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <TethysApiContext.Provider
          value={
            {
              token: 'test-token-123',
              profile: {
                email: 'user@mbari.org',
                firstName: 'T',
                lastName: 'U',
              },
              axiosInstance: {} as any,
            } as any
          }
        >
          {children}
        </TethysApiContext.Provider>
      </QueryClientProvider>
    )
    Wrapper.displayName = 'TestWrapper'

    render(<Probe />, { wrapper: Wrapper })
    const ws = MockWebSocket.instances[0]
    ws.onopen?.()

    act(() => {
      ws.onmessage?.({
        data: JSON.stringify({
          eventName: 'XEvent',
          appName: 'odss2dash',
          payload: {
            assetId: 'platform-b', // matches B by ID
            assetName: 'target_ship', // matches A by name — should NOT update A
            position: { timeMs: 1700000060000, lat: 36.7, lon: -122.1 },
          },
        }),
      } as MessageEvent)
    })

    // Platform B updated (ID match)
    const updatedB = queryClient.getQueryData<{
      positions: { timeMs: number }[]
    }>(keyB)
    expect(updatedB?.positions).toHaveLength(2)

    // Platform A NOT updated (name suppressed by anyIdMatch guard)
    const updatedA = queryClient.getQueryData<{
      positions: { timeMs: number }[]
    }>(keyA)
    expect(updatedA?.positions).toHaveLength(1)
  })

  describe('appendCappedPositions', () => {
    test('appends, sorts by timeMs, and trims to cap', () => {
      const prev = [
        { timeMs: 100, lat: 1, lon: 1 },
        { timeMs: 300, lat: 3, lon: 3 },
      ]
      const pos = { timeMs: 200, lat: 2, lon: 2 }
      const result = appendCappedPositions(prev, pos, 2)
      expect(result).toHaveLength(2)
      // slice(-2) keeps the two newest: timeMs 200 and 300
      expect(result.map((p) => p.timeMs)).toEqual([200, 300])
    })

    test('never exceeds cap', () => {
      const prev = Array.from({ length: 20 }, (_, i) => ({
        timeMs: i,
        lat: 0,
        lon: 0,
      }))
      const pos = { timeMs: 100, lat: 0, lon: 0 }
      expect(appendCappedPositions(prev, pos, 20)).toHaveLength(20)
    })
  })
})
