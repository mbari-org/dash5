import React from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import '@testing-library/jest-dom'
import {
  ScheduleSection,
  ScheduleSectionProps,
  isMissionCommand,
  isParamCommand,
  isConfigSetCommand,
  parseMissionCommand,
} from '../components/ScheduleSection'
import { QueryClient } from 'react-query'
import { rest } from 'msw'
import { setupServer } from 'msw/node'
import { MockProviders, mockAuthResponse } from '../components/testHelpers'

const props: ScheduleSectionProps = {
  authenticated: true,
  vehicleName: 'example',
  currentDeploymentId: 1,
}

export const mockResponse = {
  result: [
    {
      deploymentId: 3000403,
      vehicleName: 'pontus',
      name: 'Pontus 24FishCAM',
      path: '2022-06-07',
      startEvent: { unixTime: 1656368134464, state: 1, eventId: 16926582 },
    },
  ],
}

// A command-status payload representing a running mission.
const runningMissionCommandStatus = {
  eventTypes: 'command,run',
  commandStatuses: [
    {
      event: {
        data: 'load Science/profile_station.tl;set profile_station.MissionTimeout 12 h;run',
        unixTime: Date.now() - 60 * 1000,
        eventId: 101,
        eventType: 'run',
        text: null,
      },
      status: 'TBD',
    },
  ],
}

// A mission-started event for the same mission.
const missionStartedRunning = [
  {
    eventId: 201,
    eventType: 'missionStarted',
    vehicleName: 'example',
    unixTime: Date.now() - 50 * 1000,
    isoTime: new Date(Date.now() - 50 * 1000).toISOString(),
    fix: { latitude: 0, longitude: 0 },
    state: 1,
    dataLen: 0,
    refId: 0,
    index: 0,
    component: '',
    text: 'Started mission profile_station',
  },
]

// Two mission-started events: one completed, one running (newer).
const missionStartedWithHistory = [
  {
    eventId: 301,
    eventType: 'missionStarted',
    vehicleName: 'example',
    unixTime: Date.now() - 30 * 1000,
    isoTime: new Date(Date.now() - 30 * 1000).toISOString(),
    fix: { latitude: 0, longitude: 0 },
    state: 1,
    dataLen: 0,
    refId: 0,
    index: 0,
    component: '',
    text: 'Started mission keepstation',
  },
  {
    eventId: 201,
    eventType: 'missionStarted',
    vehicleName: 'example',
    unixTime: Date.now() - 120 * 1000,
    isoTime: new Date(Date.now() - 120 * 1000).toISOString(),
    fix: { latitude: 0, longitude: 0 },
    state: 1,
    dataLen: 0,
    refId: 0,
    index: 0,
    component: '',
    text: 'Started mission profile_station',
  },
]

const server = setupServer(
  rest.get('/info', (_req, res, ctx) => {
    return res(ctx.status(200), ctx.json({}))
  }),
  rest.get('/deployments', (_req, res, ctx) => {
    return res(ctx.status(200), ctx.json(mockResponse))
  }),
  rest.get('/git/missionList', (_req, res, ctx) => {
    return res(
      ctx.status(200),
      ctx.json({ result: { gitRef: 'master', missions: [] } })
    )
  }),
  rest.get('/events/mission-started', (_req, res, ctx) => {
    return res(ctx.status(200), ctx.json({ result: [] }))
  }),
  rest.get('/events', (_req, res, ctx) => {
    return res(ctx.status(200), ctx.json({ result: [] }))
  }),
  rest.get('/deployments/commandStatus', (_req, res, ctx) => {
    return res(
      ctx.status(200),
      ctx.json({ result: { eventTypes: 'command,run', commandStatuses: [] } })
    )
  }),
  rest.get('/commands/queue', (_req, res, ctx) => {
    return res(ctx.status(200), ctx.json({ result: {} }))
  })
)

beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  jest.restoreAllMocks()
})
afterAll(() => server.close())

test('should render the component', async () => {
  expect(() =>
    render(
      <MockProviders queryClient={new QueryClient()}>
        <ScheduleSection {...props} />
      </MockProviders>
    )
  ).not.toThrow()
})

test('marks a mission as running when mission-started event matches a command event', async () => {
  server.use(
    // missions are sourced from /events (deploymentLogsOnly defaults to false)
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'load Science/profile_station.tl;set profile_station.MissionTimeout 12 h;run',
              unixTime: Date.now() - 60 * 1000,
              eventId: 101,
              eventType: 'run',
              text: null,
              note: null,
              user: null,
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: missionStartedRunning }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  // The profile_station event is enriched as running — description2 = "Ended: TBD"
  await waitFor(() => {
    expect(screen.getByText(/Ended:\s*TBD/i)).toBeInTheDocument()
  })
})

test('injects a synthetic running row when no command event matches current mission', async () => {
  server.use(
    // /events contains a non-matching command — no event maps to the running mission
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'sched resume',
              unixTime: Date.now() - 200 * 1000,
              eventId: 99,
              eventType: 'command',
              text: null,
              note: null,
              user: null,
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: missionStartedRunning }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  // A synthetic running row is injected for profile_station — shows "Ended: TBD"
  await waitFor(() => {
    expect(screen.getByText(/Ended:\s*TBD/i)).toBeInTheDocument()
  })
})

test('classifies older mission as completed when a newer mission-started event exists', async () => {
  server.use(
    rest.get('/deployments/commandStatus', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: runningMissionCommandStatus }))
    ),
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'load Science/profile_station.tl;run',
              unixTime: Date.now() - 60 * 1000,
              eventId: 101,
              eventType: 'run',
              text: null,
              note: null,
              user: null,
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: missionStartedWithHistory }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  // Running mission shows "Ended: TBD"; completed profile_station is not also running.
  // Note: the completed row renders outside the virtual viewport in JSDOM so we verify
  // its *absence* from the running zone — exactly one "Ended: TBD" must be present.
  await waitFor(() => {
    const tbdItems = screen.getAllByText(/Ended:\s*TBD/i)
    expect(tbdItems).toHaveLength(1)
  })
})

test('handles mission-started events with missing text gracefully', async () => {
  server.use(
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              ...missionStartedRunning[0],
              text: null,
            },
          ],
        })
      )
    )
  )

  expect(() =>
    render(
      <MockProviders queryClient={new QueryClient()}>
        <ScheduleSection {...props} />
      </MockProviders>
    )
  ).not.toThrow()
})
// Pure function tests for missionNameFromStartedText and missionNameFromEventData
// live in jest/missionUtils.test.ts where they run without React component overhead.

test('shows "Received by" tooltip when a non-mission command is acked via cell comms', async () => {
  const gfscanCommand = {
    data: 'gfscan',
    unixTime: Date.now() - 90 * 1000,
    eventId: 500,
    eventType: 'command',
    text: null,
    note: null,
    user: null,
  }
  const sbdSendCell = {
    eventId: 600,
    eventType: 'sbdSend',
    refId: 500,
    state: 2,
    unixTime: Date.now() - 88 * 1000,
    isoTime: new Date(Date.now() - 88 * 1000).toISOString(),
    data: null,
    text: null,
    note: null,
    user: null,
  }
  server.use(
    rest.get('/events', (req, res, ctx) => {
      const eventTypes = req.url.searchParams.get('eventTypes') ?? ''
      // History query (eventTypes=command,run) gets only the command event;
      // comms query gets both command + sbdSend; note query gets nothing
      // so cancellation detection stays clean.
      const isNoteQuery = eventTypes === 'note'
      const isCommsQuery = eventTypes.includes('sbdSend')
      const result = isNoteQuery
        ? []
        : isCommsQuery
        ? [gfscanCommand, sbdSendCell]
        : [gfscanCommand]
      return res(ctx.status(200), ctx.json({ result }))
    }),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection
        {...props}
        currentDeploymentId={1}
        deploymentStartTime={Date.now() - 3600 * 1000}
      />
    </MockProviders>
  )

  // After fix #602 the acked command is in Previous Vehicle Directives.
  // The "Received by" tooltip and the section label must both be visible.
  await waitFor(() => {
    expect(screen.getByTitle(/Received by example/i)).toBeInTheDocument()
    expect(screen.getByText('Previous Vehicle Directives')).toBeInTheDocument()
  })
})

