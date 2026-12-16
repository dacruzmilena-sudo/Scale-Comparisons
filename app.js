const APP_VERSION = "physical-scale-v2";
const CSS_PIXELS_PER_INCH = 96;
const EARTH_RADIUS_METERS = 6378137;
const FEET_PER_MILE = 5280;

// Every map option shown in each tile's View dropdown.
// Standard Google views have no mapId.
// Cloud-styled views use their Google Maps Platform Map ID.
const MAP_VIEWS = {
  hybrid: {
    label: "Hybrid",
    mapTypeId: "hybrid"
  },
  satellite: {
    label: "Satellite",
    mapTypeId: "satellite"
  },
  roadmap: {
    label: "Road map",
    mapTypeId: "roadmap"
  },
  terrain: {
    label: "Terrain",
    mapTypeId: "terrain"
  },
  darkGraphicsWhiteRoads: {
    label: "Dark Graphics; White Roads",
    mapTypeId: "roadmap",
    mapId: "c5eb7c67b72d5ac2e1152e66",
    colorScheme: "DARK"
  },
  roadsOnlyWhite: {
    label: "Roads Only (White)",
    mapTypeId: "hybrid",
    mapId: "c5eb7c67b72d5ac28afc71e2"
  }
};

// Paper sizes used by the site BEFORE opening the browser print dialog.
// This lets Google Maps redraw to the actual printable dimensions first.
const PRINT_PAPERS = {
  letter: { label: "Letter 8.5 × 11", width: 8.5, height: 11 },
  tabloid: { label: "Tabloid 11 × 17", width: 11, height: 17 },
  archC: { label: "ARCH C 18 × 24", width: 18, height: 24 },
  archD: { label: "ARCH D 24 × 36", width: 24, height: 36 },
  archE: { label: "ARCH E 36 × 48", width: 36, height: 48 }
};

const PRINT_MARGIN_IN = 0.5;
const PRINT_FOOTER_ALLOWANCE_IN = 0.35;
const PRINT_SAFETY_IN = 0.02;
const SCALE_TOLERANCE = 0.002; // 0.2% local ground-scale tolerance
let scaleUnit = "ft-in";
let lastFeetPerInch = 2000;
let exporting = false;
let printRestoreState = null;

const DEFAULT_LOCATIONS = [
  { lat: 26.70577, lng: -81.94787 },
  { lat: 25.76168, lng: -80.19179 },
  { lat: 28.53834, lng: -81.37924 },
  { lat: 27.95058, lng: -82.45718 }
];

const OVERLAY_DEFINITIONS = [
  {
    key: "quarter-circle",
    label: "¼-mile radius circle",
    miles: 0.25,
    shape: "circle",
    checked: true
  },
  {
    key: "quarter-diamond",
    label: "¼-mile radius diamond",
    miles: 0.25,
    shape: "diamond",
    checked: false
  },
  {
    key: "half-circle",
    label: "½-mile radius circle",
    miles: 0.5,
    shape: "circle",
    checked: false
  },
  {
    key: "half-diamond",
    label: "½-mile radius diamond",
    miles: 0.5,
    shape: "diamond",
    checked: false
  }
];

const panels = new Map();

let GoogleMap;
let PlaceAutocompleteElement;
let nextPanelId = 1;

window.initApp = async function initApp() {
  try {
    const mapsLibrary = await google.maps.importLibrary("maps");
    const placesLibrary = await google.maps.importLibrary("places");

    GoogleMap = mapsLibrary.Map;
    PlaceAutocompleteElement = placesLibrary.PlaceAutocompleteElement;

    installExtraControls();

    document
      .getElementById("apply-scale")
      .addEventListener("click", applyScaleToAllMaps);

    document
      .getElementById("add-map")
      .addEventListener("click", () => addMapPanel());

    document
      .getElementById("feet-per-inch")
      .addEventListener("change", applyScaleToAllMaps);

    DEFAULT_LOCATIONS.forEach((location) => addMapPanel(location));

    setStatus(
      "Ready — 6 map views loaded. Ground scale is checked against the rendered map."
    );
  } catch (error) {
    console.error(error);

    setStatus(
      "Google Maps could not load. Check the browser console, API key, billing, and key restrictions.",
      true
    );
  }
};

