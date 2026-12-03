import { useCallback, useEffect, useMemo, useState, useRef } from 'react'
import {
  MissionModalView,
  MissionModalViewProps,
  ParameterProps,
  useManagedWaypoints,
  WaypointTableProps,
} from '@mbari/react-ui'
import { capitalize, makeOrdinal } from '@mbari/utils'
import {
  useUnits,
  useStations,
  useSbdOutgoingAlternativeAddresses,
  useCreateCommand,
  useSiteConfig,
  useTethysApiContext,
  getPreview,
  countPreviewSbdChunks,
} from '@mbari/api-client'
import { useMissionData } from '../lib/useMissionData'
import { useRouter } from 'next/router'
import { makeMissionCommand } from '../lib/makeCommand'
import toast from 'react-hot-toast'
import useGlobalDrawerState from '../lib/useGlobalDrawerState'
import useGlobalModalId from '../lib/useGlobalModalId'
import { useParameterOverrides } from '../lib/useParameterOverrides'
import { useWaypointCalculations } from '../lib/useWaypointCalculations'
import { useInsertTempMission } from '../lib/useInsertTempMission'

export interface MissionModalProps {
  onClose: () => void
  className?: string
  style?: React.CSSProperties
}

const onFocusWaypoint: WaypointTableProps['onFocusWaypoint'] = (index) => {
  console.log(index)
}

const extractNum = (v: string | undefined) => v?.match(/-?\d+(?:\.\d+)?/)?.[0]