test('shows timeout icon when a non-mission cell command times out', async () => {
  const gfscanCommand = {
    data: 'gfscan',
    unixTime: Date.now() - 90 * 1000,
    eventId: 700,
    eventType: 'command',
    text: null,
    note: '[timeout:30min via:cell]',
    user: null,
  }
  const timeoutNote = {
    eventId: 800,
    eventType: 'note',
    unixTime: Date.now() - 60 * 1000,
    isoTime: new Date(Date.now() - 60 * 1000).toISOString(),
    data: null,
    text: null,
    note: 'id=700: Timeout while waiting for ack',
    user: null,
  }
  server.use(
    rest.get('/events', (req, res, ctx) => {
      const eventTypes = req.url.searchParams.get('eventTypes') ?? ''
      // History query gets only the command; comms query gets command + note
      // so determineCommandStatus can see the timeout; note query returns []
      // so the cancellation detector doesn't mis-classify the timeout note.
      const isNoteQuery = eventTypes === 'note'
      const isCommsQuery = eventTypes.includes('sbdSend')
      const result = isNoteQuery
        ? []
        : isCommsQuery
        ? [gfscanCommand, timeoutNote]
        : [gfscanCommand]
      return res(ctx.status(200), ctx.json({ result }))
    }),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection
        {...props}
        currentDeploymentId={1}
        deploymentStartTime={Date.now() - 3600 * 1000}
      />
    </MockProviders>
  )

  // After fix #602 the timed-out command is in Previous Vehicle Directives.
  // The timeout icon and the section label must both be visible.
  await waitFor(() => {
    expect(screen.getByTitle(/timeout/i)).toBeInTheDocument()
    expect(screen.getByText('Previous Vehicle Directives')).toBeInTheDocument()
  })
})

test('timed-out mission directive moves to history: Previous Vehicle Directives always visible', async () => {
  // Regression test for #594 / #602:
  // - Before #594 fix: a timed-out mission stayed in the active zone (no separator).
  // - After #594 fix:  it moves to historicCells; the "Previous Vehicle Directives"
  //   separator must now always render when historicCells is non-empty, even when
  //   scheduledCells is empty (i.e. the mission is the only item).
  //
  // Strategy: a SINGLE timed-out mission is the only event. We verify:
  //   (a) the timeout icon appears  (mission renders with correct cellStatus)
  //   (b) "Previous Vehicle Directives" separator appears — proving hasSeparator
  //       no longer requires scheduledCells to be non-empty (fix for #602).
  const missionEvent = {
    data: 'load Transport/transit.tl;set transit.Depth 50 m;run',
    unixTime: Date.now() - 90 * 1000,
    eventId: 770,
    eventType: 'run',
    text: null,
    note: '[[via:cell, timeout:5min]]',
    user: 'test-operator',
  }
  const timeoutNoteEvent = {
    eventId: 771,
    eventType: 'note',
    unixTime: Date.now() - 60 * 1000,
    isoTime: new Date(Date.now() - 60 * 1000).toISOString(),
    data: null,
    text: null,
    note: 'id=770: Timeout while waiting for ack',
    user: null,
  }
  server.use(
    rest.get('/events', (req, res, ctx) => {
      // History query (command,run) must not receive the note event lest it
      // appear as a spurious row; comms query gets all including the note;
      // the cancellation-notes query (eventTypes=note) gets [] so it doesn't
      // interfere with the timeout-note path under test.
      const eventTypes = req.url.searchParams.get('eventTypes') ?? ''
      const isNoteQuery = eventTypes === 'note'
      const isCommsQuery = eventTypes.includes('sbdSend')
      const result = isNoteQuery
        ? []
        : isCommsQuery
        ? [missionEvent, timeoutNoteEvent]
        : [missionEvent]
      return res(ctx.status(200), ctx.json({ result }))
    }),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection
        {...props}
        currentDeploymentId={1}
        deploymentStartTime={Date.now() - 3600 * 1000}
      />
    </MockProviders>
  )

  // Both assertions must hold in the same render to distinguish pre/post-fix:
  //
  // (a) Timeout icon — mission renders with cellStatus='timeout' (fix #594).
  //
  // (b) "Previous Vehicle Directives" separator — proves hasSeparator is true
  //     even with an empty active zone (fix #602: separator no longer requires
  //     scheduledCells to be non-empty). This guarantees operators always see
  //     the complete audit trail of every sent command.
  await waitFor(() => {
    expect(screen.getByTitle(/timeout/i)).toBeInTheDocument()
    expect(screen.getByText('Previous Vehicle Directives')).toBeInTheDocument()
    // #609: timed-out commands show "Ended: N/A" not a timestamp or TBD
    expect(screen.getByText('Ended: N/A')).toBeInTheDocument()
  })
})

test('historic timed-out mission shows timeout pill and Ended: N/A even when timeout note is only in timeout-notes query (not comms)', async () => {
  // Regression for the case where a command was sent long enough ago that
  // commsEventsResponse pagination has not fetched its timeout note.
  // The dedicated timeout-notes query (noteMatches='Timeout while waiting')
  // must serve as the fallback source, populating timedOutEventIds.
  const missionEvent = {
    data: 'load Transport/transit.tl;run',
    unixTime: Date.now() - 7 * 24 * 3600 * 1000, // 7 days ago
    eventId: 880,
    eventType: 'run',
    text: null,
    note: '[[via:cell, timeout:5min]]',
    user: 'test-operator',
  }
  const timeoutNoteEvent = {
    eventId: 881,
    eventType: 'note',
    unixTime: Date.now() - 7 * 24 * 3600 * 1000 + 300 * 1000,
    isoTime: new Date(
      Date.now() - 7 * 24 * 3600 * 1000 + 300 * 1000
    ).toISOString(),
    data: null,
    text: null,
    note: 'id=880: Timeout while waiting for ack',
    user: null,
  }
  server.use(
    rest.get('/events', (req, res, ctx) => {
      const eventTypes = req.url.searchParams.get('eventTypes') ?? ''
      const noteMatches = req.url.searchParams.get('noteMatches') ?? ''
      // History query (command,run): the old mission event
      // Comms query (includes sbdSend): only the mission, NO timeout note —
      //   simulating pagination that hasn't fetched this far back
      // Timeout-notes query (note + noteMatches='Timeout while waiting'):
      //   returns the note so timedOutEventIds picks it up
      // Cancellation-notes query (note + noteMatches='Cancelled request'): []
      const isCommsQuery = eventTypes.includes('sbdSend')
      const isTimeoutNoteQuery =
        eventTypes === 'note' && noteMatches.includes('Timeout while waiting')
      const isCancellationQuery =
        eventTypes === 'note' && noteMatches.includes('Cancelled request')
      const result = isCommsQuery
        ? [missionEvent] // timeout note intentionally absent from comms window
        : isTimeoutNoteQuery
        ? [timeoutNoteEvent]
        : isCancellationQuery
        ? []
        : [missionEvent] // history query
      return res(ctx.status(200), ctx.json({ result }))
    }),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection
        {...props}
        currentDeploymentId={1}
        deploymentStartTime={Date.now() - 14 * 24 * 3600 * 1000}
      />
    </MockProviders>
  )

  await waitFor(() => {
    expect(screen.getByTitle(/timeout/i)).toBeInTheDocument()
    expect(screen.getByText('Ended: N/A')).toBeInTheDocument()
  })
})