function installExtraControls() {
  const controls = document.querySelector(".controls");
  if (!controls) return;

  const scaleInput = document.getElementById("feet-per-inch");
  scaleInput.step = "any";
  scaleInput.min = "0.000001";
  const scaleLabel = scaleInput.parentElement;
  const unitSelect = document.createElement("select");
  unitSelect.id = "scale-unit";
  unitSelect.setAttribute("aria-label", "Scale units");
  for (const [value, label] of [["ft-in", "feet per inch"], ["m-cm", "metres per cm"], ["ratio", "ratio 1:N"]]) {
    unitSelect.add(new Option(label, value));
  }
  scaleLabel.replaceChildren(scaleInput, unitSelect);
  scaleInput.setAttribute("aria-label", "Scale value");
  unitSelect.addEventListener("change", () => {
    const feet = getFeetPerInch();
    scaleUnit = unitSelect.value;
    scaleInput.value = Number(fromFeetPerInch(feet, scaleUnit).toPrecision(13));
    applyScaleToAllMaps();
  });

  // Remove the old single overlay dropdown if an older script added it.
  const oldShapeControl = document.querySelector(".shape-control");
  const oldShapeHelper = document.querySelector(".shape-helper");

  if (oldShapeControl) oldShapeControl.remove();
  if (oldShapeHelper) oldShapeHelper.remove();

  if (!document.getElementById("overlay-controls")) {
    const overlayGroup = document.createElement("fieldset");
    overlayGroup.id = "overlay-controls";
    overlayGroup.className = "overlay-control-group";

    const legend = document.createElement("legend");
    legend.textContent = "Distance overlays — radius from center";
    overlayGroup.appendChild(legend);

    for (const definition of OVERLAY_DEFINITIONS) {
      const label = document.createElement("label");
      label.className = "overlay-toggle";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.id = `overlay-${definition.key}`;
      checkbox.dataset.overlayKey = definition.key;
      checkbox.checked = definition.checked;

      const text = document.createElement("span");
      text.textContent = definition.label;

      label.append(checkbox, text);
      overlayGroup.appendChild(label);

      checkbox.addEventListener("change", () => {
        updateAllOverlays();
        setStatus("Distance overlays updated.");
      });
    }

    controls.appendChild(overlayGroup);
  }

  if (!document.getElementById("print-settings")) {
    const printGroup = document.createElement("fieldset");
    printGroup.id = "print-settings";
    printGroup.className = "print-settings-group";

    const legend = document.createElement("legend");
    legend.textContent = "Print sheet";
    printGroup.appendChild(legend);

    const paperLabel = document.createElement("label");
    paperLabel.textContent = "Paper";

    const paperSelect = document.createElement("select");
    paperSelect.id = "print-paper";

    for (const [paperKey, paper] of Object.entries(PRINT_PAPERS)) {
      const option = document.createElement("option");
      option.value = paperKey;
      option.textContent = paper.label;
      paperSelect.appendChild(option);
    }

    paperSelect.value = "letter";
    paperLabel.appendChild(paperSelect);

    const orientationLabel = document.createElement("label");
    orientationLabel.textContent = "Orientation";

    const orientationSelect = document.createElement("select");
    orientationSelect.id = "print-orientation";

    const portrait = document.createElement("option");
    portrait.value = "portrait";
    portrait.textContent = "Portrait";

    const landscape = document.createElement("option");
    landscape.value = "landscape";
    landscape.textContent = "Landscape";

    orientationSelect.append(portrait, landscape);
    orientationLabel.appendChild(orientationSelect);

    const rulerLabel = document.createElement("label");
    const ruler = document.createElement("input");
    ruler.type = "checkbox";
    ruler.id = "print-ruler";
    rulerLabel.append(ruler, "1-inch calibration ruler");
    const svgLabel = document.createElement("label");
    svgLabel.append("SVG frame");
    const svgFrame = document.createElement("select");
    svgFrame.id = "svg-frame";
    svgFrame.add(new Option("Print map area", "print"));
    svgFrame.add(new Option("Current tile", "tile"));
    svgLabel.append(svgFrame);
    printGroup.append(paperLabel, orientationLabel, rulerLabel, svgLabel);
    controls.appendChild(printGroup);
  }

  if (!document.getElementById("export-maps")) {
    const exportButton = document.createElement("button");
    exportButton.id = "export-maps";
    exportButton.type = "button";
    exportButton.textContent = "Export / Print PDF";

    exportButton.addEventListener("click", exportMaps);
    controls.appendChild(exportButton);
  }
}

