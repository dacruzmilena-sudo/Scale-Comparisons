const APP_VERSION = "physical-scale-pavement-v5";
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
  },
  pavementMixed: { label: "White pavement", mapTypeId: "satellite" }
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
      "Ready — 8 map views loaded. Ground scale is checked against the rendered map."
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
    WhitePavement.schedule(panel);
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
  WhitePavement.detach(panel);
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
  panel.lastZoomRequest = null;
  panel.scaleAttempts = 0;
  panel.scaleSignature = null;
  attachPanelMapListeners(panel);
  WhitePavement.attach(panel);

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

      WhitePavement.detach(panel);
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
  setStatus("Scale verified. Loading pavement for the full print extent…");
  await Promise.all(Array.from(panels.values(), async panel => {
    try { await WhitePavement.preparePrint(panel); }
    catch(error) { throw Error("Map " + (panel.card.dataset.tileNumber || panel.id) + ": " + error.message); }
  }));
  await nextFrame();
  if(Array.from(panels.values()).some(panel => scaleError(panel)>SCALE_TOLERANCE || !isPrintFrameCorrect(panel,sheet))) throw Error("Map scale or page size changed during preparation. Please export again.");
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

// Independently sourced OpenStreetMap pavement geometry. No Google imagery is
// sampled or traced. Mapped outlines and estimated widths stay distinguishable.
const WhitePavement = (() => {
  const R = 6378137, DEG = Math.PI / 180, NS = "http://www.w3.org/2000/svg";
  const ROAD = "motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link";
  const ROAD_RE = new RegExp("^(" + ROAD + ")$");
  const WIDTHS = {motorway: 10, trunk: 10, primary: 10, secondary: 8, tertiary: 7,
    unclassified: 6, residential: 6, living_street: 5, service: 4, road: 6};
  const cache = new Map();
  // Private.coffee explicitly supports small projects; the previous public
  // FOSSGIS service discourages interactive third-party map apps.
  const PAVEMENT_ENDPOINT = "https://overpass.private.coffee/api/interpreter";
  const selected = panel => ["pavementMixed", "pavementMapped"].includes(panel.currentViewKey);
  const mixed = panel => panel.currentViewKey === "pavementMixed";
  const wrap = n => ((n + 180) % 360 + 360) % 360 - 180;
  const mercY = lat => (1 - Math.asinh(Math.tan(Math.max(-85.05112878, Math.min(85.05112878, lat))*DEG))/Math.PI)/2;
  const inverseY = y => Math.atan(Math.sinh(Math.PI*(1-2*y)))/DEG;
  const xy = (p, f) => [
    f.width/2 + wrap(p.lon - f.lng)/360*f.world,
    f.height/2 + (mercY(p.lat)-mercY(f.lat))*f.world
  ];
  const meterPixels = (m, lat, world) => m*world/(2*Math.PI*R*Math.cos(lat*DEG));
  const widthMeters = tags => {
    const raw = String(tags.width || tags["width:carriageway"] || tags.est_width || "").trim();
    let match = raw.match(/^(\d+(?:\.\d+)?)\s*(?:m|meters?|metres?)?$/i);
    let w = match ? Number(match[1]) : NaN;
    if (!match && (match = raw.match(/^(\d+(?:\.\d+)?)\s*(?:ft|feet|')\s*(?:(\d+(?:\.\d+)?)\s*(?:in|")?)?$/i))) {
      w = Number(match[1])*0.3048 + Number(match[2] || 0)*0.0254;
    }
    if (w >= 1 && w <= 80) return w;
    const lanes = Number(tags.lanes);
    if (Number.isInteger(lanes) && lanes >= 1 && lanes <= 16) return lanes * 3.3;
    const type = (tags.highway || "").replace(/_link$/, "");
    if (tags.highway?.endsWith("_link") || tags.oneway === "yes") return Math.min(WIDTHS[type] || 6, 4.5);
    return WIDTHS[type] || 6;
  };
  const allowed = tags => {
    if (!ROAD_RE.test(tags["area:highway"] || tags.highway || "")) return false;
    if (["parking_aisle", "driveway", "alley", "drive-through", "emergency_access"].includes(tags.service)) return false;
    if (["yes","building_passage","culvert"].includes(tags.tunnel) || tags.location === "underground") return false;
    if (/^(unpaved|gravel|fine_gravel|ground|dirt|earth|sand|mud|grass|compacted|woodchips|rock|pebblestone)$/.test(tags.surface || "")) return false;
    return true;
  };
  const valid = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lon);
  const same = (a,b) => a && b && a.lat===b.lat && a.lon===b.lon;
  const closed = a => a.length >= 4 && same(a[0],a[a.length-1]);
  const geom = a => Array.isArray(a) && a.every(valid) ? a : [];
  function joinRings(parts) {
    const remaining = parts.map(p=>p.slice()).filter(p=>p.length>=2), rings=[];
    while (remaining.length) {
      let ring=remaining.pop();
      while (!closed(ring)) {
        const end=ring[ring.length-1];
        const i=remaining.findIndex(p=>same(p[0],end)||same(p[p.length-1],end));
        if(i<0) break;
        let p=remaining.splice(i,1)[0];
        if(!same(p[0],end)) p.reverse();
        ring=ring.concat(p.slice(1));
      }
      if(closed(ring)) rings.push(ring);
    }
    return rings;
  }
  // All longitudes normalized relative to the test point, including dateline rings.
  function inRing(p, ring) {
    let inside=false;
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const a=ring[i], b=ring[j], ax=wrap(a.lon-p.lon), bx=wrap(b.lon-p.lon);
      if ((a.lat>p.lat)!==(b.lat>p.lat) && 0 < ax+(bx-ax)*(p.lat-a.lat)/(b.lat-a.lat)) inside=!inside;
    }
    return inside;
  }
  function parse(elements) {
    const outlines=[], lines=[], seen=new Set();
    for(const e of elements){
      const t=e.tags||{}, id=e.type+"/"+e.id;
      if(seen.has(id)||!allowed(t)) continue;
      seen.add(id);
      if(e.type==="relation" && (t.type==="multipolygon" || t.type==="boundary") && (t["area:highway"] || t.area==="yes")){
        const members=e.members||[];
        const outer=joinRings(members.filter(m=>m.type==="way" && m.role!=="inner").map(m=>geom(m.geometry)));
        const inner=joinRings(members.filter(m=>m.type==="way" && m.role==="inner").map(m=>geom(m.geometry)));
        for(const ring of outer) outlines.push([ring,...inner.filter(h=>inRing(h[0],ring))]);
      } else if(e.type==="way"){
        const g=geom(e.geometry);
        if((t["area:highway"]||t.area==="yes") && closed(g)) outlines.push([g]);
        else if(!t["area:highway"] && t.area!=="yes" && g.length>=2) lines.push({points:g,width:widthMeters(t)});
      }
    }
    // Suppress fallback centerlines where mapped pavement exists. Segment samples
    // are only used near mapped polygons; original polygon holes stay unfilled.
    if(!outlines.length) return {outlines,lines};
    const boxes=outlines.map(rings=>{
      let south=90,north=-90,west=180,east=-180;
      for(const p of rings[0]){south=Math.min(south,p.lat);north=Math.max(north,p.lat);west=Math.min(west,p.lon);east=Math.max(east,p.lon);}
      return {rings,south,north,west,east};
    });
    const uncovered=[];
    for(const line of lines){
      let part=[];
      const flush=()=>{if(part.length>=2) uncovered.push({points:part,width:line.width});part=[];};
      for(let i=1;i<line.points.length;i++){
        const a=line.points[i-1],b=line.points[i], delta=wrap(b.lon-a.lon);
        const candidates=boxes.filter(o=>Math.max(a.lat,b.lat)>=o.south && Math.min(a.lat,b.lat)<=o.north &&
          (Math.abs(delta-(b.lon-a.lon))>1 || o.east-o.west>180 || (Math.max(a.lon,b.lon)>=o.west && Math.min(a.lon,b.lon)<=o.east)));
        const metres=Math.hypot((b.lat-a.lat)*DEG*R,delta*DEG*R*Math.cos(a.lat*DEG));
        const n=candidates.length?Math.max(1,Math.min(1000,Math.ceil(metres/8))):1;
        const at=k=>({lat:a.lat+(b.lat-a.lat)*k,lon:wrap(a.lon+delta*k)});
        for(let j=0;j<n;j++){
          if(candidates.some(o=>inRing(at((j+0.5)/n),o.rings[0]))) {flush();continue;}
          if(!part.length) part.push(at(j/n));
          part.push(at((j+1)/n));
        }
      }
      flush();
    }
    return {outlines,lines:uncovered};
  }
  function frame(panel,width,height,actual=false){
    const center=panel.map.getCenter();
    if(!center) throw Error("Map center is not ready.");
    const rect=panel.map.getDiv().getBoundingClientRect();
    const lat=center.lat(), lng=center.lng();
    const world=actual ? panel.scaleProbe?.getProjection()?.getWorldWidth() : 256*2**zoomForScale(lat,getFeetPerInch());
    if(!Number.isFinite(world)||world<=0) throw Error("Map projection is not ready.");
    return {lat,lng,width:width??rect.width,height:height??rect.height,world};
  }
  function bounds(f){
    const mpp=2*Math.PI*R*Math.cos(f.lat*DEG)/f.world;
    const w=f.width*mpp/1000,h=f.height*mpp/1000;
    if(w>35||h>35||w*h>600 || Math.abs(f.lat)>84) throw Error("Pavement view is too large. Use a closer scale or smaller sheet (max 35 km wide/high, 600 km²).");
    const pad=200/mpp, dx=(f.width/2+pad)/f.world*360, dy=(f.height/2+pad)/f.world;
    const roundDown=n=>Math.floor(n*200)/200, roundUp=n=>Math.ceil(n*200)/200;
    const south=Math.max(-85,roundDown(inverseY(mercY(f.lat)+dy)));
    const north=Math.min(85,roundUp(inverseY(mercY(f.lat)-dy)));
    const west=roundDown(f.lng-dx),east=roundUp(f.lng+dx);
    if(west<-180) return [[south,west+360,north,180],[south,-180,north,east]];
    if(east>180) return [[south,west,north,180],[south,-180,north,east-360]];
    return [[south,west,north,east]];
  }
  function query(boxes,withEstimates=true){
    const parts=boxes.flatMap(box=>{
      const b="("+box.join(",")+")";
      return [
        'way["highway"~"^('+ROAD+')$"]'+(withEstimates?'':'["area"="yes"]')+b+';',
        'way["area:highway"~"^('+ROAD+')$"]'+b+';',
        'relation["area:highway"~"^('+ROAD+')$"]'+b+';',
        'relation["highway"~"^('+ROAD+')$"]["area"="yes"]'+b+';'
      ];
    });
    return "[out:json][timeout:22];("+parts.join("")+");out geom;";
  }
  // OpenFreeMap is an independent, prebuilt OSM source. It supplies road
  // centerlines, not surveyed pavement boundaries. Use only in estimated mode.
  const tileCache=new Map(), TILE_Z=14, TILE_LIMIT=48;
  function pbfFields(bytes){
    let i=0;
    function uint(){let n=0,m=1,c;do{if(i>=bytes.length||m>2**70)throw Error("Invalid vector tile.");c=bytes[i++];n+=(c&127)*m;m*=128;}while(c&128);return n;}
    const out=[];
    while(i<bytes.length){
      const tag=uint(),wire=tag%8,num=Math.floor(tag/8);
      if(wire===0)out.push({num,wire,value:uint()});
      else if(wire===2){const len=uint();if(i+len>bytes.length)throw Error("Truncated vector tile.");out.push({num,wire,value:bytes.subarray(i,i+len)});i+=len;}
      else if(wire===1||wire===5){const len=wire===1?8:4;if(i+len>bytes.length)throw Error("Truncated vector tile.");out.push({num,wire,value:bytes.subarray(i,i+len)});i+=len;}
      else throw Error("Unsupported vector tile encoding.");
    }
    return out;
  }
  function packed(bytes){
    if(!bytes)return [];
    let n=0,m=1,values=[];
    for(const c of bytes){n+=(c&127)*m;if(c&128)m*=128;else{values.push(n);n=0;m=1;}}
    if(m!==1)throw Error("Truncated vector geometry.");
    return values;
  }
  const utf8=bytes=>new TextDecoder().decode(bytes);
  function tileLines(bytes,tileX,tileY,z=TILE_Z){
    const lines=[],n=2**z;
    const point=(x,y,extent)=>({lon:wrap((tileX+x/extent)/n*360-180),lat:inverseY((tileY+y/extent)/n)});
    const signed=v=>v%2?-(v+1)/2:v/2;
    for(const field of pbfFields(bytes)){
      if(field.num!==3||field.wire!==2)continue;
      const fields=pbfFields(field.value);
      const name=fields.find(x=>x.num===1);
      if(!name||utf8(name.value)!=="transportation")continue;
      const extent=fields.find(x=>x.num===5)?.value||4096;
      const keys=fields.filter(x=>x.num===3).map(x=>utf8(x.value));
      const values=fields.filter(x=>x.num===4).map(x=>{
        const v=pbfFields(x.value)[0];
        if(!v)return "";
        if(v.num===1&&v.wire===2)return utf8(v.value);
        if(v.num===6)return signed(v.value);
        if(v.wire===0)return String(v.value);
        return "";
      });
      for(const feature of fields.filter(x=>x.num===2)){
        const f=pbfFields(feature.value);
        if(f.find(x=>x.num===3)?.value!==2)continue; // line features only
        const tags={},pairs=packed(f.find(x=>x.num===2)?.value);
        for(let k=0;k+1<pairs.length;k+=2)tags[keys[pairs[k]]]=values[pairs[k+1]];
        let type=ROAD_RE.test(tags.subclass||"")?tags.subclass:tags.class;
        if(type==="minor")type="residential";
        if(tags.ramp==="1"&&["motorway","trunk","primary","secondary","tertiary"].includes(type))type+="_link";
        const attributes={...tags,highway:type,tunnel:tags.brunnel==="tunnel"?"yes":""};
        if(!allowed(attributes))continue;
        const commands=packed(f.find(x=>x.num===4)?.value);
        let x=0,y=0,i=0,pts=[];
        function emit(){if(pts.length>1)lines.push({points:pts,width:widthMeters(attributes)});pts=[];}
        while(i<commands.length){
          const cmd=commands[i++],id=cmd%8,count=Math.floor(cmd/8);
          if((id!==1&&id!==2)||count===0||i+count*2>commands.length)break;
          for(let k=0;k<count;k++){
            x+=signed(commands[i++]);y+=signed(commands[i++]);
            if(id===1)emit();
            pts.push(point(x,y,extent));
          }
        }
        emit();
      }
    }
    return lines;
  }
  function vectorTiles(boxes){
    const n=2**TILE_Z,items=new Map();
    for(const [south,west,north,east] of boxes){
      const x0=Math.max(0,Math.floor((west+180)/360*n)),x1=Math.min(n-1,Math.floor((east+180)/360*n));
      const y0=Math.max(0,Math.floor(mercY(north)*n)),y1=Math.min(n-1,Math.floor(mercY(south)*n));
      if((x1-x0+1)*(y1-y0+1)>TILE_LIMIT)throw Error("Pavement fallback covers too large an area. Zoom closer.");
      for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)items.set(x+"/"+y,{x,y});
    }
    if(items.size>TILE_LIMIT)throw Error("Pavement fallback covers too large an area. Zoom closer.");
    return [...items.values()];
  }
  async function loadTile(tile){
    const key=tile.x+"/"+tile.y;
    if(tileCache.has(key))return tileCache.get(key);
    const task=(async()=>{
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
      try{
        const url="https://tiles.openfreemap.org/planet/latest/"+TILE_Z+"/"+key+".pbf";
        const res=await fetch(url,{signal:controller.signal,credentials:"omit"});
        if(!res.ok)throw Error("Road tile service returned HTTP "+res.status+".");
        let bytes=new Uint8Array(await res.arrayBuffer());
        if(bytes[0]===31&&bytes[1]===139){
          if(typeof DecompressionStream==="undefined")throw Error("Browser cannot decompress road tiles.");
          bytes=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
        }
        return tileLines(bytes,tile.x,tile.y);
      }catch(e){
        if(controller.signal.aborted)throw Error("Road tile request timed out.");
        throw e;
      }finally{clearTimeout(timer);}
    })();
    tileCache.set(key,task);
    task.catch(()=>{if(tileCache.get(key)===task)tileCache.delete(key);});
    if(tileCache.size>80)tileCache.delete(tileCache.keys().next().value);
    return task;
  }
  async function fallbackData(boxes){
    const tiles=vectorTiles(boxes),lines=[];
    // Keep simultaneous public tile requests bounded; fail the whole frame
    // rather than silently export an incomplete set.
    for(let i=0;i<tiles.length;i+=4){
      const results=await Promise.all(tiles.slice(i,i+4).map(loadTile));
      for(const result of results)lines.push(...result);
    }
    return {outlines:[],lines,source:"openfreemap"};
  }
  let detailActive=0, detailCooldownUntil=0;
  async function detailedData(boxes,withEstimates,timeoutMs=8000){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
    try{
      const res=await fetch(PAVEMENT_ENDPOINT,{
        method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},
        body:"data="+encodeURIComponent(query(boxes,withEstimates)),signal:controller.signal,credentials:"omit"
      });
      if(!res.ok)throw Error(res.status===429?"Pavement service is busy.":"Pavement service is unavailable.");
      const json=await res.json();
      if(!Array.isArray(json.elements)||json.remark)throw Error("Pavement data is incomplete.");
      return {...parse(json.elements),source:"overpass"};
    }catch(e){
      if(controller.signal.aborted||e.name==="AbortError"||e.name==="TimeoutError")throw Error("Pavement request timed out.");
      throw e;
    }finally{clearTimeout(timer);}
  }
  async function fetchData(boxes,withEstimates=true,refresh=false,onPreview){
    const key=(withEstimates?"mixed:":"mapped:")+JSON.stringify(boxes);
    if(refresh)cache.delete(key);
    let task=cache.get(key);
    if(!task){
      const entry={preview:null,promise:null,listeners:new Set()};
      entry.promise=(async()=>{
        if(!withEstimates)return detailedData(boxes,false);
        // Fetch cached vector road tiles immediately, independent of the detailed
        // service. At neighborhood/block scales try the original OSM geometry
        // concurrently to improve alignment and use tagged widths where available.
        const close=boxes.every(b=>(b[2]-b[0])<=0.06 && (b[3]-b[1])<=0.06);
        const tryDetail=(close||refresh)&&detailActive<2&&(refresh||Date.now()>=detailCooldownUntil);
        const tiles=fallbackData(boxes).then(data=>{
          entry.preview=data;
          for(const notify of entry.listeners)notify(data);
          return data;
        });
        // Attach a handler immediately even when the detailed request finishes first.
        tiles.catch(()=>{});
        if(!tryDetail)return tiles;
        detailActive++;
        const detail=detailedData(boxes,true).catch(()=>{
          detailCooldownUntil=Date.now()+60000;
          return null;
        }).finally(()=>{detailActive--;});
        const result=await detail;
        if(result&&(result.lines.length||result.outlines.length))return result;
        return tiles;
      })();
      task=entry;cache.set(key,entry);
      entry.promise.catch(()=>{if(cache.get(key)===entry)cache.delete(key);});
      if(cache.size>18)cache.delete(cache.keys().next().value);
    }
    // The preview uses the very same tile cache across adjacent scales and maps.
    // It is only rendered for this request's active viewport.
    if(onPreview&&withEstimates){
      if(task.preview)onPreview(task.preview);
      else task.listeners.add(onPreview);
    }
    try{return await task.promise;}finally{task.listeners.delete(onPreview);}

  }
  function markup(data,f,withEstimates){
    const num=n=>Number(n.toFixed(3));
    const path=points=>points.map((p,i)=>{
      const [x,y]=xy(p,f);return (i?"L":"M")+num(x)+" "+num(y);
    }).join("");
    const intersects=(points,pad=0)=>{
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
      for(const p of points){
        const [x,y]=xy(p,f);
        minX=Math.min(minX,x);maxX=Math.max(maxX,x);
        minY=Math.min(minY,y);maxY=Math.max(maxY,y);
      }
      return maxX>=-pad&&minX<=f.width+pad&&maxY>=-pad&&minY<=f.height+pad;
    };
    const mapped=data.outlines.filter(rings=>intersects(rings[0])).map(rings=>'<path fill="#fff" fill-rule="evenodd" d="'+rings.map(r=>path(r)+"Z").join("")+'"/>').join("");
    const approx=withEstimates?data.lines.map(line=>{
      const width=meterPixels(line.width,line.points[Math.floor(line.points.length/2)].lat,f.world);
      if(!intersects(line.points,width/2))return "";
      return '<path fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" stroke-width="'+num(width)+'" d="'+path(line.points)+'"/>';
    }).join(""):"";
    return '<g class="estimated-road-widths">'+approx+'</g><g class="mapped-pavement-outlines">'+mapped+'</g>';
  }
  const label=data=>!data.outlines.length&&!data.lines.length?"No road data here":data.outlines.length?"White pavement · widths may be estimated":"White pavement · estimated widths";
  function status(panel,msg,error=false){
    const s=panel.pavementState;
    if(!s) return;
    s.message.textContent=msg;
    s.badge.classList.toggle("pavement-error",error);
    s.actions.hidden=!error;
  }
  function detach(panel){
    const s=panel.pavementState;
    if(!s)return;
    clearTimeout(s.timer);
    s.overlay.setMap(null);
    s.badge.remove();
    panel.pavementState=null;
  }
  function attach(panel){
    if(!selected(panel))return;
    const badge=document.createElement("div"), message=document.createElement("div"), credit=document.createElement("a");
    badge.className="pavement-status";credit.href="https://www.openstreetmap.org/copyright";
    credit.target="_blank";credit.rel="noopener";credit.textContent="© OpenStreetMap contributors · osm.org/copyright";
    const actions=document.createElement("div"), retry=document.createElement("button"), fallback=document.createElement("button");
    actions.className="pavement-actions";actions.hidden=true;
    retry.type="button";retry.textContent="Retry pavement";
    fallback.type="button";fallback.textContent="Use Terrain";
    actions.append(retry,fallback);
    badge.append(message,credit,actions);
    panel.card.querySelector(".map-shell").append(badge);
    const overlay=new google.maps.OverlayView();
    const state={badge,message,credit,actions,retry,overlay,data:null,key:null,serial:0,timer:null,pendingKey:null,pending:null,failedKey:null,failedMessage:null};
    panel.pavementState=state;
    retry.addEventListener("click",()=>{
      try{ensure(panel,frame(panel,undefined,undefined,true),true).catch(()=>{});}
      catch(e){status(panel,"White pavement unavailable here.",true);}
    });
    fallback.addEventListener("click",()=>{
      const select=panel.card.querySelector(".map-type");
      if(select){select.value="terrain";select.dispatchEvent(new Event("change",{bubbles:true}));}
    });
    overlay.onAdd=()=>{
      const svg=document.createElementNS(NS,"svg");
      svg.style.cssText="position:absolute;pointer-events:none;overflow:hidden;display:block;print-color-adjust:exact;";
      svg.setAttribute("aria-hidden","true");
      overlay.getPanes().overlayLayer.append(svg);
      state.svg=svg;
    };
    overlay.draw=()=>{
      if(!state.svg||!state.data)return;
      try{
        const f=frame(panel,undefined,undefined,true);
        const point=overlay.getProjection().fromLatLngToDivPixel(panel.map.getCenter());
        if(!point)return;
        const svg=state.svg;
        svg.style.left=(point.x-f.width/2)+"px";svg.style.top=(point.y-f.height/2)+"px";
        svg.setAttribute("width",f.width);svg.setAttribute("height",f.height);
        svg.setAttribute("viewBox","0 0 "+f.width+" "+f.height);
        svg.innerHTML=markup(state.data,f,mixed(panel));
      }catch{}
    };
    overlay.onRemove=()=>state.svg?.remove();
    overlay.setMap(panel.map);
    status(panel,"Loading pavement…");
    schedule(panel);
  }
  async function ensure(panel,f,force=false){
    const s=panel.pavementState;
    if(!s)return;
    clearTimeout(s.timer);
    let boxes;
    try{boxes=bounds(f);}catch(e){status(panel,e.message,true);throw e;}
    const key=JSON.stringify(boxes);
    if(s.key===key && s.data && !s.pending && !force){s.overlay.draw();return s.data;}
    const refresh=force;
    if(s.pendingKey===key && s.pending)return s.pending;
    // Repeated map idle events must not endlessly retry a failing public API.
    // A different viewport, explicit Retry, or export can request fresh data.
    if(!force && s.failedKey===key){status(panel,s.failedMessage,true);throw Error(s.failedMessage);}
    const serial=++s.serial;
    status(panel,"Loading pavement…");
    // Leave existing geometry visible while zooming or loading nearby data.
    s.key=null;
    s.overlay.draw();
    s.pendingKey=key;
    const pending=(async()=>{
      try{
        const show=(data,preview=false)=>{
          if(panel.pavementState!==s||s.serial!==serial)return;
          s.data=data;
          if(!preview){s.key=key;s.failedKey=null;s.failedMessage=null;}
          s.overlay.draw();
          s.credit.textContent=data.source==="openfreemap"?"OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors":"© OpenStreetMap contributors";
          status(panel, label(data));
        };
        const data=await fetchData(boxes,mixed(panel),refresh,preview=>show(preview,true));
        if(panel.pavementState!==s||s.serial!==serial)return data;
        show(data);
        return data;
      }catch(e){
        if(panel.pavementState===s&&s.serial===serial){
          s.data=null;s.key=null;if(s.svg)s.svg.innerHTML="";
          s.failedKey=key;s.failedMessage="White pavement unavailable here.";
          status(panel,s.failedMessage,true);
        }
        throw e;
      }finally{
        if(panel.pavementState===s&&s.serial===serial){s.pendingKey=null;s.pending=null;}
      }
    })();
    s.pending=pending;
    return pending;
  }
  function schedule(panel){
    const s=panel.pavementState;
    if(!s || document.body.classList.contains("print-preparing"))return;
    clearTimeout(s.timer);
    s.timer=setTimeout(()=>{
      try{ensure(panel,frame(panel,undefined,undefined,true)).catch(()=>{});}
      catch(e){status(panel,"White pavement unavailable here.",true);}
    },650);
  }
  async function preparePrint(panel){
    if(!selected(panel))return;
    const f=frame(panel,undefined,undefined,true);
    await ensure(panel,f,Boolean(panel.pavementState?.failedKey));
    // Ensure a fresh, complete query for the actual print extent.
    if(panel.pavementState?.key!==JSON.stringify(bounds(frame(panel,undefined,undefined,true))))throw Error("Pavement map changed while preparing print.");
  }
  async function svgFor(panel,w,h){
    if(!selected(panel))return "";
    const f=frame(panel,w,h,false), data=await fetchData(bounds(f),mixed(panel));
    return '<defs><clipPath id="pavement-frame"><rect width="'+w+'" height="'+h+'"/></clipPath></defs><g id="white-pavement" clip-path="url(#pavement-frame)">'+markup(data,f,mixed(panel))+'</g>'+
      '<g id="pavement-attribution"><rect x="2" y="'+Math.max(0,h-30)+'" width="270" height="28" fill="#fff" fill-opacity="0.92"/>'+
      '<text x="6" y="'+Math.max(10,h-18)+'" font-size="9" fill="#111">© OpenStreetMap contributors · '+(data.source==="openfreemap"?"estimated widths only":mixed(panel)?"estimated widths included":"mapped only")+'</text><text x="6" y="'+Math.max(20,h-7)+'" font-size="8" fill="#111">'+(data.source==="openfreemap"?"OpenFreeMap · © OpenMapTiles · openstreetmap.org/copyright":"openstreetmap.org/copyright")+'</text></g>';
  }
  return {selected,attach,detach,schedule,preparePrint,svgFor,frame,bounds,query,parse,widthMeters,markup,xy,meterPixels,joinRings,tileLines,vectorTiles,fetchData};
})();
window.ScaleComparisons.pavement = WhitePavement;