test('Cancel this Directive calls DELETE /commands/queue when confirmed', async () => {
  let deleteCalled = false
  let noteCalled = false
  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'load Science/profiles.xml run',
              unixTime: Date.now() - 60 * 1000,
              eventId: 99001,
              eventType: 'run',
              text: null,
              note: null,
              user: 'test-user',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    ),
    rest.delete('/commands/queue', (_req, res, ctx) => {
      deleteCalled = true
      return res(ctx.status(200), ctx.json({ result: 'ok' }))
    }),
    rest.post('/events/note', (_req, res, ctx) => {
      noteCalled = true
      return res(ctx.status(200), ctx.json({ result: {} }))
    })
  )
  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  const user = userEvent.setup()
  const moreButton = await screen.findByRole('button', {
    name: /more options/i,
  })
  await user.click(moreButton)
  await user.click(await screen.findByText('Cancel this Directive'))
  await user.click(await screen.findByRole('button', { name: 'Confirm' }))

  await waitFor(() => {
    expect(deleteCalled).toBe(true)
    expect(noteCalled).toBe(true)
  })
})

test('Schedule History header and search input stay visible when search matches nothing', async () => {
  // Set up a completed historic mission: profile_station is older than the
  // currently-running keepstation, so the mission timeline marks it completed.
  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'load Science/profile_station.tl;run',
              unixTime: Date.now() - 120 * 1000,
              eventId: 101,
              eventType: 'run',
              text: null,
              note: null,
              user: 'test-user',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: missionStartedWithHistory }))
    )
  )

  const user = userEvent.setup()

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  // Wait for the Schedule History header to appear (completed item present).
  await waitFor(() => {
    expect(screen.getByText(/schedule history/i)).toBeInTheDocument()
  })

  // Type a term that matches nothing — previously this removed the header row.
  await user.type(screen.getByPlaceholderText('Search'), 'xyzzy-no-match')

  // The header row (including the search input) must survive a zero-match search.
  await waitFor(() => {
    expect(screen.getByText(/schedule history/i)).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Search')).toBeInTheDocument()
  })
})

test('Cancel this Directive does not call DELETE when confirm is dismissed', async () => {
  let deleteCalled = false
  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'load Science/profiles.xml run',
              unixTime: Date.now() - 60 * 1000,
              eventId: 99001,
              eventType: 'run',
              text: null,
              note: null,
              user: 'test-user',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    ),
    rest.delete('/commands/queue', (_req, res, ctx) => {
      deleteCalled = true
      return res(ctx.status(200), ctx.json({ result: 'ok' }))
    }),
    rest.post('/events/note', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: {} }))
    )
  )
  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  const user = userEvent.setup()
  const moreButton = await screen.findByRole('button', {
    name: /more options/i,
  })
  await user.click(moreButton)
  await user.click(await screen.findByText('Cancel this Directive'))
  await user.click(await screen.findByRole('button', { name: 'Cancel' }))

  // modal closes; confirm was dismissed so DELETE must never fire
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Cancel' })
    ).not.toBeInTheDocument()
  )
  expect(deleteCalled).toBe(false)
})

// ── isParamCommand unit tests ────────────────────────────────────────────────

test('isParamCommand returns true for "set <mission>.<param> <value>"', () => {
  expect(isParamCommand('set profile_station.YoYoMaxDepth 40 meter')).toBe(true)
  expect(isParamCommand('set sci2.Lat1 36.87 degree')).toBe(true)
  expect(isParamCommand('  set keepstation.Radius 200 meter')).toBe(true)
})

test('isParamCommand returns false for non-param commands', () => {
  expect(
    isParamCommand(
      'configSet VerticalControl.massDefault -16 millimeter persist'
    )
  ).toBe(false)
  expect(isParamCommand('load Science/profile_station.tl;run')).toBe(false)
  expect(isParamCommand('sched resume')).toBe(false)
  expect(isParamCommand('gfscan')).toBe(false)
})

// ── isConfigSetCommand unit tests ────────────────────────────────────────────

test('isConfigSetCommand returns true for "configSet <subsystem>.<param>"', () => {
  expect(
    isConfigSetCommand(
      'configSet VerticalControl.massDefault -16 millimeter persist'
    )
  ).toBe(true)
  expect(
    isConfigSetCommand('configSet CTD_Seabird.loadAtStartup 1 bool persist')
  ).toBe(true)
  expect(
    isConfigSetCommand(
      '  configSet RDI_Pathfinder.loadAtStartup 1 bool persist'
    )
  ).toBe(true)
})

test('isConfigSetCommand returns true for non-dotted configSet commands', () => {
  expect(
    isConfigSetCommand(
      'configSet Express linearApproximation acoustic_receive_time ampere_hour persist'
    )
  ).toBe(true)
})

test('isConfigSetCommand returns false for non-configSet commands and configSet list', () => {
  expect(isConfigSetCommand('set profile_station.YoYoMaxDepth 40 meter')).toBe(
    false
  )
  expect(isConfigSetCommand('load Science/profile_station.tl;run')).toBe(false)
  expect(isConfigSetCommand('sched resume')).toBe(false)
  expect(isConfigSetCommand('configSet list')).toBe(false)
  expect(isConfigSetCommand('  configSet list  ')).toBe(false)
})

// ── configSet integration test ───────────────────────────────────────────────

test('configSet command row shows Sent status and config badge tooltip', async () => {
  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'configSet VerticalControl.massDefault -16 millimeter persist',
              unixTime: Date.now() - 60 * 1000,
              eventId: 300,
              eventType: 'command',
              text: null,
              note: null,
              user: 'test-engineer',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  // configSet is an instantaneous one-shot — its verb must be 'Sent', not 'Ran'
  await waitFor(() => {
    expect(screen.getByText(/^Sent /i)).toBeInTheDocument()
  })

  // The blue-variant badge renders the faWrench icon (data-icon="wrench")
  await waitFor(() => {
    const wrenchIcon = document.querySelector('svg[data-icon="wrench"]')
    expect(wrenchIcon).toBeInTheDocument()
  })
})

// ── multi-segment non-mission command label tests (#592) ──────────────────────

test('multi-segment non-mission command renders all segments joined with ·', async () => {
  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'schedule clear;schedule resume',
              unixTime: Date.now() - 60 * 1000,
              eventId: 500,
              eventType: 'command',
              text: null,
              note: '[[via:cell, timeout:5min]]',
              user: 'test-operator',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  await waitFor(() => {
    expect(
      screen.getByText('schedule clear · schedule resume')
    ).toBeInTheDocument()
  })
  expect(screen.queryByText('No parameters')).not.toBeInTheDocument()
})

test('single-segment non-mission command renders label without separator', async () => {
  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'restart logs',
              unixTime: Date.now() - 60 * 1000,
              eventId: 501,
              eventType: 'command',
              text: null,
              note: null,
              user: 'test-operator',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  let labelEl: HTMLElement
  await waitFor(() => {
    labelEl = screen.getByText('restart logs')
    expect(labelEl).toBeInTheDocument()
  })
  expect(labelEl!.closest('ul')?.textContent).not.toContain('·')
})