function toFeetPerInch(value, unit) {
  if (unit === "ratio") return value / 12;
  if (unit === "m-cm") return value * 2.54 / 0.3048;
  return value;
}
function fromFeetPerInch(value, unit) {
  if (unit === "ratio") return value * 12;
  if (unit === "m-cm") return value * 0.3048 / 2.54;
  return value;
}
function validScaleInput() {
  const input = document.getElementById("feet-per-inch");
  return input && Number.isFinite(Number(input.value)) && Number(input.value) > 0;
}
function getFeetPerInch() {
  if (validScaleInput()) {
    const value = toFeetPerInch(Number(document.getElementById("feet-per-inch").value), scaleUnit);
    if (Number.isFinite(value) && value > 0) lastFeetPerInch = value;
  }
  return lastFeetPerInch;
}
function scaleText(feet = getFeetPerInch()) {
  const value = fromFeetPerInch(feet, scaleUnit).toLocaleString(undefined, {maximumSignificantDigits: 9});
  if (scaleUnit === "ratio") return "1:" + value;
  return scaleUnit === "m-cm" ? "1 cm = " + value + " m" : '1" = ' + value + "′";
}
function groundFeetPerInch(latitude, worldWidth) {
  return 2 * Math.PI * EARTH_RADIUS_METERS * Math.cos(latitude * Math.PI / 180)
    / worldWidth * CSS_PIXELS_PER_INCH / 0.3048;
}
function zoomForScale(latitude, feetPerInch) {
  return Math.log2(groundFeetPerInch(latitude, 256) / feetPerInch);
}
function radiusPixelsForMiles(miles, feet = getFeetPerInch()) {
  return miles * FEET_PER_MILE / feet * CSS_PIXELS_PER_INCH;
}
// Google Maps' Web Mercator uses a 256-unit world at zoom zero.
// Read world width from the live OverlayView, rather than assuming setZoom succeeded.
function measuredFeetPerInch(panel) {
  const center = panel.map.getCenter();
  const projection = panel.scaleProbe?.getProjection();
  const width = projection?.getWorldWidth();
  if (!center || !Number.isFinite(width) || width <= 0 || Math.abs(center.lat()) >= 85) return null;
  if (Math.abs(panel.map.getTilt() || 0) > 0.01 || Math.abs((panel.map.getHeading() || 0) % 360) > 0.01) return null;
  return groundFeetPerInch(center.lat(), width);
}
function scaleError(panel) {
  const actual = measuredFeetPerInch(panel);
  return actual === null ? Infinity : Math.abs(actual / getFeetPerInch() - 1);
}
function attachScaleProbe(panel) {
  const probe = new google.maps.OverlayView();
  probe.onAdd = () => {};
  probe.draw = () => {};
  probe.onRemove = () => {};
  panel.scaleProbe = probe;
  probe.setMap(panel.map);
}

function overlayIsEnabled(key) {
  const checkbox = document.getElementById(`overlay-${key}`);
  return Boolean(checkbox && checkbox.checked);
}


function populateMapTypeSelect(selectElement) {
  selectElement.replaceChildren();

  for (const [viewKey, view] of Object.entries(MAP_VIEWS)) {
    const option = document.createElement("option");
    option.value = viewKey;
    option.textContent = view.label;
    selectElement.appendChild(option);
  }
}

function buildMapOptions(center, zoom, viewKey) {
  const view = MAP_VIEWS[viewKey] || MAP_VIEWS.hybrid;

  const options = {
    center,
    zoom,
    mapTypeId: view.mapTypeId,

    // Keep fractional zoom because the site's exact ground-scale math
    // depends on it.
    isFractionalZoomEnabled: true,

    mapTypeControl: false,
    streetViewControl: false,

    // Always look straight down and prevent interactive tilt/rotation.
    tilt: 0,
    heading: 0,
    tiltInteractionEnabled: false,
    headingInteractionEnabled: false
  };

  if (view.mapId) {
    options.mapId = view.mapId;
  }

  if (view.colorScheme) {
    // Color scheme, like mapId, must be chosen when the 2D map is created.
    options.colorScheme = view.colorScheme;
  }

  return options;
}