const MissionModal: React.FC<MissionModalProps> = ({
  onClose: handleClose,
}) => {
  const { globalModalId } = useGlobalModalId()
  // Global waypoints
  const { handleWaypointsUpdate, updatedWaypoints } = useManagedWaypoints()
  const onClose = useCallback(() => {
    handleWaypointsUpdate([])
    handleClose?.()
  }, [handleClose, handleWaypointsUpdate])

  const { estDistance } = useWaypointCalculations(updatedWaypoints)

  // Query param state
  const router = useRouter()
  const { drawerOpen, setDrawerOpen } = useGlobalDrawerState()
  const params = (router.query?.deployment ?? []) as string[]
  const vehicleName = params[0]

  // Network supplied data
  const { data: vehicleInfo } = useSiteConfig()
  const vehicles = vehicleInfo?.vehicleNames ?? []
  const { data: alternativeAddresses } = useSbdOutgoingAlternativeAddresses({})
  const { data: unitsData } = useUnits()

  const { mutate: createCommand, isLoading: sendingCommand } =
    useCreateCommand()
  const { axiosInstance, token } = useTethysApiContext()

  useEffect(() => {
    if (drawerOpen) {
      setDrawerOpen(false)
    }
  })

  const [selectedMission, setSelectedMission] = useState<string | undefined>(
    undefined
  )
  const [selectedMissionCategory, setSelectedMissionCategory] = useState<
    string | undefined
  >('Recent Runs')

  const [showAllVehicleMissions, setShowAllVehicleMissions] = useState(false)

  const {
    recentRuns,
    allMissions: missions,
    selectedMissionData,
    isRecentRunsLoading: recentRunsLoading,
    isFrequentRunsLoading: frequentRunsLoading,
    isMissionListLoading,
    missionCategories,
  } = useMissionData({ vehicleName, selectedMission, showAllVehicleMissions })

  // Insert temporary mission entry if rerunning from schedule history
  const missionsWithTemporaryEntry = useInsertTempMission({
    globalModalMeta: globalModalId?.meta,
    missions,
    recentRuns,
    selectedMissionData,
    vehicleName,
  })

  // Track if we've already auto-selected to prevent re-selecting when user changes selection
  const hasAutoSelectedRef = useRef(false)

  // Controls which step MissionModalView opens on.
  // Stays at 0 (Mission selection) until a mission is auto-selected, then
  // advances past the Mission step once mission data confirms the correct step.
  const [currentStepIndex, setCurrentStepIndex] = useState(0)
  // Set when auto-select picks a mission; cleared once the step advance fires.
  const pendingAutoAdvanceRef = useRef(false)

  // Auto-select mission from globalModalId meta if provided (only once on initial load)
  useEffect(() => {
    const missionPath = globalModalId?.meta?.mission
    const eventData = globalModalId?.meta?.eventData

    // Gate on all three data sources. Returning early (without touching the ref)
    // lets the effect retry naturally when any loading flag flips to false —
    // including isMissionListLoading which covers template missions that load
    // separately from recent/frequent runs.
    if (recentRunsLoading || frequentRunsLoading || isMissionListLoading) return

    if (
      missionPath &&
      missionsWithTemporaryEntry &&
      missionsWithTemporaryEntry.length > 0 &&
      !hasAutoSelectedRef.current
    ) {
      // Find mission by id (temporary re-run entries) or missionPath (recent runs)
      const matchingMission = missionsWithTemporaryEntry.find(
        (m) => m.id === missionPath || m.missionPath === missionPath
      )

      if (matchingMission) {
        // Only apply if still on Mission step and no manual pick has been made.
        // Ref is set inside so a delayed load doesn't fire after the operator has moved on.
        if (currentStepIndex === 0 && !selectedMission) {
          hasAutoSelectedRef.current = true
          pendingAutoAdvanceRef.current = true
          setSelectedMission(matchingMission.id)
          // Don't set the step here — wait for selectedMissionData to load so
          // we can skip Waypoints for missions that don't take them (see effect below).
          if (eventData) {
            setSelectedMissionCategory('Recent Runs')
          } else if (matchingMission.recentRun) {
            setSelectedMissionCategory('Recent Runs')
          } else if (matchingMission.frequentRun) {
            setSelectedMissionCategory('Frequent Runs')
          } else if (matchingMission.category) {
            const categoryId = missionCategories.find(
              (c) =>
                c.name === matchingMission.category ||
                c.id === matchingMission.category
            )?.id
            if (categoryId) {
              setSelectedMissionCategory(categoryId)
            }
          }
        }
      }
    }
  }, [
    globalModalId?.id,
    globalModalId?.meta?.mission,
    globalModalId?.meta?.eventData,
    missionsWithTemporaryEntry,
    missionCategories,
    recentRunsLoading,
    frequentRunsLoading,
    isMissionListLoading,
    currentStepIndex,
    selectedMission,
  ])

  // Missions with parameter/waypoint overrides that should be applied.
  // Includes both recent runs (including temporary rerun entries) and frequent runs.
  const runsWithOverrides = missionsWithTemporaryEntry.filter(
    (m) => m.recentRun || m.frequentRun
  )

  const {
    parameters,
    safetyParams,
    commsParams,
    parametersWithOverrides,
    commsParamsWithOverrides,
    safetyParamsWithOverrides,
  } = useParameterOverrides({
    selectedMissionData,
    selectedMission,
    selectedMissionCategory,
    runsWithOverrides,
  })

  const handleSelectMission = (id?: string | null) => {
    // Cancel any pending auto-advance if the operator picks a mission manually.
    pendingAutoAdvanceRef.current = false
    setSelectedMission(id ?? undefined)
  }

  const handleSelectMissionCategory = (category?: string) => {
    if (selectedMissionCategory !== category) {
      setSelectedMission(undefined)
      setSelectedMissionCategory(category)
    }
  }

  const waypoints: WaypointTableProps['waypoints'] =
    selectedMissionData?.latLonNamePairs?.map(({ latName, lonName }, index) => {
      const latArg = selectedMissionData.scriptArgs.find(
        (arg) => arg.name === latName
      )
      const lonArg = selectedMissionData.scriptArgs.find(
        (arg) => arg.name === lonName
      )

      let latValue: string | undefined = latArg?.value
      let lonValue: string | undefined = lonArg?.value

      // Use waypoint overrides from the selected mission for recent and frequent runs.
      if (
        (selectedMissionCategory === 'Recent Runs' ||
          selectedMissionCategory === 'Frequent Runs') &&
        selectedMission
      ) {
        const selectedRun = missionsWithTemporaryEntry.find(
          (run) =>
            run.id === selectedMission &&
            ((selectedMissionCategory === 'Recent Runs' && run.recentRun) ||
              (selectedMissionCategory === 'Frequent Runs' && run.frequentRun))
        ) as any

        if (selectedRun?.waypointOverrides?.length) {
          const latOverride = selectedRun.waypointOverrides.find(
            (o: { name: string; value: string }) => o.name === latName
          )
          const lonOverride = selectedRun.waypointOverrides.find(
            (o: { name: string; value: string }) => o.name === lonName
          )

          const latNum = extractNum(latOverride?.value)
          const lonNum = extractNum(lonOverride?.value)

          if (latNum) latValue = latNum
          if (lonNum) lonValue = lonNum
        }
      }

      return {
        latName,
        lonName,
        lat: latValue,
        lon: lonValue,
        description:
          latArg?.description ??
          `Latitude of ${makeOrdinal(index + 1)} waypoint. If NaN, waypoint
        will be skipped/Longitude of ${makeOrdinal(index + 1)} waypoint.`,
      }
    }) ?? []

  // Advance past the Mission step once selectedMissionData is available after
  // auto-select. Mirrors the skip chain in useMissionModalSteps.handleNext:
  // skip Waypoints if empty, then Parameters if empty, then Safety & Comms
  // if both empty. Guard on step 0 so a slow script load cannot jump the
  // operator backward if they already clicked Next.
  useEffect(() => {
    if (!pendingAutoAdvanceRef.current || !selectedMissionData) return
    if (currentStepIndex !== 0) {
      pendingAutoAdvanceRef.current = false
      return
    }
    pendingAutoAdvanceRef.current = false
    let nextStep = 1
    if (waypoints.length === 0) nextStep = 2
    if (nextStep === 2 && parameters.length === 0) nextStep = 3
    if (nextStep === 3 && safetyParams.length === 0 && commsParams.length === 0)
      nextStep = 4
    setCurrentStepIndex(nextStep)
  }, [
    selectedMissionData,
    waypoints,
    parameters,
    safetyParams,
    commsParams,
    currentStepIndex,
  ])

  const { data: stationsData } = useStations({ enabled: waypoints.length > 0 })
  // GeoJSON coordinates are in [lon, lat] order
  const stations: WaypointTableProps['stations'] =
    stationsData?.map(({ name, geojson }) => ({
      name,
      lat: `${geojson.geometry.coordinates[1]}`,
      lon: `${geojson.geometry.coordinates[0]}`,
    })) ?? []

  const [previewText, setPreviewText] = useState<string | undefined>()
  const [previewSbdCount, setPreviewSbdCount] = useState<number | undefined>()
  // Ignore stale getPreview responses when Confirm is clicked again before the
  // previous preview request finishes (vehicle / mission / overrides changed).
  const previewRequestIdRef = useRef(0)

  const handleSchedule: MissionModalViewProps['onSchedule'] = async ({
    confirmedVehicle,
    parameterOverrides,
    selectedMissionId,
    scheduleMethod,
    specifiedTime,
    alternateAddress,
    notes,
    preview,
    commType,
    timeout,
  }) => {
    const missionPathForCommand =
      missionsWithTemporaryEntry.find((m) => m.id === selectedMissionId)
        ?.missionPath ?? (selectedMissionId as string)

    const {
      commandText: formattedCommandText,
      schedDate,
      previewSbd,
    } = makeMissionCommand({
      mission: missionPathForCommand,
      missionId: selectedMissionData?.id,
      parameterOverrides,
      scheduleMethod,
      specifiedLocalTime: specifiedTime ?? undefined,
      units: unitsData,
    })

    setPreviewText(previewSbd)

    if (preview) {
      // Ask the backend how many SBD fragments this payload becomes (#797).
      setPreviewSbdCount(undefined)
      const vehicle = (confirmedVehicle ?? vehicleName ?? '').toLowerCase()
      if (vehicle && formattedCommandText) {
        const requestId = ++previewRequestIdRef.current
        try {
          const previewResponse = await getPreview(
            {
              vehicle,
              commandText: formattedCommandText,
              schedDate: schedDate || undefined,
            },
            {
              instance: axiosInstance,
              headers: token ? { Authorization: `Bearer ${token}` } : undefined,
            }
          )
          if (requestId !== previewRequestIdRef.current) return
          setPreviewSbdCount(countPreviewSbdChunks(previewResponse))
        } catch {
          // Preview is informational only — keep Review usable without a count.
          if (requestId !== previewRequestIdRef.current) return
          setPreviewSbdCount(undefined)
        }
      }
      return
    }

    createCommand(
      {
        vehicle: confirmedVehicle?.toLowerCase() ?? '',
        commandNote: notes ?? '',
        runCommand: 'y',
        schedDate,
        destinationAddress: alternateAddress ?? undefined,
        commandText: formattedCommandText ?? '',
        via: commType,
        timeout,
      },
      {
        onSuccess: () => {
          toast.success('Mission sent')
          onClose()
        },
        onError: (error) => {
          const message = error instanceof Error ? error.message : String(error)
          toast.error(`Error sending command: ${message}`)
        },
      }
    )
  }

  return (
    <MissionModalView
      style={{
        height: 'calc(100vh - 6rem)',
      }}
      alternativeAddresses={alternativeAddresses}
      currentStepIndex={currentStepIndex}
      onStepIndexChange={setCurrentStepIndex}
      vehicleName={capitalize(vehicleName)}
      bottomDepth="n/a"
      totalDistance={estDistance ? `${estDistance.toPrecision(4)}km` : 'n/a'}
      duration={
        estDistance ? (estDistance / 3.2).toPrecision(2) + ' hours' : 'n/a'
      }
      unfilteredMissionParameters={
        (selectedMissionData?.scriptArgs ?? []) as ParameterProps[]
      }
      missionCategories={missionCategories.map((c) => ({
        id: c.id,
        name: c.name,
      }))}
      parameters={parameters}
      safetyParams={safetyParams}
      commsParams={commsParams}
      onCancel={onClose}
      onSchedule={handleSchedule}
      missions={missionsWithTemporaryEntry ?? []}
      onSelectMission={handleSelectMission}
      waypoints={waypoints}
      stations={stations}
      onFocusWaypoint={onFocusWaypoint}
      vehicles={vehicles}
      loading={sendingCommand}
      missionsLoading={
        recentRunsLoading || frequentRunsLoading || isMissionListLoading
      }
      previewText={previewText}
      previewSbdCount={previewSbdCount}
      unitOptions={unitsData}
      selectedId={selectedMission}
      onSelectMissionCategory={handleSelectMissionCategory}
      selectedMissionCategory={selectedMissionCategory}
      defaultSearchText={globalModalId?.meta?.mission ?? ''}
      showAllVehicleMissions={showAllVehicleMissions}
      onShowAllVehicleMissions={setShowAllVehicleMissions}
      defaultOverrides={
        selectedMissionCategory === 'Recent Runs' ||
        selectedMissionCategory === 'Frequent Runs'
          ? [
              ...parametersWithOverrides,
              ...commsParamsWithOverrides,
              ...safetyParamsWithOverrides,
            ]
          : undefined
      }
    />
  )
}

export default MissionModal