test('sched-prefixed quoted command strips sched wrapper and shows full label', async () => {
  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'sched "restart logs"',
              unixTime: Date.now() - 60 * 1000,
              eventId: 502,
              eventType: 'command',
              text: null,
              note: '[[via:cellsat, timeout:5min]]',
              user: 'test-operator',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  await waitFor(() => {
    expect(screen.getByText('restart logs')).toBeInTheDocument()
  })
  expect(screen.queryByText(/logs"/)).not.toBeInTheDocument()
})

// ── isMissionCommand unit tests (#585) ───────────────────────────────────────

test('isMissionCommand returns true for load+run commands', () => {
  expect(
    isMissionCommand(
      'load Science/profile_station.tl;set profile_station.NeedCommsTime 30 min;run'
    )
  ).toBe(true)
  expect(isMissionCommand('load Transport/transit.tl;run')).toBe(true)
  expect(isMissionCommand(undefined, 'load Science/sci2.xml;run')).toBe(true)
})

test('isMissionCommand returns false for commands without load+run', () => {
  expect(isMissionCommand('restart logs')).toBe(false)
  expect(isMissionCommand('schedule clear;schedule resume')).toBe(false)
  expect(isMissionCommand('set profile_station.YoYoMaxDepth 40 meter')).toBe(
    false
  )
  expect(
    isMissionCommand('configSet CTD_Seabird.loadAtStartup 1 bool persist')
  ).toBe(false)
  expect(isMissionCommand('schedule clear')).toBe(false)
  expect(isMissionCommand(undefined, undefined)).toBe(false)
})

// ── secondary label gating integration tests (#585) ──────────────────────────

test('bare command row does not show "No parameters" secondary text', async () => {
  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'restart logs',
              unixTime: Date.now() - 60 * 1000,
              eventId: 400,
              eventType: 'command',
              text: null,
              note: null,
              user: 'test-operator',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  await waitFor(() => {
    expect(screen.getByText('restart logs')).toBeInTheDocument()
  })
  expect(screen.queryByText('No parameters')).not.toBeInTheDocument()
  expect(
    screen.queryByText('No parsed parameters available')
  ).not.toBeInTheDocument()
})

test('running mission label uses vehicle-reported missionId over filename when they differ', async () => {
  // tail_acoustic_contact.tl declares "mission follow_that_car" so the vehicle
  // reports "Started mission follow_that_car". The missionId (follow_that_car)
  // must win over missionNameFromEventData (tail_acoustic_contact) to prove
  // that missionId precedence is exercised, not just the filename fallback.
  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'load Engineering/tail_acoustic_contact.tl;set follow_that_car.MissionTimeout 3 h;run',
              unixTime: Date.now() - 60 * 1000,
              eventId: 402,
              eventType: 'run',
              text: null,
              note: null,
              user: 'test-operator',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              text: 'Started mission follow_that_car',
              unixTime: Date.now() - 55 * 1000,
              eventId: 403,
            },
          ],
        })
      )
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  await waitFor(() => {
    expect(screen.getByText('follow_that_car')).toBeInTheDocument()
  })
  // Must not show the filename-derived label or raw command text
  expect(screen.queryByText('tail_acoustic_contact')).not.toBeInTheDocument()
  expect(screen.queryByText(/load Engineering/)).not.toBeInTheDocument()
})

test('does not promote a prior-run command as running when filename differs from missionId', async () => {
  // tail_acoustic_contact.tl declares "mission follow_that_car".
  // A prior-run command with "set follow_that_car.X" was sent 90 min ago —
  // outside the 30-min satellite delay window. The current run started 55s ago
  // with no matching command in the loaded events.
  // sourceEventIdx must reject the prior-run command (window guard) and fall
  // back to synthetic injection showing "Unknown", not 'old-operator'.
  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'load Engineering/tail_acoustic_contact.tl;set follow_that_car.MissionTimeout 3 h;run',
              unixTime: Date.now() - 90 * 60 * 1000, // 90 min ago — outside window
              eventId: 402,
              eventType: 'run',
              text: null,
              note: null,
              user: 'old-operator',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              text: 'Started mission follow_that_car',
              unixTime: Date.now() - 55 * 1000,
              eventId: 403,
            },
          ],
        })
      )
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  // Synthetic row is injected — running row shows Unknown, not old-operator.
  // (old-operator may appear in the completed history row; that is correct.)
  await waitFor(() => {
    expect(screen.getByText(/Ended:\s*TBD/i)).toBeInTheDocument()
  })
  expect(screen.getByText('Unknown')).toBeInTheDocument()
})

test('mission command row shows "No parameters" secondary text when no params set', async () => {
  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'load Transport/transit.tl;run',
              unixTime: Date.now() - 60 * 1000,
              eventId: 401,
              eventType: 'run',
              text: null,
              note: null,
              user: 'test-operator',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  await waitFor(() => {
    // missionNameFromEventData extracts the clean name from the command path
    expect(screen.getByText('transit')).toBeInTheDocument()
  })
  expect(screen.getByText('No parameters')).toBeInTheDocument()
})

// ── parseMissionCommand unit tests (#585) ─────────────────────────────────────

test('parseMissionCommand strips trailing run from semicolon-delimited commands', () => {
  expect(parseMissionCommand('load Transport/transit.tl;run')).toEqual({
    name: 'load Transport/transit.tl',
    parameters: undefined,
  })
})

test('parseMissionCommand preserves set params between load and run', () => {
  expect(
    parseMissionCommand('load Transport/transit.tl;set transit.Depth 50 m;run')
  ).toEqual({
    name: 'load Transport/transit.tl',
    parameters: 'set transit.Depth 50 m',
  })
})

test('parseMissionCommand strips bare sched/asap tokens', () => {
  expect(
    parseMissionCommand('sched asap load Science/profile_station.tl;run')
  ).toEqual({
    name: 'load Science/profile_station.tl',
    parameters: undefined,
  })
})

test('parseMissionCommand strips sched timestamp prefix', () => {
  expect(
    parseMissionCommand(
      'sched 20250616T0415 load Science/profile_station.tl;run'
    )
  ).toEqual({
    name: 'load Science/profile_station.tl',
    parameters: undefined,
  })
})

test('parseMissionCommand extracts payload from quoted chunked cell-comms form', () => {
  // Chunked cell delivery wraps the payload in quotes and appends a chunk ID
  // suffix (e.g. "41tnk 1 6"). The parser should extract the quoted content
  // and discard the suffix, yielding clean name/parameters.
  expect(
    parseMissionCommand(
      'sched 20250616T0415 "load Science/sci2_circle_hotspot.tl;set sci2_circle_hotspot.MissionTimeout 24 h;run" 41tnk 1 6'
    )
  ).toEqual({
    name: 'load Science/sci2_circle_hotspot.tl',
    parameters: 'set sci2_circle_hotspot.MissionTimeout 24 h',
  })
})

// ── Legacy run <file> — no parameter summary row (#585) ───────────────────────

test('legacy run <file> mission row does not show "No parameters" subtitle', async () => {
  // Legacy format: eventType 'run' but command data is bare 'run <file>'.
  // isMission is true (eventType=run), but isLoadRunMission is false (no load),
  // so the secondary text should be suppressed entirely.
  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'run Science/mbts_sci2.tl',
              unixTime: Date.now() - 60 * 1000,
              eventId: 410,
              eventType: 'run',
              text: null,
              note: null,
              user: 'test-operator',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  await waitFor(() => {
    // Legacy bare-run format: missionNameFromEventData strips path and extension
    expect(screen.getByText('mbts_sci2')).toBeInTheDocument()
  })
  expect(screen.queryByText('No parameters')).not.toBeInTheDocument()
})

// ── Mission comms-lookup upgrade regression tests (#584) ─────────────────────