function attachPanelMapListeners(panel) {
  attachScaleProbe(panel);
  panel.map.addListener("idle", () => {
    keepPanelAtSelectedScale(panel);
    updatePanelOverlays(panel);
    updateScaleBar(panel);
    updatePanelFooter(panel);
  });
}

function switchMapView(panel, viewKey) {
  const view = MAP_VIEWS[viewKey];

  if (!view) {
    setStatus("That map view is not configured.", true);
    return;
  }

  const oldMap = panel.map;
  const center = oldMap.getCenter();
  const currentZoom = oldMap.getZoom();

  if (!center) return;

  const mapElement = panel.card.querySelector(".map");

  // A 2D Google Map's Map ID cannot be changed after creation,
  // so switching to/from a cloud style creates a fresh map in
  // the same tile while preserving center and scale.
  panel.scaleProbe?.setMap(null);
  google.maps.event.clearInstanceListeners(oldMap);
  mapElement.replaceChildren();

  panel.map = new GoogleMap(
    mapElement,
    buildMapOptions(
      center,
      typeof currentZoom === "number"
        ? currentZoom
        : zoomForScale(center.lat(), getFeetPerInch()),
      viewKey
    )
  );

  panel.currentViewKey = viewKey;
  attachPanelMapListeners(panel);

  // Re-apply the exact selected ground scale after the map is recreated.
  applyScaleToPanel(panel);

  setStatus(`Map view changed to ${view.label}.`);
}

function addMapPanel(center) {
  const mapGrid = document.getElementById("map-grid");
  const template = document.getElementById("map-panel-template");
  const fragment = template.content.cloneNode(true);

  const card = fragment.querySelector(".map-card");
  const mapElement = fragment.querySelector(".map");
  const searchSlot = fragment.querySelector(".search-slot");
  const removeButton = fragment.querySelector(".remove-map");
  const coordinates = fragment.querySelector(".coordinates");
  const mapType = fragment.querySelector(".map-type");

  populateMapTypeSelect(mapType);

  const id = nextPanelId++;
  const initialCenter =
    center ||
    firstMapCenter() ||
    DEFAULT_LOCATIONS[0];

  card.dataset.panelId = String(id);
  mapGrid.appendChild(fragment);

  const mapShell = document.createElement("div");
  mapShell.className = "map-shell";

  mapElement.parentNode.insertBefore(mapShell, mapElement);
  mapShell.appendChild(mapElement);

  const overlayElements = new Map();

  for (const definition of OVERLAY_DEFINITIONS) {
    const overlay = document.createElement("div");

    overlay.className =
      `distance-overlay overlay-${definition.shape} overlay-${definition.key}`;

    overlay.dataset.overlayKey = definition.key;
    overlay.setAttribute("aria-hidden", "true");

    mapShell.appendChild(overlay);
    overlayElements.set(definition.key, overlay);
  }

  const scaleBar = createScaleBar();
  mapShell.appendChild(scaleBar.root);

  const initialViewKey = "hybrid";

  const map = new GoogleMap(
    mapElement,
    buildMapOptions(
      initialCenter,
      Math.max(0, Math.min(22, zoomForScale(
        initialCenter.lat,
        getFeetPerInch()
      ))),
      initialViewKey
    )
  );

  mapType.value = initialViewKey;

  const autocomplete = new PlaceAutocompleteElement();
  autocomplete.placeholder = "Search for a place";
  searchSlot.appendChild(autocomplete);

  const panel = {
    id,
    card,
    map,
    coordinates,
    overlayElements,
    scaleBar,
    currentViewKey: initialViewKey
  };

  panels.set(id, panel);

  autocomplete.addEventListener(
    "gmp-select",
    async (event) => {
      try {
        const place =
          event.placePrediction.toPlace();

        await place.fetchFields({
          fields: [
            "displayName",
            "formattedAddress",
            "location"
          ]
        });

        if (!place.location) {
          setStatus(
            "That search result did not include a location.",
            true
          );
          return;
        }

        panel.map.setCenter(place.location);
        applyScaleToPanel(panel);

        setStatus(
          `Moved a map to ${
            place.displayName ||
            place.formattedAddress ||
            "the selected place"
          }.`
        );
      } catch (error) {
        console.error(error);

        setStatus(
          "The selected place could not be loaded.",
          true
        );
      }
    }
  );

  attachPanelMapListeners(panel);

  mapType.addEventListener(
    "change",
    () => {
      switchMapView(panel, mapType.value);
    }
  );

  removeButton.addEventListener(
    "click",
    () => {
      if (panels.size === 1) {
        setStatus(
          "Keep at least one map open.",
          true
        );
        return;
      }

      panel.scaleProbe?.setMap(null);
      google.maps.event.clearInstanceListeners(panel.map);
      panels.delete(id);
      card.remove();
      setStatus("Map removed.");
    }
  );

  updatePanelOverlays(panel);
  updateScaleBar(panel);
  updatePanelFooter(panel);
}

