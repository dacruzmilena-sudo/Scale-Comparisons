(() => {
  const WORKSPACE_ID = "map-grid";
  const CARD_SELECTOR = ".map-card";

  // Fine grid units keep resizing granular while default tiles take half
  // the desktop width or the entire width on narrower displays.
  const MIN_COLUMN_WIDTH = 45;
  const MAX_COLUMNS = 30;
  const GRID_GAP = 12;

  const PREFERRED_TILE_WIDTH = 550;
  const MIN_TILE_WIDTH = 350;
  const DEFAULT_ROW_SPAN = 9;

  const MIN_ROW_SPAN = 8;
  const MAX_ROW_SPAN = 16;

  let nextTileNumber = 1;
  let resizeDebounce = null;

  function getWorkspace() {
    return document.getElementById(WORKSPACE_ID);
  }

  function getCards() {
    const workspace = getWorkspace();
    return workspace
      ? Array.from(workspace.querySelectorAll(CARD_SELECTOR))
      : [];
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function calculateColumnCount() {
    const workspace = getWorkspace();
    if (!workspace) return 1;

    const width = usableWidth(workspace);
    let columns = clamp(Math.floor((width + GRID_GAP) / (MIN_COLUMN_WIDTH + GRID_GAP)), 1, MAX_COLUMNS);
    // An even grid lets two normal-width tiles occupy the entire desktop row.
    if (columns > 1 && columns % 2) columns--;
    return columns;
  }

  function usableWidth(workspace = getWorkspace()) {
    return Math.max(1, (workspace?.clientWidth || window.innerWidth) - 2 * GRID_GAP);
  }

  function defaultColumnSpan(columns, width = usableWidth()) {
    return width >= 2 * PREFERRED_TILE_WIDTH + GRID_GAP
      ? Math.max(1, Math.floor(columns / 2)) : columns;
  }

  function minimumColumnSpan(columns, width = usableWidth()) {
    const unit = (width + GRID_GAP) / columns;
    return clamp(Math.ceil((MIN_TILE_WIDTH + GRID_GAP) / unit), 1, columns);
  }

  function syncColumnCount() {
    if (document.body.classList.contains("print-preparing")) return;
    const workspace = getWorkspace();
    if (!workspace) return;

    const columns = calculateColumnCount();
    workspace.style.setProperty("--workspace-columns", String(columns));

    getCards().forEach((card) => {
      const fraction = Number(card.dataset.widthFraction);
      const desired = fraction > 0 ? fraction * columns : defaultColumnSpan(columns);
      setSpans(card, desired, getRowSpan(card));
    });
  }

  function getColumnCount() {
    const workspace = getWorkspace();
    if (!workspace) return 1;

    return Number(
      getComputedStyle(workspace)
        .getPropertyValue("--workspace-columns")
        .trim()
    ) || calculateColumnCount();
  }

  function getColSpan(card) {
    return Number(card.dataset.colSpan) || defaultColumnSpan(getColumnCount());
  }

  function getRowSpan(card) {
    return Number(card.dataset.rowSpan) || DEFAULT_ROW_SPAN;
  }

  function setSpans(card, colSpan, rowSpan) {
    const columns = getColumnCount();

    const safeCols = clamp(Math.round(colSpan), minimumColumnSpan(columns), columns);
    const safeRows = clamp(
      Math.round(rowSpan),
      MIN_ROW_SPAN,
      MAX_ROW_SPAN
    );

    card.dataset.colSpan = String(safeCols);
    card.dataset.rowSpan = String(safeRows);

    card.style.setProperty("--tile-cols", safeCols);
    card.style.setProperty("--tile-rows", safeRows);

    updateSizeBadge(card);
  }

  function updateSizeBadge(card) {
    const badge = card.querySelector(".tile-size-badge");
    if (!badge) return;

    badge.textContent = `${getColSpan(card)}×${getRowSpan(card)}`;
  }

  function notifyMapResize() {
    requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });
  }

  function gridMeasurements() {
    const workspace = getWorkspace();
    const computed = getComputedStyle(workspace);

    const columns = getColumnCount();
    const totalGap = GRID_GAP * Math.max(0, columns - 1);

    const columnWidth =
      (usableWidth(workspace) - totalGap) / columns;

    const rowHeight =
      parseFloat(computed.getPropertyValue("--grid-row-height")) || 56;

    return {
      columnUnit: columnWidth + GRID_GAP,
      rowUnit: rowHeight + GRID_GAP
    };
  }

  function clearDropTargets() {
    getCards().forEach((card) => {
      card.classList.remove("tile-drop-target");
    });
  }

  function addDragBar(card, tileNumber) {
    const bar = document.createElement("div");
    bar.className = "tile-drag-bar";

    const grip = document.createElement("span");
    grip.className = "tile-grip";
    grip.textContent = "⠿";

    const title = document.createElement("span");
    title.className = "tile-title";
    title.textContent = `Map ${tileNumber}`;

    const badge = document.createElement("span");
    badge.className = "tile-size-badge";
    badge.title = "Grid width × height";

    const hint = document.createElement("span");
    hint.className = "tile-drag-hint";
    hint.textContent = "drag to reorder";

    bar.append(grip, title, badge, hint);
    card.insertBefore(bar, card.firstChild);

    bar.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;

      event.preventDefault();
      event.stopPropagation();

      card.classList.add("tile-is-dragging");

      const onMove = (moveEvent) => {
        clearDropTargets();

        const candidates = getCards().filter(
          (candidate) => candidate !== card
        );

        const underPointer = candidates.find((candidate) => {
          const rect = candidate.getBoundingClientRect();

          return (
            moveEvent.clientX >= rect.left &&
            moveEvent.clientX <= rect.right &&
            moveEvent.clientY >= rect.top &&
            moveEvent.clientY <= rect.bottom
          );
        });

        if (!underPointer) return;

        underPointer.classList.add("tile-drop-target");

        const rect = underPointer.getBoundingClientRect();
        const pointerIsBefore =
          moveEvent.clientY < rect.top + rect.height / 2;

        const workspace = getWorkspace();

        if (pointerIsBefore) {
          workspace.insertBefore(card, underPointer);
        } else {
          workspace.insertBefore(card, underPointer.nextSibling);
        }

        notifyMapResize();
      };

      const onEnd = () => {
        card.classList.remove("tile-is-dragging");
        clearDropTargets();

        document.removeEventListener("pointermove", onMove, true);
        document.removeEventListener("pointerup", onEnd, true);
        document.removeEventListener("pointercancel", onEnd, true);

        notifyMapResize();
      };

      document.addEventListener("pointermove", onMove, true);
      document.addEventListener("pointerup", onEnd, true);
      document.addEventListener("pointercancel", onEnd, true);
    });
  }

  function addResizeHandles(card) {
    const directions = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

    directions.forEach((direction) => {
      const handle = document.createElement("div");

      handle.className =
        `tile-resize-handle tile-resize-${direction}`;

      handle.dataset.direction = direction;
      handle.setAttribute("aria-hidden", "true");

      card.appendChild(handle);

      handle.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;

        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();

        const startX = event.clientX;
        const startY = event.clientY;

        const startCols = getColSpan(card);
        const startRows = getRowSpan(card);

        const { columnUnit, rowUnit } = gridMeasurements();

        card.classList.add("tile-is-resizing");
        handle.classList.add("active-resize-handle");

        const onMove = (moveEvent) => {
          moveEvent.preventDefault();
          moveEvent.stopPropagation();

          const dx = moveEvent.clientX - startX;
          const dy = moveEvent.clientY - startY;

          let horizontalDelta = 0;
          let verticalDelta = 0;

          if (direction.includes("e")) {
            horizontalDelta = Math.round(dx / columnUnit);
          }

          if (direction.includes("w")) {
            horizontalDelta = Math.round(-dx / columnUnit);
          }

          if (direction.includes("s")) {
            verticalDelta = Math.round(dy / rowUnit);
          }

          if (direction.includes("n")) {
            verticalDelta = Math.round(-dy / rowUnit);
          }

          setSpans(
            card,
            startCols + horizontalDelta,
            startRows + verticalDelta
          );
          if (direction.includes("e") || direction.includes("w")) {
            card.dataset.widthFraction = String(getColSpan(card) / getColumnCount());
          }
        };

        const onEnd = () => {
          card.classList.remove("tile-is-resizing");
          handle.classList.remove("active-resize-handle");

          document.removeEventListener("pointermove", onMove, true);
          document.removeEventListener("pointerup", onEnd, true);
          document.removeEventListener("pointercancel", onEnd, true);

          notifyMapResize();
        };

        document.addEventListener("pointermove", onMove, true);
        document.addEventListener("pointerup", onEnd, true);
        document.addEventListener("pointercancel", onEnd, true);
      });
    });
  }

  function wireCard(card) {
    if (!card || card.dataset.smartTileV2Ready === "true") return;

    card.querySelectorAll(
      ".window-drag-bar, .window-resize-handle, .tile-drag-bar, .tile-resize-handle"
    ).forEach((element) => element.remove());

    card.dataset.smartTileV2Ready = "true";
    card.classList.add("smart-map-tile");

    const tileNumber = nextTileNumber++;
    card.dataset.tileNumber = String(tileNumber);

    setSpans(card, defaultColumnSpan(getColumnCount()), DEFAULT_ROW_SPAN);

    addDragBar(card, tileNumber);
    addResizeHandles(card);
  }

  function resetTiles() {
    syncColumnCount();

    getCards().forEach((card) => {
      delete card.dataset.widthFraction;
      setSpans(card, defaultColumnSpan(getColumnCount()), DEFAULT_ROW_SPAN);
    });

    notifyMapResize();
  }

  function installToolbarButtons() {
    const controls = document.querySelector(".controls");
    if (!controls) return;

    const oldArrange = document.getElementById("arrange-windows");
    if (oldArrange) oldArrange.remove();

    let resetButton = document.getElementById("reset-tile-layout");

    if (!resetButton) {
      resetButton = document.createElement("button");
      resetButton.id = "reset-tile-layout";
      resetButton.type = "button";
      resetButton.textContent = "Reset tile layout";
      controls.appendChild(resetButton);
    }

    resetButton.onclick = resetTiles;

    document.getElementById("large-tile-layout")?.remove();
  }

  function installHelpButton() {
    if (document.getElementById("lifejacket-help")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.id = "lifejacket-help";
    button.className = "lifejacket-help";
    button.setAttribute("aria-label", "Open map help");
    button.setAttribute("aria-haspopup", "dialog");
    button.title = "Map help";
    button.innerHTML = '<svg viewBox="0 0 32 32" width="29" height="29" aria-hidden="true"><path d="M10 3h3c0 3 1.2 5 3 5s3-2 3-5h3l6 9-3 16H7L4 12z" fill="#ff973c" stroke="#663314" stroke-width="1.3" stroke-linejoin="round"/><path d="M13 3c0 3 1.2 5 3 5s3-2 3-5M16 8v19M7 13h18M7 21h18" fill="none" stroke="#522d1e" stroke-width="1.8" stroke-linecap="round"/><path d="M9 7l3 2-1 3-3-2m15-3-3 2 1 3 3-2" fill="#fff4dd"/><path d="M13 14h6v4h-6zm0 8h6v4h-6z" fill="#353035"/></svg>';
    const dialog = document.createElement("dialog");
    dialog.id = "map-help-dialog";
    dialog.className = "map-help-dialog";
    dialog.setAttribute("aria-labelledby", "map-help-title");
    dialog.innerHTML = '<div class="map-help-header"><h2 id="map-help-title">Map help</h2><button type="button" class="map-help-close" aria-label="Close help">×</button></div><div class="map-help-body"><h3>Set a scale</h3><p>Choose feet per inch, metres per centimetre, or a ratio, then select Apply scale. A ✓ on the map confirms its ground scale.</p><h3>Compare places</h3><p>Search in any tile, choose its View, drag the title bar to reorder, or drag the edges to resize. Reset tile layout restores the larger defaults.</p><h3>White pavement</h3><p>Mapped only uses available road-area polygons. Mapped + estimated fills gaps using road widths. If the service is unavailable, use Retry pavement or a Google map view.</p><h3>Export to scale</h3><p>Choose the paper and orientation, optionally enable the calibration ruler, and click Export / Print PDF. Print at Actual size (100%). Export SVG downloads editable overlays, without aerial imagery.</p></div>';
    document.body.append(button, dialog);
    button.addEventListener("click", () => { if (!dialog.open) dialog.showModal(); });
    dialog.querySelector(".map-help-close").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => button.focus());
    dialog.addEventListener("click", event => { if (event.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
    }});
  }

  function installSmartTiles() {
    const workspace = getWorkspace();
    if (!workspace) return;

    workspace.classList.remove("floating-map-workspace");
    workspace.classList.add("smart-tile-workspace");

    syncColumnCount();
    installToolbarButtons();
    installHelpButton();

    workspace.querySelectorAll(CARD_SELECTOR).forEach(wireCard);

    const mutationObserver = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (!(node instanceof Element)) continue;

          if (node.matches?.(CARD_SELECTOR)) {
            wireCard(node);
          }

          node.querySelectorAll?.(CARD_SELECTOR).forEach(wireCard);
        }
      }
    });

    mutationObserver.observe(workspace, {
      childList: true,
      subtree: false
    });

    window.addEventListener("resize", () => {
      clearTimeout(resizeDebounce);

      resizeDebounce = setTimeout(() => {
        syncColumnCount();
      }, 120);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", installSmartTiles);
  } else {
    installSmartTiles();
  }
})();
