# Dash5 Operator Manual

Dash5 is the MBARI web interface for monitoring and commanding LRAUV vehicles. This manual covers the main workflows an operator uses during a deployment: monitoring vehicle state, scheduling missions and commands, reading communications history, and interpreting the vehicle diagram.

---

## Table of Contents

1. [Accessing Dash5](#accessing-dash5)
2. [Selecting a Vehicle](#selecting-a-vehicle)
3. [Vehicle View Layout](#vehicle-view-layout)
4. [Schedule Panel](#schedule-panel)
5. [Sending a Mission](#sending-a-mission)
6. [Sending a Command](#sending-a-command)
7. [Logs Panel](#logs-panel)
8. [Comms Panel](#comms-panel)
9. [Vehicle Diagram](#vehicle-diagram)
10. [Map Panel](#map-panel)
11. [Tracking DB](#tracking-db)
12. [Science Data Tab](#science-data-tab)
13. [Documents Tab](#documents-tab)
14. [Key Concepts](#key-concepts)
15. [Common Issues](#common-issues)

---

## Accessing Dash5

Dash5 is available at **https://okeanids.mbari.org** under the Dash5 link on the home portal. A staging version (for testing) is at Dash5-staging on the same portal.

You must be logged in to send missions, commands, or edit markers. The login button is in the top-right corner of the interface. Read-only monitoring does not require login.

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

A command is fully delivered only when all chunks are acknowledged. Partial delivery (some chunks green, some gray) means the message is still in transit.

### Cell comms

When a vehicle is near the surface and in range of a cell tower, it can communicate over cell instead of satellite. Cell delivery is faster and does not use the SBD chunk system. A cellsat command uses cell for delivery but falls back to satellite if cell is unavailable.

### ACK vs Timed Out

An **ACK** means the vehicle confirmed receipt of the command. **Timed Out** means the command was sent but no ACK arrived within the expected window. A timed-out command may still have been received by the vehicle — the ACK may have been lost in transit. Check the vehicle's mission log on the next comms window to confirm.

### Operator name in Schedule rows

The operator name shown in a Schedule row comes from the TethysDash session that sent the command. If the row shows "Unknown," the event predates the operator-name feature or the user record was not resolvable at query time.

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

---

_Last updated: December 2026_
