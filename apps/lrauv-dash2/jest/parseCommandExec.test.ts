import {
  parseCommandExecLoad,
  parseDirectiveParams,
  scoreDirectiveMatch,
} from '../lib/parseCommandExec'

describe('parseCommandExecLoad', () => {
  // useEvents returns ascending:'n' (newest first): run → set params → load
  const keepstationTexts = [
    'Running',
    'got command run',
    'got command set keepstation.Longitude -121.847 degree',
    'got command set keepstation.Latitude 36.797 degree',
    'got command set keepstation.NeedCommsTime 30 minute',
    'got command set keepstation.MissionTimeout 2 hour',
    'Loaded ./Missions/Transport/keepstation.tl id=keepstation',
    'got command load ./Missions/Transport/keepstation.tl',
  ]

  it('parses mission path and parameters', () => {
    const result = parseCommandExecLoad(keepstationTexts)
    expect(result).not.toBeNull()
    expect(result?.missionPath).toBe('Transport/keepstation.tl')
    expect(result?.params.get('missiontimeout')).toBe('2 hour')
    expect(result?.params.get('needcommstime')).toBe('30 minute')
    expect(result?.params.get('latitude')).toBe('36.797 degree')
    expect(result?.params.get('longitude')).toBe('-121.847 degree')
  })

  it('returns null when no load event is present', () => {
    expect(parseCommandExecLoad(['got command run', 'Running'])).toBeNull()
  })

  it('handles load path without ./Missions/ prefix', () => {
    const result = parseCommandExecLoad([
      'got command run',
      'got command load Transport/keepstation.tl',
    ])
    expect(result?.missionPath).toBe('Transport/keepstation.tl')
  })

  it('returns null when load has no matching run (aborted load)', () => {
    expect(
      parseCommandExecLoad([
        'got command load ./Missions/Transport/keepstation.tl',
      ])
    ).toBeNull()
  })

  it('uses the most recent load line when an abort happened (newest-first API order)', () => {
    // useEvents returns ascending:'n' (newest first).
    // Abort: oldmission loaded first (chronologically), keepstation loaded second.
    // In newest-first order: run → set → keepstation load → oldmission load.
    const texts = [
      'got command run', // newest
      'got command set keepstation.MissionTimeout 1 hour', // between load and run
      'got command load ./Missions/Transport/keepstation.tl', // real load
      'got command load ./Missions/Transport/oldmission.tl', // oldest (aborted)
    ]
    const result = parseCommandExecLoad(texts)
    expect(result?.missionPath).toBe('Transport/keepstation.tl')
    expect(result?.params.get('missiontimeout')).toBe('1 hour')
  })

  it('does not include set params from before the chosen load (aborted mission params)', () => {
    // Set params before the keepstation load belong to the aborted oldmission.
    const texts = [
      'got command run',
      'got command set keepstation.MissionTimeout 1 hour', // keepstation param
      'got command load ./Missions/Transport/keepstation.tl',
      'got command set oldmission.SomeParam 99 meter', // aborted mission param — must be excluded
      'got command load ./Missions/Transport/oldmission.tl',
    ]
    const result = parseCommandExecLoad(texts)
    expect(result?.missionPath).toBe('Transport/keepstation.tl')
    expect(result?.params.get('missiontimeout')).toBe('1 hour')
    expect(result?.params.has('someparam')).toBe(false)
  })
})

describe('parseDirectiveParams', () => {
  it('extracts set params from a semicolon-delimited directive', () => {
    const data =
      'load Transport/keepstation.tl;set keepstation.MissionTimeout 2 h;set keepstation.NeedCommsTime 30 min;set keepstation.Latitude 36.797 degree;set keepstation.Longitude -121.847 degree;run'
    const params = parseDirectiveParams(data)
    expect(params.get('missiontimeout')).toBe('2 hour')
    expect(params.get('needcommstime')).toBe('30 minute')
    expect(params.get('latitude')).toBe('36.797 degree')
    expect(params.get('longitude')).toBe('-121.847 degree')
  })

  it('returns empty map for a plain run directive', () => {
    expect(parseDirectiveParams('load Default;run').size).toBe(0)
  })

  it('extracts params from multi-SBD chunked cell-comms form', () => {
    // Chunked cell delivery wraps the payload in quotes and appends a chunk suffix.
    const data =
      'sched 20250616T0415 "load Science/sci2_circle_hotspot.tl;set sci2_circle_hotspot.MissionTimeout 24 h;run" 41tnk 1 6'
    const params = parseDirectiveParams(data)
    expect(params.get('missiontimeout')).toBe('24 hour')
  })
})

