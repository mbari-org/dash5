import '@testing-library/jest-dom'
import React from 'react'
import { render } from '@testing-library/react'

// Mock react-leaflet so PlatformPath can render without a map context.
// <Pane> is mocked here as a no-op because PlatformPaths (the parent) renders
// it; including it keeps the mock complete if future tests render PlatformPaths.
jest.mock('react-leaflet', () => ({
  Pane: () => null,
  Marker: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="marker">{children}</div>
  ),
  Polyline: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="polyline">{children}</div>
  ),
  Tooltip: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="tooltip">{children}</div>
  ),
  // Expose radius so tests can assert prominent (8) vs historical (2) styling
  CircleMarker: ({
    children,
    radius,
  }: {
    children?: React.ReactNode
    radius?: number
  }) => (
    <div data-testid="circle-marker" data-radius={radius}>
      {children}
    </div>
  ),
}))

jest.mock('leaflet', () => ({ divIcon: jest.fn(() => ({})) }))

const mockUsePlatformPositions = jest.fn()
jest.mock('@mbari/api-client', () => ({
  usePlatformPositions: (...args: unknown[]) =>
    mockUsePlatformPositions(...args),
}))

jest.mock('@mbari/utils', () => ({
  createLogger: jest.fn(() => ({ debug: jest.fn(), warn: jest.fn() })),
}))

// Mock useQuery for the XEvent buffer; override per-test with jest.mocked(useQuery).mockReturnValue.
jest.mock('react-query', () => ({
  useQuery: jest.fn(() => ({ data: undefined })),
  useQueryClient: jest.fn(() => ({ getQueryData: jest.fn(() => undefined) })),
}))

import { useQuery } from 'react-query'
import { PlatformPath, isTimeoutError } from '../components/PlatformPath'

beforeEach(() => {
  mockUsePlatformPositions.mockReset()
  jest.mocked(useQuery).mockReturnValue({ data: undefined } as any)
})

// ─── Pure helper: isTimeoutError ──────────────────────────────────────────────

describe('isTimeoutError', () => {
  it('returns true for error messages containing the word "timeout"', () => {
    expect(isTimeoutError(new Error('timeout of 5000ms exceeded'))).toBe(true)
    expect(isTimeoutError(new Error('TIMEOUT exceeded'))).toBe(true)
    expect(isTimeoutError(new Error('axios timeout error'))).toBe(true)
  })

  it('returns true for Axios ECONNABORTED code (timeout without "timeout" in message)', () => {
    const err = Object.assign(new Error('Request timed out'), {
      code: 'ECONNABORTED',
    })
    expect(isTimeoutError(err)).toBe(true)
  })

  it('returns false for "timed out" phrasing with no ECONNABORTED code', () => {
    expect(isTimeoutError(new Error('Request timed out'))).toBe(false)
  })

  it('returns false for non-timeout errors', () => {
    expect(
      isTimeoutError(new Error('Request failed with status code 500'))
    ).toBe(false)
    expect(isTimeoutError(new Error('Network Error'))).toBe(false)
    expect(isTimeoutError(new Error('401 Unauthorized'))).toBe(false)
  })

  it('returns false for non-Error values', () => {
    expect(isTimeoutError('timeout string')).toBe(false)
    expect(isTimeoutError(null)).toBe(false)
    expect(isTimeoutError(undefined)).toBe(false)
    expect(isTimeoutError({ message: 'timeout' })).toBe(false)
  })
})

// ─── Rendering behaviour ──────────────────────────────────────────────────────

