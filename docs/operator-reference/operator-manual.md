# Dash5 Operator Manual

**Revision:** v0.1 — **Last updated:** December 2, 2026 by ksalamy

Dash5 is the MBARI web interface for monitoring and commanding LRAUV vehicles. This manual covers the main workflows an operator uses during a deployment: monitoring vehicle state, scheduling missions and commands, reading communications history, and interpreting the vehicle diagram. It also covers watchstanding procedures, mission parameter safety checks, and how to respond to common critical failures.

---

## Table of Contents

1. [Accessing Dash5](#accessing-dash5)
2. [Top Navigation Bar](#top-navigation-bar)
3. [Selecting a Vehicle](#selecting-a-vehicle)
4. [Vehicle View Layout](#vehicle-view-layout)
5. [Watch Quick Start](#watch-quick-start)
6. [Notification Setup](#notification-setup)
7. [Schedule Panel](#schedule-panel)
8. [Sending a Mission](#sending-a-mission)
9. [O DAMN iT: Mission Parameter Checklist](#o-damn-it-mission-parameter-checklist)
10. [Sending a Command](#sending-a-command)
11. [Logs Panel](#logs-panel)
12. [Comms Panel](#comms-panel)
13. [Vehicle Diagram](#vehicle-diagram)
14. [Map Panel](#map-panel)
15. [Tracking DB](#tracking-db)
16. [Science Data Tab](#science-data-tab)
17. [Documents Tab](#documents-tab)
18. [Key Concepts](#key-concepts)
19. [Vehicle in Default](#vehicle-in-default)
20. [Responding to Critical Failures](#responding-to-critical-failures)
21. [Common Issues](#common-issues)
22. [Quick Reference](#quick-reference)

---

## Accessing Dash5

Dash5 is available at **https://okeanids.mbari.org** under the Dash5 link on the home portal. A staging version (for testing) is at Dash5-staging on the same portal.

You must be logged in to send missions, commands, or edit markers. The login button is in the top-right corner of the interface. Read-only monitoring does not require login.

---

## Top Navigation Bar

The top bar is present on every screen and gives access to resources, PIC sign-in, and account settings.

> 📸 _Screenshot: Top navigation bar — LRAUV Resources button, PIC/On-Call indicator, user avatar_

### LRAUV Resources

The **LRAUV Resources** button (orange badge, top right) opens a dropdown with links organized into three groups:

**LRAUV PIC Signup**

- **Watchbill** — sign up for a watch shift and see who is on-call

**Resources**

- **Quick Start** — brief getting-started guide
- **Operator Reference** — this manual (and the Dash4 reference)
- **Cheat Sheet** — one-page mission parameter reference
- **Vehicle config worksheet** — per-vehicle configuration notes
- **TethysDash Operation** — backend documentation
- **MBARI Ops Calendar** — deployment calendar

**Operator Training**

- **Training Worksheet** — structured training exercises
- **Operator Refresher Quiz** — knowledge check for returning watchstanders

> 📸 _Screenshot: LRAUV Resources dropdown open_

### PIC / On-Call indicator

The **PIC / On-Call** control is in the top bar next to the LRAUV Resources button. It shows the name of the current Pilot in Command and the on-call engineer. Click it to:

- **Sign me in** — register yourself as PIC for the current watch
- **Sign me off** — end your watch and log your active piloting time
- **Update on-call** — set or change the on-call engineer name

> 📸 _Screenshot: PIC sign-in dialog_

### User avatar

The user avatar (initials, top right corner) opens the account menu for login, logout, and email notification settings. You must be logged in to send missions or commands.

---

## Selecting a Vehicle

The home screen shows a list of available vehicles. Click a vehicle name to open its deployment view. The vehicle list reflects all vehicles registered in TethysDash — vehicles that are actively deployed will show recent position and status data; vehicles that are docked or inactive may show stale data.

> 📸 _Screenshot: Vehicle selection list_

---

## Vehicle View Layout

The vehicle view is split into two areas:

- **Left side:** the map, timeline scrubber, and vehicle diagram
- **Right side:** a panel stack showing Schedule, Logs, Comms, Science data, and Documents

The **timeline scrubber** at the top of the map lets you replay historical position and state data. Drag the scrubber to move through time; click the refresh button to return to live.

The **panel headers** on the right are collapsible. Click any header to expand or collapse that panel. The Schedule panel is expanded by default.

> 📸 _Screenshot: Full vehicle view with panels labeled_

---

## Watch Quick Start

### Every watch

1. **Sign in as PIC.** Click the PIC / On-Call indicator at the top of the screen and select "Sign me in" (see [Top Navigation Bar](#top-navigation-bar) for its location). When you sign out at the end of your shift, enter your active piloting time in the popup — for an 8-hour shift this is probably not 8 hours.

2. **Check the deployment plan.** Open the Documents tab for the vehicle. Review what the vehicle should be doing during your watch, what mission is currently running, and what is already queued.

3. **Review vehicle state.** Check the Schedule panel for running and queued items. Check the vehicle diagram for battery level, comms freshness, and any active faults.

4. **Know when the vehicle will surface next.** The NextComm indicator on the vehicle diagram shows the projected comms window. Have any queued missions ready before that window opens.

5. **Keep O DAMN iT in mind.** Before every mission send, review the checklist in the next section.

### First watch of a new deployment

After getting the vehicle to at least 35 m of water depth, complete these steps before beginning science operations:

1. Send `Maintenance/ballast_and_trim.tl` with default parameters. This calibrates the vehicle's buoyancy and mass; it typically takes 20–45 minutes.
2. Send `Maintenance/calibrate_sparton_compass.tl` after B&T completes (or schedule it as After Mission). This calibrates the heading reference and takes about 60 minutes.
3. Verify the B&T results in the logs: `buoyancyNeutral` should be roughly 150–450 cc; `massDefault` should be between –10 mm and +20 mm. Values significantly outside these ranges should be reported to on-call before proceeding.

### Sign out

Click the "sign me off" button in the PIC dialog. Enter how long you spent actively piloting — sending missions, reviewing data, discussing on Slack. For an 8-hour shift this is probably not 8 hours; the team tracks active pilot time.

---

## Notification Setup

TethysDash can send email and SMS alerts so you do not need to watch the screen continuously. Configure notifications from the Email Notifications menu in the top-right corner of the interface.

### Recommended alerts

| Alert                                                     | Why                                          |
| --------------------------------------------------------- | -------------------------------------------- |
| Critical                                                  | Requires immediate attention at any hour     |
| Mission request                                           | Stay informed of what the vehicle is doing   |
| Command request                                           | Same                                         |
| Important (text filter: Default)                          | Vehicle finished a mission                   |
| Important (text filter: Default mission has been running) | Vehicle on surface with no mission scheduled |
| Important (text filter: Offshore envelope)                | Vehicle being pushed away from shore         |

Turn off or mute these when you are not on watch to avoid notification fatigue. Turn them back on before your next shift.

### SMS gateway addresses

Add your phone number as an email address using your carrier's SMS gateway:

| Carrier   | SMS address                    |
| --------- | ------------------------------ |
| AT&T      | number@txt.att.net             |
| T-Mobile  | number@tmomail.net             |
| Verizon   | number@vtext.com               |
| Google Fi | number@msg.fi.google.com       |
| Sprint    | number@messaging.sprintpcs.com |

For other carriers, search the web for "email to SMS gateway" and your carrier name.

---

## Schedule Panel

The Schedule panel shows every mission and command sent to the vehicle, in reverse chronological order (newest at top). Each row represents one scheduled item.

### Row states

| State         | Meaning                                                       |
| ------------- | ------------------------------------------------------------- |
| **Queued**    | Sent to TethysDash queue; waiting for a comms window          |
| **Running**   | Vehicle has acknowledged and is executing                     |
| **Sent**      | Transmitted to vehicle via satellite or cell; waiting for ACK |
| **ACK**       | Vehicle confirmed receipt                                     |
| **Timed Out** | No ACK received within the timeout window                     |
| **Cancelled** | Operator cancelled before execution                           |

Cancelled and timed-out rows remain visible in the Schedule so you have a complete record of what was attempted.

### SBD chunk progress boxes

For satellite-transmitted commands, a row of small colored boxes appears below the row label. Each box represents one SBD chunk of the message:

- **Gray / pulsing:** chunk is queued or in transit
- **Green:** chunk delivered and acknowledged
- **All green:** full message delivered

Cell-delivered commands show a single indicator instead of chunk boxes.

### Schedule row details

Click any row to expand it and see the full command text, timestamp, event ID, and operator name. The operator name shown is the TethysDash user who sent the command.

> 📸 _Screenshot: Schedule panel with a mix of ACK, Sent, and Queued rows_

> 📸 _Screenshot: SBD chunk boxes — partial delivery vs full delivery_

---

## Sending a Mission

1. Click the **send** button (paper plane icon) in the Schedule panel header.
2. The Mission modal opens. Select a mission script from the list. Use the search box to filter by name.
3. Fill in any mission parameters shown in the **Build** step. Required fields are marked.
4. In the **Schedule** step, set the start date and time, or leave it blank to run immediately. You can also set a repeat schedule here.
5. In the **Confirm and Send** step, review the full command text. Click **Send** to submit.

The new mission appears at the top of the Schedule panel as Queued immediately after sending.

> 📸 _Screenshot: Mission modal — Build step_

> 📸 _Screenshot: Mission modal — Schedule step with date picker_

> 📸 _Screenshot: Mission modal — Confirm and Send step_

### Send again

To re-send a previous mission with the same parameters, find the row in Schedule history, click it to expand, and use the **Send again** button. The modal opens pre-filled with the original values.

---

## O DAMN iT: Mission Parameter Checklist

Before sending any mission, check these six parameters. The acronym is the reminder — these are exactly the things you do not want to get wrong.

| Parameter                                    | Rule of thumb                                                                                                                                                                                                                    |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **O**ffshore (MinOffshore)                   | Leave default 2 km for open water. For near-shore ops, set to 90% of the intended closest approach. Check with on-call before going below 1 km.                                                                                  |
| **D**epth (Depth / YoYoMaxDepth)             | Min: 2 m. Max: at least 7 m shallower than the shallowest ocean depth along the vehicle's path — check the map. Must be set above MaxDepth.                                                                                      |
| **A**ltitude (MinAltitude / YoYoMinAltitude) | Standard vehicles: MinAltitude 7–9 m; YoYoMinAltitude = MinAltitude + 4–7 m. Long payloads (ESP, Planktivore): MinAltitude 9–17 m; YoYoMinAltitude = MinAltitude + 4–9 m. Altitude envelopes require a functioning, enabled DVL. |
| **M**axDepth (safety envelope)               | Set 7–15 m deeper than your intended YoYoMaxDepth. At least 5 m shallower than the minimum ocean depth along the path.                                                                                                           |
| **N**eedCommsTime                            | 15 min (imminent recovery or waiting on on-call), 30 min (sensitive navigation or likely retask), 45–60 min (standard operations), 2 hr (overnight / minimize surface time), 3 hr (maximum).                                     |
| **i**T — MissionTimeout                      | End by time: set to intended duration. End by distance: divide total km by 2.5. Short missions: add 15–30 min. Medium: add 1 hr. Long: add ~10%.                                                                                 |

> **Why this matters:** when the safety envelopes engage, the vehicle takes extreme action — shifting ballast fully aft and driving hard to the surface. That is disruptive to normal mission behavior. Normal yo-yo turns use mission parameters; safety envelopes are the last resort. Keep enough margin between your mission depth, altitude, and offshore values and the corresponding safety envelope limits so the vehicle never needs them during normal operation.

---

## Sending a Command

1. Click the **command** button (terminal icon) in the Schedule panel header.
2. Select a command type from the list, or type a raw command string.
3. Review and confirm in the **Confirm and Send** step. Click **Send**.

Commands sent on **launch** and **recover** events are available as quick-send options in the Schedule panel header when the vehicle transitions state.

> 📸 _Screenshot: Command modal_

---

## Logs Panel

The Logs panel shows the full event stream from TethysDash for the current deployment. Events include mission starts, satellite transmissions, cell connections, notes, and errors.

Use the **filter buttons** at the top of the panel to show or hide specific event types (satellite comms, cell comms, notes, etc.). The list polls in the background — a spinner briefly appears on first load but does not flash on background refreshes.

Click any event row to expand it and see the full event payload.

> **Important:** events are displayed in the order they occurred, not the order they were received. If the vehicle is in a low-bandwidth area, it may send only a subset of messages during a comms window and backfill the rest later. When new events appear, scroll back to check whether earlier rows filled in below them.

> 📸 _Screenshot: Logs panel with filter buttons_

---

## Comms Panel

The Comms panel shows the satellite and cell communication history. Each row represents one comms session with its direction (MO = mobile originated from vehicle, MT = mobile terminated to vehicle), timestamp, and ACK status.

The **SBD chunk boxes** shown here match what appears in the Schedule panel for the same command. A fully green row means all chunks were delivered.

> 📸 _Screenshot: Comms panel with ACK states_

---

## Vehicle Diagram

The vehicle diagram shows the current hardware state of the LRAUV, pulled from the auvstatus widget.

### Key indicators

| Indicator                         | Location            | Meaning                                                                                                         |
| --------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------- |
| **NextComm dot**                  | Comms box           | Colored dot showing time until next satellite comms window; color reflects how recent the last good contact was |
| **Last good**                     | Argos / battery box | Timestamp of the last confirmed Argos or battery reading                                                        |
| **Cell comms box**                | Upper right         | Shows cell connection state; turns red when cell link is lost                                                   |
| **Dock mooring line**             | Hull                | Visible when vehicle is docked at the mooring                                                                   |
| **UBAT / Flow labels**            | Sensor area         | Shown on Pontus and Brizo only; indicate UBAT fluorometer and flow sensor state                                 |
| **BAD BATT / Nx**                 | Battery section     | Appears when a bad battery fault is logged; Nx shows the stick count                                            |
| **Thruster / HW / SW / OT / CTD** | Body                | Hardware state indicators                                                                                       |

The diagram reflects the state at the currently scrubbed time. Move the timeline scrubber back to see historical hardware state.

> 📸 _Screenshot: Vehicle diagram — vehicle at sea (Pontus)_

> 📸 _Screenshot: Vehicle diagram — vehicle docked_

---

## Map Panel

The map shows the vehicle's current and historical track, waypoints, and any active markers.

### Controls (left toolbar)

| Button         | Action                                                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **TrackDB**    | Toggle the Tracking DB overlay (ship and vehicle positions from ODSS)                                                                   |
| **Layers**     | Open the map layers modal to toggle vehicle track, waypoints, LRAUV overlay, and other layers                                           |
| **Measure**    | Measurement tool — click to place points; Dash5 calculates straight-line distance between consecutive points (not cumulative perimeter) |
| **Center Map** | Fly the map to the vehicle's last known position at zoom 13                                                                             |
| **Add Marker** | Drop a named marker on the map (requires login)                                                                                         |

### Measurement tool

Click to place the first point, then click additional points to measure distances. Each segment shows its length. Click the first point again or press Escape to close. Note: the tool measures each segment independently, not a closed perimeter.

> 📸 _Screenshot: Map with vehicle track and waypoints_

> 📸 _Screenshot: Measurement tool with two segments_

### Common Monterey Bay waypoints

| Waypoint      | Latitude | Longitude | Notes                                 |
| ------------- | -------- | --------- | ------------------------------------- |
| 3 km recovery | 36.807   | –121.8243 | Only ~40 m deep — yoyo max depth 20 m |
| C1            | 36.797   | –121.847  | Standard C1 position                  |
| C1 profile    | 36.797   | –121.850  | Slightly further west for depth       |
| M1            | 36.750   | –122.022  |                                       |
| M2            | 36.691   | –122.376  |                                       |
| N (diamond)   | 36.9026  | –121.9636 |                                       |
| S (diamond)   | 36.6591  | –121.8934 |                                       |

---

## Tracking DB

The Tracking DB overlay shows positions of ships and other vehicles from the ODSS2 database. Toggle it with the TrackDB button on the map toolbar.

Each platform in the list (right panel) has a **Center Map** button (circular arrows icon). Click it to fly the map to that platform's last known position. Hovering a platform name prefetches its position so the first click is usually instant.

Tracking DB positions refresh every minute to match Dash4 behavior.

> 📸 _Screenshot: Tracking DB list with Center Map buttons_

---

## Science Data Tab

The Science Data tab (in the right panel stack) shows charts for sensor data collected during the current deployment.

### Depth sparkline

The depth chart shows the vehicle's depth profile over the deployment. For dives longer than 8 hours, the chart axis expands to show the full dive. The orange pad at the bottom marks the seafloor contact region.

Scrolling through the science data list does not trigger a data reload — the charts stay stable while you browse.

> 📸 _Screenshot: Science data tab with depth sparkline_

---

## Documents Tab

The Documents tab shows deployment plans and other documents attached to the current deployment. Click a document to open it in the editor. Documents can be created, duplicated, and edited by logged-in operators.

> 📸 _Screenshot: Documents tab_

---

## Key Concepts

### Satellite comms (SBD)

Satellite communications use the Iridium Short Burst Data protocol. Messages are broken into chunks (typically 270 bytes each). The vehicle checks for messages at scheduled comms windows. The NextComm indicator on the vehicle diagram shows when the next window is expected.

A command is fully delivered only when all chunks are acknowledged. Partial delivery (some chunks green, some gray) means the message is still in transit. A satellite ACK from the ground station confirms the provider received the message — it does not mean the vehicle has received it. Wait for the vehicle ACK.

### Cell comms

When a vehicle is near the surface and in range of a cell tower, it can communicate over cell instead of satellite. Cell delivery is faster and does not use the SBD chunk system. A cellsat command uses cell for delivery but falls back to satellite if cell is unavailable.

### ACK vs Timed Out

An **ACK** means the vehicle confirmed receipt of the command. **Timed Out** means the command was sent but no ACK arrived within the expected window. A timed-out command may still have been received by the vehicle — the ACK may have been lost in transit. Check the vehicle's mission log on the next comms window to confirm.

### Scheduler

The vehicle runs a mission scheduler that queues missions in order. A mission sent as **After Mission** runs after all currently queued items. A mission sent **At Time** runs at the specified UTC time, interrupting the queue if necessary. A mission sent **ASAP** runs as soon as the vehicle finishes its current mission.

If the scheduler is paused (a pause indicator appears in the Schedule panel), send `schedule resume` to restart it. A paused scheduler will not run any queued missions.

### Operator name in Schedule rows

The operator name shown in a Schedule row comes from the TethysDash session that sent the command. If the row shows "Unknown," the event predates the operator-name feature or the user record was not resolvable at query time.

---

## Vehicle in Default

A "Default mission has been running for…" log entry means the vehicle is on the surface with no mission scheduled. The vehicle is safest underwater — surface time exposes it to vessel strikes, fouling, and drift in wind and current.

**Common causes and responses:**

| Cause                                                                   | Response                                                    |
| ----------------------------------------------------------------------- | ----------------------------------------------------------- |
| Mission ended normally, nothing queued                                  | Send the next mission from the deployment plan              |
| A stop command was sent                                                 | Determine why. Resume or send the next mission accordingly. |
| Scheduler paused (pause indicator in Schedule panel)                    | Confirm nothing else is wrong, then send `schedule resume`  |
| Mission ended with a critical failure                                   | See Responding to Critical Failures below                   |
| LRAUV team member offloading data or doing maintenance (noted in Slack) | Wait until they are done, then continue                     |

If you are unsure what to do, park the vehicle while you investigate: send `Transport/keepstation.tl` with a 15-minute NeedCommsTime. This holds it underwater at its current location while you sort things out. Remember O DAMN iT — confirm the depth is safe for the vehicle's current location before sending.

---

## Responding to Critical Failures

### SBIT FAILED

The Startup Built-In Test runs every boot. When it fails, look for the orange fault text that identifies which component failed.

**Rudder or Elevator: EXPECTED ±15.0 / ACTUAL ±14.x** — The fin swept to 15° but fell slightly short. If the actual value is above 14°, it is not a problem for operations. Continue normally and verify the vehicle is tracking the correct heading. This often recurs on every boot of a given vehicle; check a few previous boots to confirm the error is not new.

---

### Navigation error has exceeded threshold

The vehicle surfaced and its GPS fix was significantly different from where it expected to be. This can be normal (long drift in strong current, deep water without DVL) or can indicate a real navigation problem.

Before resuming or resending, consider:

- Is the last GPS fix on the map in an expected position?
- Are there other navigation faults or unusual depth data?
- Does the cause make sense given the mission (e.g. a long keepstation with 2 hr comms in a known current)?

If the cause is clear and everything else looks normal, it is safe to resume. If you are unsure, contact on-call.

---

### Watchdog reset

The vehicle's application crashed and was automatically restarted by the hardware watchdog. After a watchdog reset the vehicle comes up in safe mode and returns to the surface.

**Recovery procedure:**

1. Send `restart sys` to reboot cleanly.
2. When the vehicle comes back up, confirm a clean start by looking for the log entry: _"Reading configuration overrides from Data/persisted.cfg"_
3. Review the `configSet list` output in the SBIT results to confirm persisted values are intact.
4. Resend any scheduled missions that were in the queue at the time of the reset (as After Mission or At Time as appropriate).
5. Resend the current mission as ASAP, accounting for any changes to waypoints or timeouts based on vehicle progress since the original send.
6. Send `schedule resume` — do this only after the current mission is sent, so the vehicle starts the right mission first.

If the watchdog critical repeats, contact on-call.

---

### Hardware Fault in component: ThrusterHE

The thruster has likely struck kelp or a line. You will typically see repeated `Overload Error` faults followed by the critical.

**Recovery procedure:**

1. Track the vehicle on the map. Watch the drift direction and distance from shore.
2. Try re-running the current mission. Sometimes the obstruction falls off on its own.
3. If that fails, try `Engineering/sink.tl` to get the vehicle below the surface without using the thruster. Repeat up to three times at a couple of different depths.
4. Contact on-call if the error repeats or if the vehicle is drifting toward shore.

---

### Communications Fault in component: NAL9602

Send `resume`. If the problem continues, contact on-call.

---

### Drop Weight

**Drop Weight critical** means either the drop weight sensor has faulted or the emergency ballast has actually released.

Check whether the vehicle is diving and surfacing normally. Look for concurrent faults. Check for an unclean restart — a watchdog reset that ignores persisted config may report a dropped weight even when the sensor was disabled in a previous session.

- If you are confident it is a false positive: send `configSet dropweight.loadatstartup 0 bool persist; restart app` and post to #lrauv-operations.
- If the vehicle actually dropped the weight, or you are unsure: contact on-call. The vehicle can usually still fly, but requires reconfiguration and a reduced operating envelope.

---

## Common Issues

**Schedule row stuck on "Queued"**
The command is waiting for the next satellite window. Check the NextComm indicator on the vehicle diagram. If the window has passed and it is still Queued, check the TethysDash Logs panel for any transmission errors.

**Schedule row shows "Timed Out" after cell delivery**
Cellsat commands that were delivered via cell may briefly show Timed Out if the ACK arrives after the client-side timeout fires. This is a display artifact — the command was delivered. Refresh the page to see the updated state.

**Vehicle diagram shows "Vehicle Info Not Available"**
The auvstatus widget data is not loading. This can happen if the vehicle has not checked in recently or if the widget server is temporarily unavailable. The diagram will update automatically on the next check-in.

**Map tiles show gray areas after flying to a new location**
Google Hybrid tiles take a moment to load after a map jump. Wait a few seconds and they will fill in.

**"Unknown" operator name on a Schedule row**
The operator name could not be resolved for this event. This may happen on older events or when a command was sent via an automated system. The command itself is unaffected.

**SBD chunk boxes still pulsing after delivery**
Reload the page. The chunk boxes will stop pulsing once all delivery confirmations have been received and the UI state has updated.

**Ground fault reported in vehicle diagram**
The vehicle diagram shows the highest ground fault reading from the most recent scan. A low-side fault shows a downward arrow; a high-side fault shows an upward arrow. Single readings near the threshold are not necessarily a problem — watch for trending upward across surfacings or repeated high values, and post to #lrauv-operations. To trigger a manual scan, send `gfscan`. To increase scan frequency: `configSet CBIT.gfScanTimeout 2 hour persist`.

---

## Quick Reference

### Common missions

| Mission                                    | What it does                                                                                                     |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `Transport/transit.tl`                     | Dive immediately and transit to a single waypoint. No initial comms ("Started mission" will not appear in logs). |
| `Transport/keepstation.tl`                 | Dive to a fixed depth and hold position (optionally transit to a waypoint first). Ends only on timeout.          |
| `Science/sci2.tl`                          | Yo-yo between waypoints while collecting science data. Ends when the last waypoint is reached.                   |
| `Science/sci2_flat_and_level.tl`           | Transit at a fixed depth collecting science data. Ends when the last waypoint is reached.                        |
| `Science/profile_station.tl`               | Transit to a waypoint, then yo-yo in place collecting science data. Ends only on timeout.                        |
| `Maintenance/ballast_and_trim.tl`          | Estimates vehicle mass and buoyancy. Run at the start of every deployment after reaching 35 m.                   |
| `Maintenance/calibrate_sparton_compass.tl` | Calibrates the heading reference. Run after ballast and trim on the first watch of a deployment.                 |

### Common commands

| Command           | What it does                                                                                                                 |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `stop`            | Abort the current mission and pause the scheduler.                                                                           |
| `resume`          | Continue a mission after a cleared critical failure.                                                                         |
| `schedule resume` | Restart the scheduler after a stop or critical. Use `schedule resume; resume` to avoid diving before the scheduler restarts. |
| `schedule list`   | Ask the vehicle to report its current mission queue.                                                                         |
| `schedule clear`  | Clear scheduled missions. Does not abort the current mission.                                                                |
| `restart app`     | Restart the vehicle application. Clears runtime state; persisted config survives.                                            |
| `restart sys`     | Full system reboot. Use after a watchdog reset. Clears the schedule.                                                         |

### Speed, distance, and battery

| Item                                              | Value                                                                                                                                                |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Normal transit speed                              | 1 m/s                                                                                                                                                |
| Distance made good                                | ~2.5 km/hr                                                                                                                                           |
| Default low-battery threshold                     | 50 Ah / 13.7 V                                                                                                                                       |
| Reduced thresholds (end-of-battery ops)           | 20 Ah / 12 V — `configSet IBIT.batteryCapacityThreshold 20 ampere_hour persist; configSet IBIT.batteryVoltageThreshold 12 volt persist; restart app` |
| Current draw — very low (keepstation, no science) | ~400 mA                                                                                                                                              |
| Current draw — standard operations                | ~1.5 A (~0.6 Ah/km)                                                                                                                                  |
| Current draw — high-power payloads                | ~3 A (~1.2 Ah/km)                                                                                                                                    |
| Current draw — imaging payloads                   | ~7 A (~2.8 Ah/km)                                                                                                                                    |

### O DAMN iT — quick rules of thumb

| Parameter                      | Rule                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------ |
| **O**ffshore (MinOffshore)     | Default 2 km. Near-shore: 90% of closest approach. Below 1 km: check with on-call.   |
| **D**epth / YoYoMaxDepth       | Min 2 m. Max: ocean depth minus 7 m. Must be above MaxDepth.                         |
| **A**ltitude (YoYoMinAltitude) | Standard: MinAltitude + 4–7 m. Long payloads: MinAltitude + 4–9 m. Needs DVL.        |
| **M**axDepth (envelope)        | 7–15 m deeper than intended max. At least 5 m shallower than ocean floor along path. |
| **N**eedCommsTime              | 15 min / 30 min / 45–60 min / 2 hr / 3 hr (see full table above).                    |
| **i**T — MissionTimeout        | By time: use intended duration + buffer. By distance: km ÷ 2.5 + buffer.             |

---

_Revision v0.1 — December 2, 2026 — ksalamy_