test('mission command upgrades from pending to ack when cell comms ACK is received', async () => {
  // The mission run event returned by the schedule history query.
  const missionRunEvent = {
    data: 'load Transport/transit.tl;set transit.Depth 50 m;run',
    unixTime: Date.now() - 90 * 1000,
    eventId: 450,
    eventType: 'run',
    text: null,
    note: '[[via:cell, timeout:5min]]',
    user: 'test-operator',
  }
  // The sbdSend comms event returned only by the useCommsEvents query.
  const sbdSendEvent = {
    eventId: 451,
    eventType: 'sbdSend',
    refId: 450,
    state: 2,
    unixTime: Date.now() - 88 * 1000,
    isoTime: new Date(Date.now() - 88 * 1000).toISOString(),
    data: null,
    text: null,
    note: null,
    user: null,
  }

  server.use(
    rest.get('/events', (req, res, ctx) => {
      // The history query requests only command,run; the comms query also
      // includes sbdSend,sbdReceipt,sbdReceive,note. Branch accordingly so
      // sbdSend is only visible to the comms lookup, matching production.
      // The cancellation-notes query uses eventTypes=note exclusively — return
      // [] so that query doesn't accidentally receive run/sbdSend events.
      const eventTypes = req.url.searchParams.get('eventTypes') ?? ''
      const isNoteQuery = eventTypes === 'note'
      const isCommsQuery = eventTypes.includes('sbdSend')
      return res(
        ctx.status(200),
        ctx.json({
          result: isNoteQuery
            ? []
            : isCommsQuery
            ? [missionRunEvent, sbdSendEvent]
            : [missionRunEvent],
        })
      )
    }),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection
        {...props}
        currentDeploymentId={1}
        deploymentStartTime={Date.now() - 3600 * 1000}
      />
    </MockProviders>
  )

  // Row should show ACK icon (AcknowledgeIcon) with "Received by" tooltip,
  // not the clock/pending icon.
  await waitFor(() => {
    expect(screen.getByTitle(/Received by example/i)).toBeInTheDocument()
  })
})

test('mission command stays pending when no comms entry exists (outside fetch window)', async () => {
  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            // Mission run event with no matching sbdSend in the response
            {
              data: 'load Transport/transit.tl;run',
              unixTime: Date.now() - 90 * 1000,
              eventId: 460,
              eventType: 'run',
              text: null,
              note: '[[via:sat, timeout:60min]]',
              user: 'test-operator',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection
        {...props}
        currentDeploymentId={1}
        deploymentStartTime={Date.now() - 3600 * 1000}
      />
    </MockProviders>
  )

  // Without a comms entry, mission should remain 'pending' (clock icon),
  // not fall through to 'sent'.
  await waitFor(() => {
    expect(screen.getByTitle(/pending/i)).toBeInTheDocument()
  })
  expect(screen.queryByTitle(/Received by/i)).not.toBeInTheDocument()
})

test('future-scheduled mission stays pending even when comms indicates ack', async () => {
  // A mission scheduled for a far-future time should not be upgraded via the
  // comms lookup because the scheduleDate gate prevents it: only ASAP/unscheduled
  // missions should be upgraded based on comms data.
  const futureStamp = '20991231T2359'
  const scheduledMission = {
    data: `sched ${futureStamp} "load Transport/transit.tl;run"`,
    unixTime: Date.now() - 60 * 1000,
    eventId: 470,
    eventType: 'run',
    text: null,
    note: '[[via:cell, timeout:5min]]',
    user: 'test-operator',
  }
  const sbdSendEvent = {
    eventId: 471,
    eventType: 'sbdSend',
    refId: 470,
    state: 2,
    unixTime: Date.now() - 58 * 1000,
    isoTime: new Date(Date.now() - 58 * 1000).toISOString(),
    data: null,
    text: null,
    note: null,
    user: null,
  }

  server.use(
    rest.get('/events', (req, res, ctx) => {
      // Return [] for note-only queries (cancellation-notes lookup) so test
      // data is isolated and doesn't bleed into unrelated component branches.
      const eventTypes = req.url.searchParams.get('eventTypes') ?? ''
      const isNoteQuery = eventTypes === 'note'
      const isCommsQuery = eventTypes.includes('sbdSend')
      return res(
        ctx.status(200),
        ctx.json({
          result: isNoteQuery
            ? []
            : isCommsQuery
            ? [scheduledMission, sbdSendEvent]
            : [scheduledMission],
        })
      )
    }),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection
        {...props}
        currentDeploymentId={1}
        deploymentStartTime={Date.now() - 3600 * 1000}
      />
    </MockProviders>
  )

  // Despite the sbdSend comms event, the mission must stay 'pending' because
  // it has a future scheduled start time (scheduleDate !== 'asap').
  await waitFor(() => {
    expect(screen.getByTitle(/pending/i)).toBeInTheDocument()
  })
  expect(screen.queryByTitle(/Received by/i)).not.toBeInTheDocument()
})

// ── Sched timestamp format regression tests (#587) ────────────────────────────

test('parses corrected sched YYYYMMDDT timestamp without }', async () => {
  // Use a far-future date so isQueued stays true regardless of test runtime.
  const futureStamp = '20991231T2359'
  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: `sched ${futureStamp} "load Science/profile_station.tl;run"`,
              unixTime: Date.now() - 5 * 1000,
              eventId: 701,
              eventType: 'run',
              text: null,
              note: null,
              user: 'test-engineer',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  // The row should display "Sent and Queued for … UTC" — the fixed prefix and
  // UTC suffix are locale-independent and confirm that timestamp parsing
  // succeeded (a parse failure falls back to 'N/A' with no "Queued" prefix).
  await waitFor(() => {
    expect(screen.getByText(/Sent and Queued for .+ UTC/)).toBeInTheDocument()
  })
})

test('timed-out command with explicit scheduled timestamp shows timeout pill and moves to history (#606)', async () => {
  // Regression for #606:
  // Commands scheduled with a specific timestamp (e.g. `sched 20991231T1200 run ...`)
  // that subsequently time out must:
  //   (a) be demoted to the "Previous Vehicle Directives" history section, and
  //   (b) display the timeout pill (cellStatus = 'timeout'), not 'pending'.
  //
  // Before this fix, isAboveSeparator() and cellStatus both skipped the
  // commsLookup timeout check when hasScheduledTimestamp was true, leaving
  // the command stuck as 'pending' in the active zone forever.
  const futureStamp = '20991231T1200'
  const missionEvent = {
    data: `sched ${futureStamp} load Science/profile_station.tl;run`,
    unixTime: Date.now() - 90 * 1000,
    eventId: 800,
    eventType: 'run',
    text: null,
    note: '[[via:cell, timeout:5min]]',
    user: 'test-operator',
  }
  const timeoutNote = {
    eventId: 801,
    eventType: 'note',
    unixTime: Date.now() - 60 * 1000,
    isoTime: new Date(Date.now() - 60 * 1000).toISOString(),
    data: null,
    text: null,
    note: 'id=800: Timeout while waiting for ack',
    user: null,
  }
  server.use(
    rest.get('/events', (req, res, ctx) => {
      const eventTypes = req.url.searchParams.get('eventTypes') ?? ''
      const isNoteQuery = eventTypes === 'note'
      const isCommsQuery = eventTypes.includes('sbdSend')
      const result = isNoteQuery
        ? []
        : isCommsQuery
        ? [missionEvent, timeoutNote]
        : [missionEvent]
      return res(ctx.status(200), ctx.json({ result }))
    }),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection
        {...props}
        currentDeploymentId={1}
        deploymentStartTime={Date.now() - 3600 * 1000}
      />
    </MockProviders>
  )

  await waitFor(() => {
    // (a) Timeout pill must appear
    expect(screen.getByTitle(/timeout/i)).toBeInTheDocument()
    // (b) Must be in history section, not stuck above separator
    expect(screen.getByText('Previous Vehicle Directives')).toBeInTheDocument()
  })
})