describe('PlatformPath rendering', () => {
  it('renders nothing while loading with no XEvent buffer', () => {
    mockUsePlatformPositions.mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
    })
    const { container } = render(<PlatformPath platformId="abc" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders live positions from XEvent buffer while HTTP is still loading', () => {
    mockUsePlatformPositions.mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
    })
    // Simulate XEvent buffer arriving before HTTP finishes
    jest.mocked(useQuery).mockReturnValue({
      data: [{ timeMs: 1700000060000, lat: 36.7, lon: -122.1 }],
    } as any)
    const { container } = render(<PlatformPath platformId="abc" />)
    expect(container).not.toBeEmptyDOMElement()
  })

  it('renders nothing when an error occurs', () => {
    mockUsePlatformPositions.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('timeout of 5000ms exceeded'),
    })
    const { container } = render(<PlatformPath platformId="abc" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing when positions array is empty', () => {
    mockUsePlatformPositions.mockReturnValue({
      data: { positions: [] },
      isLoading: false,
      error: null,
    })
    const { container } = render(<PlatformPath platformId="abc" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('still renders the track when error occurs but stale positions exist (keepPreviousData)', () => {
    // Verifies that when keepPreviousData is in effect and a background refetch
    // fails, the previously loaded track stays visible rather than disappearing
    // (#837). positionData holds the last successful payload alongside the error.
    mockUsePlatformPositions.mockReturnValue({
      data: {
        positions: [
          { timeMs: 2000, lat: 36.1, lon: -122.1 },
          { timeMs: 1000, lat: 36.0, lon: -122.0 },
        ],
      },
      isLoading: false,
      error: new Error('timeout of 15000ms exceeded'),
    })
    const { getByTestId } = render(
      <PlatformPath platformId="abc" platformName="Test Platform" />
    )
    expect(getByTestId('polyline')).toBeInTheDocument()
  })

  it('renders a polyline when positions are available', () => {
    mockUsePlatformPositions.mockReturnValue({
      data: {
        positions: [
          { timeMs: 1000, lat: 36.0, lon: -122.0 },
          { timeMs: 2000, lat: 36.1, lon: -122.1 },
        ],
      },
      isLoading: false,
      error: null,
    })
    const { getByTestId } = render(
      <PlatformPath platformId="abc" platformName="Test Platform" />
    )
    expect(getByTestId('polyline')).toBeInTheDocument()
  })

  it('renders 1 prominent + 1 historical CircleMarker for 2 fixes with no icon', () => {
    mockUsePlatformPositions.mockReturnValue({
      data: {
        positions: [
          { timeMs: 2000, lat: 36.1, lon: -122.1 },
          { timeMs: 1000, lat: 36.0, lon: -122.0 },
        ],
      },
      isLoading: false,
      error: null,
    })
    const { getAllByTestId } = render(
      <PlatformPath platformId="abc" platformName="Test Platform" />
    )
    const markers = getAllByTestId('circle-marker')
    // index 0 → prominent current-position marker (radius 8)
    // index 1 → historical dot (radius 2)
    expect(markers).toHaveLength(2)
    expect(markers[0]).toHaveAttribute('data-radius', '8')
    expect(markers[1]).toHaveAttribute('data-radius', '2')
  })

  it('skips the latest-position CircleMarker in the historical dots loop', () => {
    mockUsePlatformPositions.mockReturnValue({
      data: {
        positions: [
          { timeMs: 3000, lat: 36.2, lon: -122.2 },
          { timeMs: 2000, lat: 36.1, lon: -122.1 },
          { timeMs: 1000, lat: 36.0, lon: -122.0 },
        ],
      },
      isLoading: false,
      error: null,
    })
    const { getAllByTestId } = render(
      <PlatformPath platformId="abc" platformName="Test Platform" />
    )
    const markers = getAllByTestId('circle-marker')
    // 1 prominent marker (radius 8) + 2 historical dots (radius 2) = 3 total
    expect(markers).toHaveLength(3)
    expect(markers[0]).toHaveAttribute('data-radius', '8')
    expect(markers[1]).toHaveAttribute('data-radius', '2')
    expect(markers[2]).toHaveAttribute('data-radius', '2')
  })

  it('merges XEvent buffer positions newer than the server latest into displayPositions', () => {
    // Server has positions up to timeMs 2000.
    mockUsePlatformPositions.mockReturnValue({
      data: {
        positions: [
          { timeMs: 2000, lat: 36.1, lon: -122.1 },
          { timeMs: 1000, lat: 36.0, lon: -122.0 },
        ],
      },
      isLoading: false,
      error: null,
    })
    // XEvent buffer has a newer position not yet on the server.
    jest.mocked(useQuery).mockReturnValue({
      data: [{ timeMs: 3000, lat: 36.2, lon: -122.2 }],
    } as any)

    const { getAllByTestId } = render(
      <PlatformPath platformId="abc" platformName="Test Platform" />
    )
    // 3 positions total: 1 prominent + 2 historical = 3 circle markers
    const markers = getAllByTestId('circle-marker')
    expect(markers).toHaveLength(3)
    // Latest (from XEvent buffer, timeMs 3000) is at the front
    expect(markers[0]).toHaveAttribute('data-radius', '8')
  })
})
