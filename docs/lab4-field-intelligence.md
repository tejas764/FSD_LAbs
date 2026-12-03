# Offline field intelligence

ResQNet's field coordination console extends the local disaster-relief prototype preserved at commit `bdbd24c`. Its existing incident form, map, team assignments, inventory, shelter register and local sync queue share one IndexedDB database. The community application's **Field coordination** navigation item opens the console on the same origin.

## Run

From the `crisismap` directory, run `npm run lab4` and open **http://localhost:8080/**. The standalone server uses Node built-ins and the checked-in frontend assets. A dependency installation, API server and Docker are unnecessary for this entry point. On Windows, `npm.cmd run lab4` also works. To reuse an existing installation on a different localhost port, run `node scripts/serve-coordination.mjs 8081` with the original port number.

In the Next.js application, open **Field coordination** from the sidebar or the offline workspace. Its public entry is `/coordination/index.html`. The community reporter's server-backed damage-report queue continues to use its own storage and API. The coordination console labels its queue replay as simulated.

## Registration 2340173

| Parameter | Implementation for R = 173 |
| --- | --- |
| P1 | One-sided population z-score. The default threshold is 2.25. |
| P2 | Native Canvas 2D line chart with incident time on the horizontal axis and people affected on the vertical axis. |
| P3 | Exactly 7,300 generated reports per batch. |
| P4 | Native IndexedDB database `resqnet_173`, version 2, with a `timestamp` index. |
| P5 | The service worker replaces `resqnet-173-v1` with `resqnet-173-v2` after a complete shell download. |
| P6 | Form changes and a three-second interval save the current tab's unfinished draft. |

## Record and review an incident

1. Open **Incident reports**. Use **GPS**, enter decimal coordinates, pick a point on the map, or leave the coordinate field blank. A GPS fix records latitude, longitude and accuracy in metres. A manual position carries no measured accuracy. A pending location stores null coordinates and accuracy.
2. Enter the reporter, category, severity, affected count and description. Add a landmark, contact or rescue requirements when available. Refresh partway through to recover the draft, including GPS and selected requirements. The draft and register filters use Session Storage. A fresh, independently opened tab starts a new session. Browsers can restore closed sessions or initially copy an opener's Session Storage.
3. Use **Save report**. The report, queue mutation and audit entry commit in one transaction before the form clears. A failed transaction leaves the draft available for retry. Select **Inspect** in the register to edit, fill in a pending location, assign a team or confirm deletion.
4. Open **Field intelligence**. The worker computes the mean and population standard deviation of valid, nonnegative numeric counts in the selected dataset and time range. Each point receives `z = (value − mean) / populationDeviation`. The test is strictly `z > threshold`. A constant or single-value population receives zero z-scores. Invalid counts are skipped and counted in the completion message.
5. Hover or tap the plot to inspect a report. Keyboard users can focus the chart, move with the arrow keys or Home and End, and press Enter to open the original. **Export PNG** includes the axes, title, legend and active highlights. **Show flagged locations** opens the disaster map for flagged records with coordinates. The dashboard's **Critical-severity alerts** come from responder-assigned severity independently of the statistical threshold.

**Settings** saves one JSON object at `resqnet:173:preferences`. Threshold and time-range changes rerun analysis. Palette, point highlighting and theme affect rendering. Default category applies to an untouched or newly cleared form. Reset restores all defaults, including 2.25.

## Location and training data

GPS requests use `enableHighAccuracy: true` for a field location, a 12-second timeout to keep a stalled device from holding the form, and `maximumAge: 30000` to permit a fix up to 30 seconds old. The form distinguishes permission denial, unavailable position, timeout, unsupported geolocation and insecure contexts. GPS availability offline depends on the device.

**Generate test data** requests a device position and places generated points within 3 km of that fix using spherical coordinates. Seed 173 fixes the variation in counts, categories, positions and relative timestamps. Every 173rd record starting with the first has an elevated count. At the default threshold the full 7,300-record dataset yields 43 flags. The displayed generation, insertion and total measurements use the current browser's clock and begin after GPS acquisition. A single write transaction inserts the batch. Clear the existing batch before generating another.

Generated reports have `isSynthetic: true`. Operational dashboards, critical alerts, assignments and sync select operational records. The test register and analytic population are separate. Selecting **Show flagged locations** for training explicitly opens a labeled overlay. **Clear synthetic data** removes only the generated batch.

## Storage, migration and offline use

The v1 schema includes reports, teams, resources, shelters, queue, audit and settings stores. The v2 upgrade keeps them and their indexes, normalizes existing reports, and adds location status, dataset and compound indexes. Category and time filters use key ranges. Register pages use exclusive timestamp-and-ID continuation keys so equal timestamps remain pageable. Revisions protect edits from overwriting another tab's changes.

On the same browser origin, first startup imports the prototype's `ResQNetDB` with its original keys. The importer verifies each transferred key and commits its completion marker in the same transaction. A key present in both databases retains its destination record and archives the source value in `legacyConflicts`. The original database stays available. Existing sample-report IDs appear under **Imported scenario examples**. Older saved coordinates have unknown provenance and are labeled manual with unavailable accuracy. The browser treats different hostnames and ports as separate storage origins.

Wait for **Ready for offline use** on Overview before disconnecting. The scoped service worker caches the HTML, styles, local Leaflet distribution, analysis module, worker and icons as one set. Offline, the map continues to show local markers and example district overlays. Street tiles require a connection. Queue replay updates local records to **simulated**. Community API synchronization is a separate workflow.

## Performance and verification

**Run on main thread for comparison** runs the same algorithm on the same records used by the worker. **Benchmark 100 identical passes** repeats that workload on both enabled paths. Worker computation, worker startup/message round trip and main-thread computation use `performance.now()`. The worker round trip includes structured cloning and delivery. Database reads precede that measurement. The moving dot and measured frame gaps show responsiveness on the current device. **Cancel analysis** terminates the worker. New runs discard obsolete responses.

Run the algorithm and generator checks from the repository root.

```sh
npm run test:lab4
```

The browser suite uses the web application's existing Playwright dependencies and starts an isolated localhost server. It supplies a test geolocation through the browser and exercises actual IndexedDB, workers, Canvas, cache storage and offline reloads. With Chrome installed, PowerShell users can run the following commands.

```powershell
$env:PLAYWRIGHT_CHANNEL = 'chrome'
npm.cmd --prefix apps/web run test:coordination
```


With the production Next.js frontend running at **http://localhost:3000**, the integration test opens the console from the community workspace for the first time after disconnecting Chrome.

```powershell
$env:PLAYWRIGHT_CHANNEL = 'chrome'
$env:CRISISMAP_PRODUCTION_E2E = '1'
npm.cmd --prefix apps/web run test:e2e -- tests/e2e/coordination-entry.spec.ts
```