test('timed-out command enriched to "completed" via isRecovered still shows timeout pill (#606b)', async () => {
  // Regression: when isRecovered=true, every remaining 'TBD'/'pending' item is
  // promoted to 'completed' so the history looks clean. Before this fix,
  // cellStatus skipped commsLookup when raw!=='pending', so the command showed
  // 'completed' even when a timeout note existed. A timeout note must always win.
  //
  // Strategy: pass isRecovered={true} so the command becomes 'completed' via
  // the recovered-deployment enrichment path, then assert the timeout pill wins.
  const eventId = 910
  const ts = Date.now() - 90 * 1000
  const missionEvent = {
    data: 'load Science/profile_station.tl;run',
    unixTime: ts,
    eventId,
    eventType: 'run',
    text: null,
    note: '[[via:cell, timeout:5min]]',
    user: 'test-operator',
  }
  const timeoutNote = {
    eventId: 911,
    eventType: 'note',
    unixTime: ts + 60 * 1000,
    isoTime: new Date(ts + 60 * 1000).toISOString(),
    data: null,
    text: null,
    note: `id=${eventId}: Timeout while waiting for ack`,
    user: null,
  }
  server.use(
    rest.get('/events', (req, res, ctx) => {
      const eventTypes = req.url.searchParams.get('eventTypes') ?? ''
      const isNoteQuery = eventTypes === 'note'
      const isCommsQuery = eventTypes.includes('sbdSend')
      const result = isNoteQuery
        ? []
        : isCommsQuery
        ? [missionEvent, timeoutNote]
        : [missionEvent]
      return res(ctx.status(200), ctx.json({ result }))
    }),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection
        {...props}
        currentDeploymentId={1}
        deploymentStartTime={Date.now() - 3600 * 1000}
        isRecovered={true}
      />
    </MockProviders>
  )

  await waitFor(() => {
    // Timeout pill must win over the isRecovered-enriched 'completed' status
    expect(screen.getByTitle(/timeout/i)).toBeInTheDocument()
  })
})

test('cancelled directive stays cancelled after the original timeout expires', async () => {
  // After Cancel this Directive, the row is cancelled. When the original send
  // window later expires, determineCommandStatus infers timeout and/or a
  // timeout note appears. Cancel must still win over both sources.
  const eventId = 86801
  const sentAt = Date.now() - 20 * 60 * 1000
  const missionEvent = {
    data: 'load Science/profile_station.tl;run',
    unixTime: sentAt,
    eventId,
    eventType: 'run',
    text: null,
    note: '[[via:cell, timeout:5min]]',
    user: 'test-operator',
  }
  const cancellationNote = {
    eventId: 86802,
    eventType: 'note',
    unixTime: sentAt + 60 * 1000,
    isoTime: new Date(sentAt + 60 * 1000).toISOString(),
    data: null,
    text: null,
    note: `Cancelled request ${eventId} for 'example': 'load Science/profile_station.tl;run'`,
    user: 'test-operator',
  }
  const timeoutNote = {
    eventId: 86803,
    eventType: 'note',
    unixTime: sentAt + 5 * 60 * 1000,
    isoTime: new Date(sentAt + 5 * 60 * 1000).toISOString(),
    data: null,
    text: null,
    note: `id=${eventId}: Timeout while waiting for ack`,
    user: null,
  }
  server.use(
    rest.get('/events', (req, res, ctx) => {
      const eventTypes = req.url.searchParams.get('eventTypes') ?? ''
      const isNoteQuery = eventTypes === 'note'
      const isCommsQuery = eventTypes.includes('sbdSend')
      const result = isNoteQuery
        ? [cancellationNote, timeoutNote]
        : isCommsQuery
        ? [missionEvent, timeoutNote]
        : [missionEvent]
      return res(ctx.status(200), ctx.json({ result }))
    }),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection
        {...props}
        currentDeploymentId={1}
        deploymentStartTime={Date.now() - 3600 * 1000}
      />
    </MockProviders>
  )

  await waitFor(() => {
    expect(screen.getByTitle('cancelled')).toBeInTheDocument()
    expect(screen.getByText(/^Cancelled\b/)).toBeInTheDocument()
    expect(screen.queryByTitle(/timeout/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/^Timed out/)).not.toBeInTheDocument()
  })
})

test('cancelled configSet row shows Cancelled text, not Sent', async () => {
  // Param/configSet one-shots used to hardcode verb 'Sent' before checking
  // cancelled, so a cancelled configSet kept the cancelled icon but read Sent.
  const eventId = 86810
  const sentAt = Date.now() - 20 * 60 * 1000
  const configEvent = {
    data: 'configSet VerticalControl.massDefault -16 millimeter persist',
    unixTime: sentAt,
    eventId,
    eventType: 'command',
    text: null,
    note: '[[via:cell, timeout:5min]]',
    user: 'test-engineer',
  }
  const cancellationNote = {
    eventId: 86811,
    eventType: 'note',
    unixTime: sentAt + 60 * 1000,
    isoTime: new Date(sentAt + 60 * 1000).toISOString(),
    data: null,
    text: null,
    note: `Cancelled request ${eventId} for 'example': 'configSet VerticalControl.massDefault -16 millimeter persist'`,
    user: 'test-engineer',
  }
  server.use(
    rest.get('/events', (req, res, ctx) => {
      const eventTypes = req.url.searchParams.get('eventTypes') ?? ''
      const isNoteQuery = eventTypes === 'note'
      const isCommsQuery = eventTypes.includes('sbdSend')
      const result = isNoteQuery
        ? [cancellationNote]
        : isCommsQuery
        ? [configEvent]
        : [configEvent]
      return res(ctx.status(200), ctx.json({ result }))
    }),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection
        {...props}
        currentDeploymentId={1}
        deploymentStartTime={Date.now() - 3600 * 1000}
      />
    </MockProviders>
  )

  await waitFor(() => {
    expect(screen.getByTitle('cancelled')).toBeInTheDocument()
    expect(screen.getByText(/^Cancelled\b/)).toBeInTheDocument()
    expect(screen.queryByText(/^Sent /i)).not.toBeInTheDocument()
  })
})

test('parses legacy sched YYYYMMDD}T timestamp for backwards compatibility', async () => {
  // Simulate an event stored before the makeCommand } fix was deployed.
  const legacyStamp = '20991231}T2359'
  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: `sched ${legacyStamp} "load Science/profile_station.tl;run"`,
              unixTime: Date.now() - 5 * 1000,
              eventId: 702,
              eventType: 'run',
              text: null,
              note: null,
              user: 'test-engineer',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  // The row should still display "Sent and Queued for … UTC" despite the
  // legacy }T — same locale-independent assertion used for the clean timestamp.
  await waitFor(() => {
    expect(screen.getByText(/Sent and Queued for .+ UTC/)).toBeInTheDocument()
  })
})

test('does not promote a prior-run command as running when the current mission has no matching command in loaded events', async () => {
  // Regression for #881: incorrect matching logic in Schedule row.
  //
  // When a mission (e.g. sci2_i2map_deep) has been run many times, older
  // missionStarted events fall off the 50-entry useMissionStartedEvent window.
  // The orphaned prior-run command events remain TBD at the time
  // matchingMissionIndex runs (the TBD→completed promotion is AFTER it), so
  // the most-recently-sent orphan could displace the current run's command —
  // or be promoted as running when no current-run command exists in the loaded
  // events — showing the wrong Operator, Event ID, and payload in the modal.
  //
  // The fix adds a reference-time window guard: only commands sent within
  // SATELLITE_DELAY_WINDOW_MS (30 min) before the current mission started are
  // eligible candidates. Prior-run commands are filtered out and the running
  // row falls back to synthetic injection, which at least shows correct timing.
  const currentMissionStart = Date.now() - 60 * 60 * 1000 // started 1 hour ago

  server.use(
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            // Two prior-run commands whose missionStarted events are outside
            // the 50-entry timeline window (not in missionStartedResponse).
            // Both are TBD after the first enrichment pass.
            {
              data: 'load Science/sci2_i2map_deep.tl;run',
              unixTime: Date.now() - 2 * 60 * 60 * 1000, // sent 2h ago
              eventId: 101,
              eventType: 'run',
              text: null,
              note: null,
              user: 'old-operator',
            },
            {
              data: 'load Science/sci2_i2map_deep.tl;run',
              unixTime: Date.now() - 3 * 60 * 60 * 1000, // sent 3h ago
              eventId: 102,
              eventType: 'run',
              text: null,
              note: null,
              user: 'old-operator',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              eventId: 201,
              eventType: 'missionStarted',
              vehicleName: 'example',
              unixTime: currentMissionStart,
              isoTime: new Date(currentMissionStart).toISOString(),
              fix: { latitude: 0, longitude: 0 },
              state: 1,
              dataLen: 0,
              refId: 0,
              index: 0,
              component: '',
              text: 'Started mission sci2_i2map_deep',
            },
          ],
        })
      )
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  // Running row must be present (synthetic injection takes over).
  await waitFor(() => {
    expect(screen.getByText(/Ended:\s*TBD/i)).toBeInTheDocument()
  })

  // With the fix, matchingMissionIndex returns -1 for the prior-run commands
  // (they are outside the satellite delay window) → synthetic injection creates
  // the running row with no user → name falls back to 'Unknown'.
  // With the bug, the prior-run command is promoted as running and
  // its user 'old-operator' appears as the running row's operator instead.
  expect(screen.getByText('Unknown')).toBeInTheDocument()
})