function createScaleBar() {
  const root = document.createElement("div");
  root.className = "custom-scale-bar";
  root.setAttribute(
    "aria-label",
    "One inch map scale bar"
  );

  const label = document.createElement("div");
  label.className = "custom-scale-label";

  const line = document.createElement("div");
  line.className = "custom-scale-line";

  root.append(label, line);

  return {
    root,
    label,
    line
  };
}

function firstMapCenter() {
  const firstPanel =
    panels.values().next().value;

  if (!firstPanel) return null;

  const center =
    firstPanel.map.getCenter();

  return center
    ? {
        lat: center.lat(),
        lng: center.lng()
      }
    : null;
}

function applyScaleToPanel(panel) {
  panel.lastZoomRequest = null;
  panel.scaleAttempts = 0;
  keepPanelAtSelectedScale(panel);
  updatePanelOverlays(panel);
  updateScaleBar(panel);
  updatePanelFooter(panel);
}

function applyScaleToAllMaps() {
  if (!validScaleInput()) {
    setStatus("Enter a positive scale value.", true);
    return;
  }
  for (const panel of panels.values()) applyScaleToPanel(panel);
  setStatus("Requested " + scaleText() + " for every map. Check each map’s scale status.");
}

function keepPanelAtSelectedScale(panel) {
  const center = panel.map.getCenter();
  const current = panel.map.getZoom();
  if (!center || !Number.isFinite(current)) return;
  const desired = getFeetPerInch();
  const actual = measuredFeetPerInch(panel);
  if (actual !== null && Math.abs(actual / desired - 1) <= SCALE_TOLERANCE) {
    panel.lastZoomRequest = null;
    panel.scaleAttempts = 0;
    return;
  }
  // Calibrate against the live projection if available. A zoom increment of
  // log2(actual/desired) corrects the ground metres per CSS pixel.
  const target = actual !== null ? current + Math.log2(actual / desired) : zoomForScale(center.lat(), desired);
  if (!Number.isFinite(target)) return;
  const clamped = Math.max(0, Math.min(22, target));
  const signature = [center.lat().toFixed(6), desired.toPrecision(12)].join("/");
  if (panel.scaleSignature !== signature) {
    panel.scaleSignature = signature;
    panel.scaleAttempts = 0;
    panel.lastZoomRequest = null;
  }
  const request = [clamped.toFixed(7), current.toFixed(7)].join("/");
  // Bound retries so unavailable fractional zoom or map limits cannot loop.
  if (Math.abs(current - clamped) > 0.0001 && panel.lastZoomRequest !== request && (panel.scaleAttempts || 0) < 4) {
    panel.lastZoomRequest = request;
    panel.scaleAttempts = (panel.scaleAttempts || 0) + 1;
    panel.map.setZoom(clamped);
  }
}

function updatePanelOverlays(panel) {
  for (const definition of OVERLAY_DEFINITIONS) {
    const overlay =
      panel.overlayElements.get(
        definition.key
      );

    if (!overlay) continue;

    if (!overlayIsEnabled(definition.key)) {
      overlay.hidden = true;
      continue;
    }

    const radiusPx =
      radiusPixelsForMiles(
        definition.miles, measuredFeetPerInch(panel) || getFeetPerInch()
      );

    overlay.hidden = false;

    if (definition.shape === "circle") {
      const diameterPx =
        radiusPx * 2 + 6; // CSS border centreline represents the radius

      overlay.style.width =
        `${diameterPx}px`;

      overlay.style.height =
        `${diameterPx}px`;
    }

    if (definition.shape === "diamond") {
      /*
        A rotated square with side s has
        center-to-vertex distance s / sqrt(2).

        Therefore:
        s = radius * sqrt(2)

        This makes the diamond's POINTS
        exactly 1/4 mile or 1/2 mile
        from the center.
      */
      const sidePx =
        radiusPx * Math.SQRT2 + 6;

      overlay.style.width =
        `${sidePx}px`;

      overlay.style.height =
        `${sidePx}px`;
    }
  }
}

