(() => {
  const CSS_PIXELS_PER_INCH = 96;
  const FEET_PER_MILE = 5280;

  const OVERLAYS = [
    {
      checkboxId: "overlay-quarter-circle",
      name: "Quarter Mile Circle",
      miles: 0.25,
      shape: "circle"
    },
    {
      checkboxId: "overlay-quarter-diamond",
      name: "Quarter Mile Diamond",
      miles: 0.25,
      shape: "diamond"
    },
    {
      checkboxId: "overlay-half-circle",
      name: "Half Mile Circle",
      miles: 0.5,
      shape: "circle"
    },
    {
      checkboxId: "overlay-half-diamond",
      name: "Half Mile Diamond",
      miles: 0.5,
      shape: "diamond"
    }
  ];

  function getFeetPerInch() {
    return window.ScaleComparisons.getFeetPerInch();
  }
  function radiusPixels(miles) {
    return window.ScaleComparisons.radiusPixelsForMiles(miles);
  }

  function isEnabled(checkboxId) {
    const checkbox = document.getElementById(checkboxId);
    return Boolean(checkbox?.checked);
  }

  function escapeXml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&apos;");
  }

  function shapeSvg(definition, cx, cy) {
    const r = radiusPixels(definition.miles);

    const common =
      `fill="none" ` +
      `stroke="#ffffff" ` +
      `stroke-width="6" ` +
      `stroke-dasharray="18 12" ` +
      `stroke-linecap="butt" ` +
      `stroke-linejoin="miter"`;

    if (definition.shape === "circle") {
      return `
        <g id="${escapeXml(definition.name.replaceAll(" ", "-").toLowerCase())}">
          <circle
            cx="${cx}"
            cy="${cy}"
            r="${r}"
            ${common}
          />
        </g>
      `;
    }

    const points = [
      `${cx},${cy - r}`,
      `${cx + r},${cy}`,
      `${cx},${cy + r}`,
      `${cx - r},${cy}`
    ].join(" ");

    return `
      <g id="${escapeXml(definition.name.replaceAll(" ", "-").toLowerCase())}">
        <polygon
          points="${points}"
          ${common}
        />
      </g>
    `;
  }

  function buildSvgForCard(card, pavementMarkup = "") {
    const shell = card.querySelector(".map-shell");

    if (!shell) {
      throw new Error("Map shell not found.");
    }

    const api = window.ScaleComparisons;
    if (!api.validScaleInput()) throw new Error("Enter a positive scale value.");
    const panel = api.getPanel(card);
    if (!panel || api.scaleError(panel) > api.SCALE_TOLERANCE) {
      throw new Error("Map scale has not been verified. Apply scale or try another map view before exporting.");
    }
    const printFrame = document.getElementById("svg-frame")?.value !== "tile";
    const sheet = api.getSelectedPrintSheet();
    const rect = shell.getBoundingClientRect();
    const widthPx = printFrame ? sheet.mapWidth * CSS_PIXELS_PER_INCH : Math.max(1, rect.width);
    const heightPx = printFrame ? sheet.mapHeight * CSS_PIXELS_PER_INCH : Math.max(1, rect.height);

    // Explicit point dimensions preserve page size in illustration software (72 pt/in).
    const widthPt = widthPx * 72 / CSS_PIXELS_PER_INCH;
    const heightPt = heightPx * 72 / CSS_PIXELS_PER_INCH;

    const cx = widthPx / 2;
    const cy = heightPx / 2;

    const activeOverlays = OVERLAYS.filter((overlay) =>
      isEnabled(overlay.checkboxId)
    );

    if (activeOverlays.length === 0 && !pavementMarkup) {
      throw new Error(
        "Turn on at least one circle or diamond before exporting."
      );
    }

    const shapes = activeOverlays
      .map((overlay) => shapeSvg(overlay, cx, cy))
      .join("\n");

    const feetPerInch = getFeetPerInch();

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg
  xmlns="http://www.w3.org/2000/svg"
  width="${widthPt}pt"
  height="${heightPt}pt"
  viewBox="0 0 ${widthPx} ${heightPx}"
>
  <title>Scale Comparisons Vector Overlays</title>
  <desc>
    Transparent vector overlays exported at 1 inch = ${feetPerInch} feet.
    SVG artboard matches the ${printFrame ? "selected print map area (excluding page margins and footer)" : "current map frame"}.
  </desc>

  ${pavementMarkup}
  ${shapes}
  ${document.getElementById("print-ruler")?.checked
    ? '<g id="calibration-ruler" stroke="#000" fill="none" stroke-width="1"><path d="M8 8V20M8 14H104M104 8V20"/><text x="8" y="33" stroke="none" fill="#000" font-size="11">1 inch (25.4 mm)</text></g>'
    : ""}
</svg>`;
  }

  window.ScaleComparisons.buildSvgForCard = buildSvgForCard;

  function downloadSvg(svgText, filename) {
    const blob = new Blob(
      [svgText],
      { type: "image/svg+xml;charset=utf-8" }
    );

    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    link.remove();

    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  async function exportCard(card) {
    const button = card.querySelector(".vector-export-button");
    if (button?.disabled) return;
    if (button) {button.disabled=true;button.textContent="Preparing SVG…";}
    try {
      const api=window.ScaleComparisons;
      const panel=api.getPanel(card);
      let pavementMarkup="";
      if (panel && api.pavement?.selected(panel)) {
        if(!api.validScaleInput() || api.scaleError(panel)>api.SCALE_TOLERANCE) throw Error("Map scale has not been verified.");
        const rect=card.querySelector(".map-shell").getBoundingClientRect();
        const sheet=api.getSelectedPrintSheet();
        const printFrame=document.getElementById("svg-frame")?.value!=="tile";
        const w=printFrame?sheet.mapWidth*96:rect.width;
        const h=printFrame?sheet.mapHeight*96:rect.height;
        const before=panel.map.getCenter(), scale=api.getFeetPerInch(), view=panel.currentViewKey;
        const center=[before.lat(),before.lng()];
        pavementMarkup=await api.pavement.svgFor(panel,w,h);
        const after=panel.map.getCenter();
        const nowSheet=api.getSelectedPrintSheet(),nowRect=card.querySelector(".map-shell").getBoundingClientRect();
        if(panel.currentViewKey!==view || api.getFeetPerInch()!==scale || after.lat()!==center[0] || after.lng()!==center[1] ||
          printFrame!==(document.getElementById("svg-frame")?.value!=="tile") ||
          Math.abs(w-(printFrame?nowSheet.mapWidth*96:nowRect.width))>.01 ||
          Math.abs(h-(printFrame?nowSheet.mapHeight*96:nowRect.height))>.01) throw Error("Map or export frame changed. Please export again.");
      }
      const svg = buildSvgForCard(card,pavementMarkup);

      const mapNumber =
        card.dataset.tileNumber ||
        card.dataset.panelId ||
        "map";

      const scale =
        String(getFeetPerInch())
          .replaceAll(".", "-");

      downloadSvg(
        svg,
        `map-${mapNumber}-overlays-1in-${scale}ft.svg`
      );
    } catch (error) {
      console.error(error);
      alert(error.message);
    } finally { if(button){button.disabled=false;button.textContent="Export SVG";} }
  }

  function addExportButton(card) {
    if (
      !card ||
      card.dataset.vectorExportReady === "true"
    ) {
      return;
    }

    card.dataset.vectorExportReady = "true";

    const footer = card.querySelector(".map-footer");

    if (!footer) return;

    const button = document.createElement("button");

    button.type = "button";
    button.className = "vector-export-button";
    button.textContent = "Export SVG";
    button.title =
      "Download editable distance and selected white pavement overlays at the selected physical scale; not the Google basemap";

    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();

      exportCard(card);
    });

    footer.appendChild(button);
  }

  function installVectorExport() {
    const mapGrid = document.getElementById("map-grid");

    if (!mapGrid) return;

    mapGrid
      .querySelectorAll(".map-card")
      .forEach(addExportButton);

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (!(node instanceof Element)) continue;

          if (node.matches?.(".map-card")) {
            addExportButton(node);
          }

          node
            .querySelectorAll?.(".map-card")
            .forEach(addExportButton);
        }
      }
    });

    observer.observe(mapGrid, {
      childList: true,
      subtree: true
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      installVectorExport
    );
  } else {
    installVectorExport();
  }
})();