// Shared fixture for the two ACK-gated redirect tests below. The /events
// handler is param-aware: only the comms query (eventTypes includes sbdSend)
// receives the sat delivery chain. allLogsResponse only gets the command event,
// which avoids extra 'Unknown' history rows from sbdSend/sbdReceipt/sbdReceive
// being mapped into the missions list.
//
// Satellite delivery chain used by both tests:
//   command (eventId 101, note: 'via: sat,')
//     → sbdSend  (eventId 501, refId 101, mtmsn 2001)
//     → sbdReceipt (name '501', mtmsn 2001)          ← links send to receive
//     → sbdReceive (mtmsn 2001, isoTime = ackTime)   ← vehicle ACK at shore
//
// determineCommandStatus follows this chain and returns:
//   status: 'ack', commsIsoTime: sbdReceive.isoTime
// so ackedTimeMap.get(101) === ackTime (ms).
const makeAckChainHandler = (ackTime: number) =>
  rest.get('/events', (req, res, ctx) => {
    const isCommsQuery =
      req.url.searchParams.get('eventTypes')?.includes('sbdSend') ?? false
    return res(
      ctx.status(200),
      ctx.json({
        result: [
          {
            data: 'load Science/keepstation.tl;run',
            unixTime: Date.now() - 90 * 60 * 1000,
            eventId: 101,
            eventType: 'run',
            text: null,
            // 'via: sat,' triggers the sat-delivery path in determineCommandStatus
            // instead of the via === undefined cell-comms shortcut.
            note: 'via: sat,',
            user: 'correct-operator',
          },
          ...(isCommsQuery
            ? [
                {
                  eventType: 'sbdSend',
                  eventId: 501,
                  refId: 101,
                  unixTime: Date.now() - 90 * 60 * 1000,
                  isoTime: new Date(Date.now() - 90 * 60 * 1000).toISOString(),
                  state: 1,
                  mtmsn: 2001,
                },
                {
                  eventType: 'sbdReceipt',
                  eventId: 502,
                  // name digits are matched against sbdSend.eventId (501)
                  name: '501',
                  mtmsn: 2001,
                },
                {
                  eventType: 'sbdReceive',
                  eventId: 503,
                  mtmsn: 2001,
                  momsn: 3001,
                  isoTime: new Date(ackTime).toISOString(),
                },
              ]
            : []),
        ],
      })
    )
  })

const makeKeeperMissionStartedHandler = (
  oldMissionStart: number,
  newMissionStart: number
) =>
  rest.get('/events/mission-started', (_req, res, ctx) =>
    res(
      ctx.status(200),
      ctx.json({
        result: [
          {
            eventId: 301,
            eventType: 'missionStarted',
            vehicleName: 'example',
            unixTime: newMissionStart,
            isoTime: new Date(newMissionStart).toISOString(),
            fix: { latitude: 0, longitude: 0 },
            state: 1,
            dataLen: 0,
            refId: 0,
            index: 0,
            component: '',
            text: 'Started mission keepstation',
          },
          {
            eventId: 201,
            eventType: 'missionStarted',
            vehicleName: 'example',
            unixTime: oldMissionStart,
            isoTime: new Date(oldMissionStart).toISOString(),
            fix: { latitude: 0, longitude: 0 },
            state: 1,
            dataLen: 0,
            refId: 0,
            index: 0,
            component: '',
            text: 'Started mission keepstation',
          },
        ],
      })
    )
  )

test('satellite-delayed sched-asap command matches the new run when its ACK arrived after the old run ended', async () => {
  // Regression for PR #889 (Brian Kieft's direction): the enrichment redirect
  // is now gated on the vehicle ACK receipt time. If the ACK arrived at shore
  // AFTER the old run ended, the command belongs to the new run.
  //
  // The ACK path exercised here is the full satellite delivery chain:
  // sbdSend → sbdReceipt → sbdReceive. determineCommandStatus returns
  // status: 'ack' with commsIsoTime = sbdReceive.isoTime, which ackedTimeMap
  // stores as the vehicle receipt timestamp.
  const oldMissionStart = Date.now() - 2 * 60 * 60 * 1000 // started 2h ago
  const newMissionStart = Date.now() - 40 * 60 * 1000 // started 40min ago — old run ended here
  // ACK arrived 5 min after the new mission started (after old run ended)
  const ackArrivalTime = Date.now() - 35 * 60 * 1000

  server.use(
    makeAckChainHandler(ackArrivalTime),
    makeKeeperMissionStartedHandler(oldMissionStart, newMissionStart)
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  // ackArrivalTime (T-35min) >= inInterval.endedAt (newMissionStart, T-40min)
  // → confirmedSatelliteDelayed = true → redirect to new run → correct operator.
  await waitFor(() => {
    expect(screen.getByText('correct-operator')).toBeInTheDocument()
  })
  // The running row must show the correct operator, not a synthetic injection
  // ('Unknown'). Without the ACK gate this test would still pass because the
  // unbounded redirect fires unconditionally — the negative test below proves
  // the gate is necessary.
  expect(screen.queryByText('Unknown')).not.toBeInTheDocument()
})

test('satellite-delayed sched-asap redirect does not fire when ACK arrived before the old run ended', async () => {
  // Negative case for the ACK gate: if the ACK arrived while the old run was
  // still active, the command was executed during that run — do not redirect
  // it to the new run. Without this gate, the unbounded redirect would
  // incorrectly attribute any command inside the completed interval to the
  // next run.
  const oldMissionStart = Date.now() - 2 * 60 * 60 * 1000
  const newMissionStart = Date.now() - 40 * 60 * 1000 // old run ended here
  // ACK arrived 5 min BEFORE the old run ended — vehicle received the command
  // while the old mission was still active.
  const ackArrivalTime = Date.now() - 45 * 60 * 1000

  server.use(
    makeAckChainHandler(ackArrivalTime),
    makeKeeperMissionStartedHandler(oldMissionStart, newMissionStart)
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  // ackArrivalTime (T-45min) < inInterval.endedAt (newMissionStart, T-40min)
  // → confirmedSatelliteDelayed = false → no redirect → command stays with
  // the completed old interval → selection loop skips it → synthetic injection.
  await waitFor(() => {
    expect(screen.getByText(/Ended:\s*TBD/i)).toBeInTheDocument()
  })
  expect(screen.getByText('Unknown')).toBeInTheDocument()
})

test('pending row shows mission ID from getScript before vehicle telemetry arrives', async () => {
  // profile_station_vt.tl declares mission ID "profile_station". The pending
  // row should display "profile_station" immediately — not the filename-derived
  // "profile_station_vt" — because getScript resolves the ID at queue time.
  // getScript is gated on a session token, so hydrate auth via /user/token.
  server.use(
    rest.get('/user/token', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json(mockAuthResponse))
    ),
    rest.get('/events', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              data: 'load Science/profile_station_vt.tl;set profile_station.MissionTimeout 12 h;run',
              unixTime: Date.now() - 30 * 1000,
              eventId: 501,
              eventType: 'run',
              text: null,
              note: null,
              user: 'test-operator',
            },
          ],
        })
      )
    ),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(ctx.status(200), ctx.json({ result: [] }))
    ),
    rest.get('/commands/script', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({ result: { id: 'profile_station', scriptArgs: [] } })
      )
    )
  )

  render(
    <MockProviders
      queryClient={new QueryClient()}
      testToken={mockAuthResponse.result.token}
    >
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  await waitFor(() => {
    expect(screen.getByText('profile_station')).toBeInTheDocument()
  })
  expect(screen.queryByText('profile_station_vt')).not.toBeInTheDocument()
})