function updateAllOverlays() {
  for (const panel of panels.values()) {
    updatePanelOverlays(panel);
  }
}

function updateScaleBar(panel) {
  if (!panel.scaleBar) return;
  const actual = measuredFeetPerInch(panel);
  panel.scaleBar.label.textContent = actual === null ? "Scale checking…" : scaleText(scaleError(panel) <= SCALE_TOLERANCE ? getFeetPerInch() : actual);
  panel.scaleBar.line.style.width = scaleUnit === "m-cm" ? "1cm" : "1in";
  if (scaleUnit === "ratio" && actual !== null) panel.scaleBar.label.textContent += " · 1 in = " + actual.toLocaleString(undefined, {maximumSignificantDigits: 6}) + " ft";
}

function updatePanelFooter(panel) {
  const center = panel.map.getCenter();
  if (!center) return;
  const actual = measuredFeetPerInch(panel);
  const checked = scaleError(panel) <= SCALE_TOLERANCE;
  panel.coordinates.textContent = center.lat().toFixed(5) + ", " + center.lng().toFixed(5)
    + " · " + (actual === null ? "Checking scale…" : checked ? scaleText() + " ✓" : "Scale mismatch: " + scaleText(actual));
  panel.card.dataset.scaleVerified = String(checked);
}

function getSelectedPrintSheet() {
  const paperKey =
    document.getElementById("print-paper")?.value || "letter";

  const orientation =
    document.getElementById("print-orientation")?.value || "portrait";

  const paper = PRINT_PAPERS[paperKey] || PRINT_PAPERS.letter;

  const pageWidth =
    orientation === "landscape" ? paper.height : paper.width;

  const pageHeight =
    orientation === "landscape" ? paper.width : paper.height;

  const mapWidth = Math.max(
    1,
    pageWidth - PRINT_MARGIN_IN * 2
  );

  const mapHeight = Math.max(
    1,
    pageHeight - PRINT_MARGIN_IN * 2 - PRINT_FOOTER_ALLOWANCE_IN - PRINT_SAFETY_IN
  );

  return {
    paper,
    orientation,
    pageWidth,
    pageHeight,
    mapWidth,
    mapHeight
  };
}

function installDynamicPageRule(sheet) {
  let style = document.getElementById("dynamic-print-page-style");

  if (!style) {
    style = document.createElement("style");
    style.id = "dynamic-print-page-style";
    document.head.appendChild(style);
  }

  style.textContent = `
    @page {
      size: ${sheet.pageWidth}in ${sheet.pageHeight}in;
      margin: ${PRINT_MARGIN_IN}in;
    }
  `;
}

function rememberPrintState() {
  if (printRestoreState) return;

  printRestoreState = Array.from(panels.values()).map((panel) => {
    const center = panel.map.getCenter();

    return {
      panel,
      center: center
        ? { lat: center.lat(), lng: center.lng() }
        : null
    };
  });
}

function restoreAfterPrint() {
  if (!printRestoreState) return;

  document.body.classList.remove("print-preparing");
  document.getElementById("dynamic-print-page-style")?.remove();

  for (const item of printRestoreState) {
    if (item.center) {
      item.panel.map.setCenter(item.center);
    }

    google.maps.event.trigger(item.panel.map, "resize");
    applyScaleToPanel(item.panel);
  }

  printRestoreState = null;
}

function waitForMapIdle(panel, timeoutMs = 3500) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (idle) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      listener.remove();
      resolve(idle);
    };
    const listener = google.maps.event.addListenerOnce(panel.map, "idle", () => finish(true));
    const timer = window.setTimeout(() => finish(false), timeoutMs);
  });
}

function nextFrame() {
  return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}