describe('normalizeValue — plural unit forms', () => {
  it('matches "2 hours" in a burst against "2 h" in a directive', () => {
    const burst = parseCommandExecLoad([
      'got command run',
      'got command set keepstation.MissionTimeout 2 hours',
      'got command load ./Missions/Transport/keepstation.tl',
    ])!
    const directive =
      'load Transport/keepstation.tl;set keepstation.MissionTimeout 2 h;run'
    expect(scoreDirectiveMatch(directive, burst)).toBeGreaterThan(0)
  })

  it('matches "30 minutes" in a burst against "30 min" in a directive', () => {
    const burst = parseCommandExecLoad([
      'got command run',
      'got command set keepstation.NeedCommsTime 30 minutes',
      'got command load ./Missions/Transport/keepstation.tl',
    ])!
    const directive =
      'load Transport/keepstation.tl;set keepstation.NeedCommsTime 30 min;run'
    expect(scoreDirectiveMatch(directive, burst)).toBeGreaterThan(0)
  })
})

describe('scoreDirectiveMatch — contradiction rule', () => {
  // Burst in newest-first order (as returned by ascending:'n')
  const commandExec = parseCommandExecLoad([
    'got command run',
    'got command set keepstation.Longitude -121.847 degree',
    'got command set keepstation.Latitude 36.797 degree',
    'got command set keepstation.NeedCommsTime 30 minute',
    'got command set keepstation.MissionTimeout 2 hour',
    'got command load ./Missions/Transport/keepstation.tl',
  ])!

  it('scores the number of directive params that agree with the burst', () => {
    const data =
      'load Transport/keepstation.tl;set keepstation.MissionTimeout 2 h;set keepstation.NeedCommsTime 30 min;set keepstation.Latitude 36.797 degree;set keepstation.Longitude -121.847 degree;run'
    expect(scoreDirectiveMatch(data, commandExec)).toBe(4)
  })

  it('returns 0 when a shared param contradicts — rejects directive entirely', () => {
    // Directive has correct MissionTimeout but WRONG Latitude
    const data =
      'load Transport/keepstation.tl;set keepstation.MissionTimeout 2 h;set keepstation.Latitude 37.000 degree;run'
    expect(scoreDirectiveMatch(data, commandExec)).toBe(0)
  })

  it('allows partial directive — burst has extra params from standalone updates', () => {
    // Operator only set MissionTimeout; a standalone `set keepstation.Latitude`
    // was sent separately and appears in the burst. The directive should still
    // match (Latitude is in burst but not directive → neutral, not a contradiction).
    const data =
      'load Transport/keepstation.tl;set keepstation.MissionTimeout 2 h;run'
    expect(scoreDirectiveMatch(data, commandExec)).toBe(1)
  })

  it('returns 0 for a directive with wrong values on all shared params', () => {
    const data =
      'load Transport/keepstation.tl;set keepstation.Latitude 37.000 degree;set keepstation.Longitude -122.000 degree;run'
    expect(scoreDirectiveMatch(data, commandExec)).toBe(0)
  })

  it('returns 0 for empty data', () => {
    expect(scoreDirectiveMatch('', commandExec)).toBe(0)
  })

  it('returns 1 for a bare directive when the burst has params', () => {
    // Operator sent load;run with no set lines — nothing to contradict in the
    // burst, so the directive is consistent with any burst on the same path.
    expect(
      scoreDirectiveMatch('load Transport/keepstation.tl;run', commandExec)
    ).toBe(1)
  })

  it('returns 1 when both burst and directive are bare (no params on either side)', () => {
    const noParamBurst = parseCommandExecLoad([
      'got command run',
      'got command load ./Missions/Transport/keepstation.tl',
    ])!
    expect(
      scoreDirectiveMatch('load Transport/keepstation.tl;run', noParamBurst)
    ).toBe(1)
  })

  it('correctly ranks two directives — higher score when more params agree', () => {
    const fullMatch =
      'load Transport/keepstation.tl;set keepstation.MissionTimeout 2 h;set keepstation.Latitude 36.797 degree;run'
    const partialMatch =
      'load Transport/keepstation.tl;set keepstation.MissionTimeout 2 h;run'
    expect(scoreDirectiveMatch(fullMatch, commandExec)).toBeGreaterThan(
      scoreDirectiveMatch(partialMatch, commandExec)
    )
  })

  it('returns 0 when directive params have no overlap with burst (no shared params)', () => {
    // Directive sets a param the burst doesn't mention — no evidence of a match.
    const data = 'load Transport/keepstation.tl;set keepstation.Speed 1 m/s;run'
    // 'speed' not in burst → neutral → score stays 0
    expect(scoreDirectiveMatch(data, commandExec)).toBe(0)
  })
})