test('promotes pending in-flight sat send to running instead of injecting a synthetic row', async () => {
  // The command was sent via satellite, is still in-flight (commsStatus 'sent'),
  // and was held as 'pending' by enrichment. Without the fix, matchingMissionIndex
  // skips pending items and a synthetic running row is injected alongside the
  // pending row — two rows for the same mission.
  const sentTime = Date.now() - 10 * 60 * 1000 // 10 min ago — within the 30 min window
  const missionStartedTime = Date.now() - 5 * 60 * 1000 // 5 min ago

  server.use(
    rest.get('/events', (req, res, ctx) => {
      // Single param-aware handler: branch on eventTypes so each query gets the
      // right data. The comms query includes sbdSend; the history query does not.
      const eventTypes = req.url.searchParams.get('eventTypes') ?? ''
      const isNoteQuery = eventTypes === 'note'
      const isCommsQuery = eventTypes.includes('sbdSend')
      const runEvent = {
        data: 'load Science/profile_station.tl;set profile_station.MissionTimeout 12 h;run',
        unixTime: sentTime,
        eventId: 101,
        eventType: 'run',
        text: null,
        note: null,
        user: 'operator',
      }
      const sbdSendEvent = {
        eventId: 301,
        eventType: 'sbdSend',
        unixTime: sentTime,
        state: 0,
        mtmsn: 0,
        dataLen: 0,
        refId: 101,
        index: 0,
        component: '',
        vehicleName: 'example',
        isoTime: new Date(sentTime).toISOString(),
        fix: { latitude: 0, longitude: 0 },
        text: null,
      }
      return res(
        ctx.status(200),
        ctx.json({
          result: isNoteQuery
            ? []
            : isCommsQuery
            ? [runEvent, sbdSendEvent]
            : [runEvent],
        })
      )
    }),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              eventId: 201,
              eventType: 'missionStarted',
              vehicleName: 'example',
              unixTime: missionStartedTime,
              isoTime: new Date(missionStartedTime).toISOString(),
              fix: { latitude: 0, longitude: 0 },
              state: 1,
              dataLen: 0,
              refId: 0,
              index: 0,
              component: '',
              text: 'Started mission profile_station',
            },
          ],
        })
      )
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection {...props} currentDeploymentId={1} />
    </MockProviders>
  )

  // The original command row should be promoted to running — exactly one running row.
  await waitFor(() => {
    expect(screen.getByText(/Ended:\s*TBD/i)).toBeInTheDocument()
  })

  // Operator name should come from the original event, not "Unknown" from a synthetic row.
  expect(screen.queryByText('Unknown')).not.toBeInTheDocument()
})

test('promotes an after-mission directive via CommandExec logImportant burst', async () => {
  // Scenario: an "after mission" keepstation directive was queued while the
  // previous mission was running (no scheduled time). matchingMissionIndex,
  // sourceEventIdx, and inFlightPendingIdx all miss it. The CommandExec
  // logImportant burst provides the match.
  //
  // Also validates path normalization: the directive data has the full path
  // "Transport/keepstation.tl" and the CommandExec burst has
  // "./Missions/Transport/keepstation.tl" — both must normalize to
  // "transport/keepstation" for missionKeysMatch to succeed.
  const deploymentStart = Date.now() - 2 * 60 * 60 * 1000 // 2h ago
  const sentTime = Date.now() - 90 * 60 * 1000 // 90 min ago — during previous mission
  const missionStartedTime = Date.now() - 10 * 60 * 1000 // 10 min ago

  server.use(
    rest.get('/events', (req, res, ctx) => {
      const eventTypes = req.url.searchParams.get('eventTypes') ?? ''
      const isNoteQuery = eventTypes === 'note'
      const isCommsQuery = eventTypes.includes('sbdSend')
      const isLogImportantQuery = eventTypes === 'logImportant'
      // For the logImportant query, the useEvents hook recursive backfill makes
      // a second request with `to` set just before the oldest burst event.
      // Return empty for that backfill page so the loop terminates cleanly.
      const toParam = parseInt(req.url.searchParams.get('to') ?? '0', 10)
      const burstWindowStart = missionStartedTime - 10 * 1000
      if (isLogImportantQuery && toParam < burstWindowStart) {
        return res(ctx.status(200), ctx.json({ result: [] }))
      }

      const afterMissionDirective = {
        data: 'load Transport/keepstation.tl;set keepstation.MissionTimeout 1 h;run',
        unixTime: sentTime,
        eventId: 501,
        eventType: 'run',
        text: null,
        note: null,
        user: 'Monique Messié',
      }
      // Burst in newest-first order (ascending:'n') — run, set params, load.
      const commandExecBurst = [
        {
          eventId: 603,
          eventType: 'logImportant',
          unixTime: missionStartedTime - 3000,
          text: 'got command run',
          component: 'CommandExec',
          note: null,
          user: null,
        },
        {
          eventId: 602,
          eventType: 'logImportant',
          unixTime: missionStartedTime - 4000,
          // Directive says "1 h"; burst says "1 hour" — normalizer aligns them.
          text: 'got command set keepstation.MissionTimeout 1 hour',
          component: 'CommandExec',
          note: null,
          user: null,
        },
        {
          eventId: 601,
          eventType: 'logImportant',
          unixTime: missionStartedTime - 5000,
          text: 'got command load ./Missions/Transport/keepstation.tl',
          component: 'CommandExec',
          note: null,
          user: null,
        },
      ]

      return res(
        ctx.status(200),
        ctx.json({
          result: isNoteQuery
            ? []
            : isCommsQuery
            ? []
            : isLogImportantQuery
            ? commandExecBurst
            : [afterMissionDirective],
        })
      )
    }),
    rest.get('/events/mission-started', (_req, res, ctx) =>
      res(
        ctx.status(200),
        ctx.json({
          result: [
            {
              eventId: 701,
              eventType: 'missionStarted',
              vehicleName: 'example',
              unixTime: missionStartedTime,
              isoTime: new Date(missionStartedTime).toISOString(),
              fix: { latitude: 0, longitude: 0 },
              state: 1,
              dataLen: 0,
              refId: 0,
              index: 0,
              component: '',
              text: 'Started mission keepstation',
            },
          ],
        })
      )
    )
  )

  render(
    <MockProviders queryClient={new QueryClient()}>
      <ScheduleSection
        {...props}
        currentDeploymentId={1}
        deploymentStartTime={deploymentStart}
      />
    </MockProviders>
  )

  // Poll until commandExec data has loaded and the directive is promoted.
  // (A synthetic "Unknown" row may appear briefly before the query resolves.)
  await waitFor(() => {
    expect(screen.getByText(/Ended:\s*TBD/i)).toBeInTheDocument()
    expect(screen.queryByText('Unknown')).not.toBeInTheDocument()
    expect(screen.getByText('Monique Messié')).toBeInTheDocument()
  })
})