function isPrintFrameCorrect(panel, sheet) {
  const expectedWidth = sheet.mapWidth * CSS_PIXELS_PER_INCH;
  const expectedHeight = sheet.mapHeight * CSS_PIXELS_PER_INCH;
  return [panel.card.querySelector(".map-shell"), panel.map.getDiv()].every(element => {
    const rect = element.getBoundingClientRect();
    return Math.abs(rect.width - expectedWidth) < 0.1 && Math.abs(rect.height - expectedHeight) < 0.1;
  });
}
function updatePrintRulers() {
  const enabled = document.getElementById("print-ruler")?.checked;
  for (const panel of panels.values()) {
    let ruler = panel.card.querySelector(".print-calibration");
    if (!ruler) {
      ruler = document.createElement("div");
      ruler.className = "print-calibration";
      ruler.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="1.05in" height="0.15in" viewBox="0 0 100.8 14.4" aria-label="One inch between tick centers"><path d="M2.4 2V12M2.4 7H98.4M98.4 2V12" fill="none" stroke="black" stroke-width="1"/></svg><span>1 inch (25.4 mm)</span>';
      panel.card.querySelector(".map-footer").append(ruler);
    }
    ruler.hidden = !enabled;
  }
}

async function prepareMapsForPrint(sheet) {
  rememberPrintState();
  installDynamicPageRule(sheet);
  document.documentElement.style.setProperty("--print-map-width", sheet.mapWidth + "in");
  document.documentElement.style.setProperty("--print-map-height", sheet.mapHeight + "in");
  updatePrintRulers();
  document.body.classList.add("print-preparing");
  await nextFrame(); // commit exact map and footer dimensions before requesting redraw
  const waits = printRestoreState.map(({panel, center}) => {
    const idle = waitForMapIdle(panel);
    google.maps.event.trigger(panel.map, "resize");
    if (center) panel.map.setCenter(center);
    panel.map.setTilt(0);
    panel.map.setHeading(0);
    applyScaleToPanel(panel);
    return idle;
  });
  await Promise.all(waits);
  await nextFrame();
  // An idle event can precede a corrective zoom; poll the actual projection.
  const deadline = Date.now() + 4500;
  while (Date.now() < deadline && Array.from(panels.values()).some(panel =>
      scaleError(panel) > SCALE_TOLERANCE || !isPrintFrameCorrect(panel, sheet))) {
    await new Promise(resolve => setTimeout(resolve, 120));
  }
  const failed = Array.from(panels.values()).filter(panel =>
    scaleError(panel) > SCALE_TOLERANCE || !isPrintFrameCorrect(panel, sheet));
  if (failed.length) throw new Error("Scale or page dimensions could not be verified for map(s) " +
    failed.map(panel => panel.card.dataset.tileNumber || panel.id).join(", ") +
    ". Try another map view or a less extreme scale.");
  for (const panel of panels.values()) {
    updatePanelOverlays(panel);
    updateScaleBar(panel);
    updatePanelFooter(panel);
  }
}

async function exportMaps() {
  if (exporting) return;
  if (!validScaleInput()) return setStatus("Enter a positive scale value before exporting.", true);
  exporting = true;
  const button = document.getElementById("export-maps");
  button.disabled = true;
  const sheet = getSelectedPrintSheet();
  try {
    setStatus("Preparing and verifying each map at " + scaleText() + "…");
    await prepareMapsForPrint(sheet);
    setStatus("Verified map scale. Print at 100% / Actual size, matching paper and orientation; turn off headers and footers.");
    window.print();
  } catch (error) {
    restoreAfterPrint();
    setStatus(error.message, true);
  } finally {
    exporting = false;
    button.disabled = false;
  }
}

window.addEventListener("afterprint", restoreAfterPrint);
window.ScaleComparisons = {
  getFeetPerInch, scaleText, getSelectedPrintSheet, validScaleInput,
  getPanel: card => panels.get(Number(card.dataset.panelId)),
  scaleError, SCALE_TOLERANCE, toFeetPerInch, fromFeetPerInch,
  zoomForScale, groundFeetPerInch, radiusPixelsForMiles
};

function setStatus(
  message,
  isError = false
) {
  const status =
    document.getElementById("status");

  status.textContent = message;

  status.classList.toggle(
    "status-error",
    isError
  );
}
