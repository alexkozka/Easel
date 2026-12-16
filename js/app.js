// Easel: panel UI.
(function () {
  "use strict";

  const Curve = window.EaselCurve;
  const $ = id => document.getElementById(id);
  const MIN_INF = 0.1;
  const THUMB_RANGE = 0.44; // Outer handles stop short of the fixed center handle.
  const clampInf = v => Math.max(MIN_INF, Math.min(100, v));
  // After Effects' lowest influence is 0.1%. It's shown as 0, but 0.1 is what gets applied.
  const shown = v => (v <= MIN_INF ? 0 : Math.round(v * 10) / 10);
  const round = v => Math.round(v * 10) / 10;
  const hasHost = !!(window.__adobe_cep__ && window.__adobe_cep__.evalScript);

  // Built-in presets as [out, in] influence. Each is named by its values, e.g. "15 / 85".
  const DEFAULT_PRESETS = [
    [15, 85], [85, 15], [75, 75], [33, 33], [50, 50], [60, 60], [80, 80],
    [100, 100], [5, 100], [100, 5]
  ].map((p, i) => ({ id: "default-" + i, name: `${p[0]} / ${p[1]}`, out: p[0], in: p[1], outSlope: 0, inSlope: 0 }));

  const ACCENTS = ["#6c9fe6", "#4fc3c8", "#79c27a", "#e6c35c", "#e8925a", "#e57aa8", "#a98be8", "#d6d6d6"];
  const DEFAULT_SETTINGS = { accent: "#a98be8", iconSize: "medium", presetClick: "apply", snap: true, followSelection: false, appearance: "dark", view: "speed" };
  const settings = { ...DEFAULT_SETTINGS };

  // Keep in step with CSXS/manifest.xml (build.ps1 checks they match).
  const EASEL_VERSION = "0.10.0";
  // Your "buy me a coffee" page. When set, a link shows in Settings. Empty = hidden.
  const SUPPORT_URL = "";

  const state = { out: 80, in: 80, outSlope: 0, inSlope: 0, view: "speed", presets: [] };
  let menuPreset = null;

  // ---------- Host bridge ----------
  function evalHost(script) {
    return new Promise(resolve => {
      if (!hasHost) return resolve('{"ok":false,"error":"Preview mode: not connected to After Effects"}');
      window.__adobe_cep__.evalScript(script, resolve);
    });
  }

  function parseResult(text) {
    try { return JSON.parse(text); }
    catch (e) { return { ok: false, error: text && text !== "undefined" ? text : "After Effects did not respond" }; }
  }

  // Messages fade out on their own: after 2 s, or 6 s for errors.
  let statusTimer = null;
  function setStatus(text, isError) {
    const el = $("status");
    clearTimeout(statusTimer);
    el.textContent = text || "";
    el.classList.toggle("error", !!isError);
    el.classList.remove("faded");
    if (text) statusTimer = setTimeout(() => el.classList.add("faded"), isError ? 6000 : 2000);
  }

  // Only one apply runs at a time. The newest waiting request replaces older ones.
  let applying = false, queued = null;
  // quiet: an edit made with nothing selected is not an error, just a curve change.
  // ease: a specific ease to apply (paste); otherwise the graph's current ease.
  async function apply(mode, sides, quiet, ease) {
    if (applying) { queued = [mode, sides, quiet, ease]; return; }
    applying = true;
    const e = ease || state;
    const side = t => (t === "linear" || t === "hold" ? t : "bezier");
    // Paste of a multi-property copy: each property gets its own copied ease.
    const call = mode === "paste" && e.props && e.props.length > 1
      ? `easelPaste(${JSON.stringify(e.props)})`
      : `easelApply(${e.out},${e.in},${e.outSlope},${e.inSlope},"${mode}","${sides}","${side(e.outType)}","${side(e.inType)}")`;
    const r = parseResult(await evalHost(call));
    applying = false;
    const verb = mode === "reset" ? "Reset to Linear" : mode === "autobezier" ? "Auto Bezier" : ease ? "Pasted to" : "Applied to";
    if (r.ok) setStatus(`${verb}: ${r.keys} keyframe${r.keys === 1 ? "" : "s"}`);
    else if (quiet && /select keyframes/i.test(r.error)) setStatus("No keyframes selected");
    else setStatus(r.error, true);
    if (queued) { const q = queued; queued = null; apply(q[0], q[1], q[2], q[3]); }
  }

  // Graph, slider and number edits go to the selected keyframes on release.
  function commit() { apply("bezier", "both", true); }

  // The copied ease stays put when the graph changes. Kept per panel so it survives a reload.
  let clipboard = null;
  try { clipboard = JSON.parse(localStorage.getItem("easel-clipboard")); } catch (e) { clipboard = null; }
  if (!(clipboard && isFinite(clipboard.out) && isFinite(clipboard.in))) clipboard = null;

  function updatePasteButton() {
    // Paste stays enabled even with nothing copied; a click then says what to do.
    const many = clipboard && clipboard.props && clipboard.props.length > 1;
    $("pasteBtn").title = clipboard
      ? many
        ? `Paste copied eases (${clipboard.props.length} properties) to selected keyframes, each property its own`
        : `Paste copied ease (${round(clipboard.out)} / ${round(clipboard.in)}) to selected keyframes`
      : "Paste ease (copy an ease first)";
  }

  async function copyEase() {
    const r = parseResult(await evalHost("easelRead()"));
    if (!r.ok) return setStatus(r.error, true);
    // props: one ease per copied property (Position, Scale...), matched up on paste.
    clipboard = { out: r.out, in: r.in, outSlope: r.outSlope, inSlope: r.inSlope, outType: r.outType, inType: r.inType,
      props: Array.isArray(r.props) ? r.props : [] };
    try { localStorage.setItem("easel-clipboard", JSON.stringify(clipboard)); } catch (e) { /* this session only */ }
    updatePasteButton();
    setEase(clipboard);
    const n = clipboard.props.length;
    setStatus(n > 1 ? `Copied ease from ${n} properties` : `Copied ease ${round(r.out)} / ${round(r.in)}`);
  }

  function pasteEase() {
    // Paste sets every side of the selected keys like the keys it was copied from:
    // the same Bezier ease, or Linear / Hold if that's what those sides were.
    if (!clipboard) return setStatus("Nothing copied yet. Copy an ease first.");
    apply("paste", "all", false, clipboard);
  }

  // ---------- State ----------
  function setEase(e) {
    const r = settings.snap ? Math.round : round;
    state.out = clampInf(r(e.out));
    state.in = clampInf(r(e.in));
    state.outSlope = e.outSlope || 0;
    state.inSlope = e.inSlope || 0;
    render();
  }

  // A side whose speed is exactly 1x the average is a straight line (after Reset):
  // its influence can't bend it. Changing that side's influence restarts it from
  // zero speed so the ease shows. Overshoot set in Value view is left alone.
  const isStraight = s => Math.abs(s - 1) < 1e-6;
  function editInfluence(next) {
    if (next.out !== state.out && isStraight(state.outSlope)) next.outSlope = 0;
    if (next.in !== state.in && isStraight(state.inSlope)) next.inSlope = 0;
    setEase(next);
  }

  function render() {
    if (document.activeElement !== $("outInput")) $("outInput").value = shown(state.out);
    if (document.activeElement !== $("inInput")) $("inInput").value = shown(state.in);
    const l = state.out * THUMB_RANGE, r = 100 - state.in * THUMB_RANGE;
    $("thumbOut").style.left = l + "%";
    $("thumbIn").style.left = r + "%";
    drawGraph();
  }

  // ---------- Graph ----------
  const canvas = $("graph");
  const ctx = canvas.getContext("2d");
  // Small padding: the tool buttons sit beside the graph, not over it.
  const PAD = { x: 12, top: 14, bottom: 24 }; // bottom leaves room for the status text
  const Y_MIN = -0.35, Y_MAX = 1.35;

  function box() {
    return { w: canvas.clientWidth - PAD.x * 2, h: canvas.clientHeight - PAD.top - PAD.bottom };
  }
  const toX = x => PAD.x + x * box().w;
  const toY = y => state.view === "value"
    ? PAD.top + (1 - (y - Y_MIN) / (Y_MAX - Y_MIN)) * box().h
    : PAD.top + (1 - (y + 0.15) / 1.15) * box().h;
  const fromX = px => (px - PAD.x) / box().w;
  const fromY = py => Y_MIN + (1 - (py - PAD.top) / box().h) * (Y_MAX - Y_MIN);

  function handles() {
    if (state.view === "value") {
      const c = Curve.controlPoints(state);
      return { out: [c.x1, c.y1], in: [c.x2, c.y2] };
    }
    return { out: [state.out / 100, 0], in: [1 - state.in / 100, 0] };
  }

  function line(x1, y1, x2, y2, color, width) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 1;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  function dot(x, y, r, fill, stroke) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke(); }
  }

  function drawGraph() {
    const dpr = window.devicePixelRatio || 1;
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    const css = getComputedStyle(document.documentElement);
    const color = name => css.getPropertyValue(name).trim();
    const grid = color("--grid"), axis = color("--axis");
    for (let i = 1; i < 4; i++) line(toX(i / 4), 0, toX(i / 4), ch, grid);
    line(0, toY(0), cw, toY(0), axis);
    if (state.view === "value") line(0, toY(1), cw, toY(1), axis);

    const pts = state.view === "value" ? Curve.sampleValue(state, 120) : Curve.sampleSpeed(state, 240);
    const accent = color("--accent");
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = "round";
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(toX(p[0]), toY(p[1])) : ctx.moveTo(toX(p[0]), toY(p[1]))));
    ctx.stroke();

    const h = handles();
    if (state.view === "value") {
      line(toX(0), toY(0), toX(h.out[0]), toY(h.out[1]), color("--tangent"));
      line(toX(1), toY(1), toX(h.in[0]), toY(h.in[1]), color("--tangent"));
    }
    dot(toX(h.out[0]), toY(h.out[1]), 4.5, color("--well"), hotHandle === "out" ? accent : color("--thumb"));
    dot(toX(h.in[0]), toY(h.in[1]), 4.5, color("--well"), hotHandle === "in" ? accent : color("--thumb"));
  }

  function dragHandle(which, ev) {
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, fromX(ev.clientX - rect.left)));
    const next = { out: state.out, in: state.in, outSlope: state.outSlope, inSlope: state.inSlope };
    if (which === "out") {
      next.out = clampInf(x * 100);
      if (state.view === "value") {
        const y = fromY(ev.clientY - rect.top);
        next.outSlope = ev.shiftKey || Math.abs(y) < 0.04 ? 0 : y / (next.out / 100);
      }
    } else {
      next.in = clampInf((1 - x) * 100);
      if (state.view === "value") {
        const y = fromY(ev.clientY - rect.top);
        next.inSlope = ev.shiftKey || Math.abs(1 - y) < 0.04 ? 0 : (1 - y) / (next.in / 100);
      }
    }
    if (state.view === "value") setEase(next); else editInfluence(next);
  }

  // Drags use plain mouse events tracked on the whole window. Pointer capture
  // isn't reliable in After Effects' panel browser on macOS.
  function trackDrag(onMove, onEnd) {
    const move = e => onMove(e);
    const up = e => {
      window.removeEventListener("mousemove", move, true);
      window.removeEventListener("mouseup", up, true);
      window.removeEventListener("blur", up);
      onEnd(e);
    };
    window.addEventListener("mousemove", move, true);
    window.addEventListener("mouseup", up, true);
    window.addEventListener("blur", up);
  }

  canvas.addEventListener("mousedown", ev => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const px = ev.clientX - rect.left, py = ev.clientY - rect.top;
    const h = handles();
    const dist = p => Math.hypot(toX(p[0]) - px, toY(p[1]) - py);
    let which = dist(h.out) <= dist(h.in) ? "out" : "in";
    if (state.view === "speed") which = Math.abs(toX(h.out[0]) - px) <= Math.abs(toX(h.in[0]) - px) ? "out" : "in";
    // A handle only moves once the pointer travels 3px, so a plain click (or the
    // two clicks of a double-click) never changes the curve.
    let moved = false;
    graphDragging = true;
    trackDrag(e => {
      if (!moved && Math.hypot(e.clientX - ev.clientX, e.clientY - ev.clientY) < 3) return;
      moved = true;
      hotHandle = which;
      dragHandle(which, e);
    }, e => {
      graphDragging = false;
      setHotHandle(handleNear(e));
      if (moved) commit();
    });
  });

  // The dot under the mouse, or being dragged, is drawn in the accent color.
  let hotHandle = null, graphDragging = false;
  function handleNear(e) {
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    if (px < 0 || py < 0 || px > rect.width || py > rect.height) return null;
    const h = handles();
    const dOut = Math.hypot(toX(h.out[0]) - px, toY(h.out[1]) - py);
    const dIn = Math.hypot(toX(h.in[0]) - px, toY(h.in[1]) - py);
    const best = Math.min(dOut, dIn);
    return best <= 9 ? (dOut <= dIn ? "out" : "in") : null;
  }
  function setHotHandle(which) {
    if (which === hotHandle) return;
    hotHandle = which;
    drawGraph();
  }
  canvas.addEventListener("mousemove", e => { if (!graphDragging) setHotHandle(handleNear(e)); });
  canvas.addEventListener("mouseleave", () => { if (!graphDragging) setHotHandle(null); });

  // Double-click the graph: apply its current ease to the selected keyframes.
  canvas.addEventListener("dblclick", () => apply("bezier", "both"));

  // ---------- Influence track ----------
  // linked: other handles that move along, so they light up too while dragging.
  function bindThumb(el, onDrag, linked = []) {
    el.addEventListener("mousedown", ev => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      const startX = ev.clientX, startOut = state.out, startIn = state.in;
      const width = $("track").clientWidth;
      const lit = [el, ...linked];
      lit.forEach(t => t.classList.add("active")); // accent color while dragging
      trackDrag(e => onDrag(((e.clientX - startX) / width) * (100 / THUMB_RANGE), startOut, startIn), () => {
        lit.forEach(t => t.classList.remove("active"));
        commit();
      });
    });
  }
  bindThumb($("thumbOut"), (d, o) => editInfluence({ ...state, out: o + d }));
  bindThumb($("thumbIn"), (d, o, i) => editInfluence({ ...state, in: i - d }));
  bindThumb($("thumbMid"), (d, o, i) => {
    // The handle stays centered. Dragging moves both values by the same amount.
    const shift = Math.max(MIN_INF - Math.min(o, i), Math.min(100 - Math.max(o, i), d));
    editInfluence({ ...state, out: o + shift, in: i + shift });
  }, [$("thumbOut"), $("thumbIn")]);

  // ---------- Inputs ----------
  function bindInput(input, key) {
    const accept = () => {
      const v = parseFloat(input.value);
      if (!isNaN(v)) { editInfluence({ ...state, [key]: v }); commit(); }
      input.value = shown(state[key]);
    };
    input.addEventListener("change", accept);
    input.addEventListener("focus", () => input.select());
    input.addEventListener("keydown", ev => {
      if (ev.key === "Enter") { accept(); input.select(); }
      if (ev.key === "ArrowUp" || ev.key === "ArrowDown") {
        ev.preventDefault();
        const step = (ev.shiftKey ? 10 : 1) * (ev.key === "ArrowUp" ? 1 : -1);
        editInfluence({ ...state, [key]: shown(state[key]) + step });
        input.value = shown(state[key]);
      }
    });
    input.addEventListener("blur", () => { input.value = shown(state[key]); });
  }
  bindInput($("outInput"), "out");
  bindInput($("inInput"), "in");

  $("applyOut").addEventListener("click", () => apply("bezier", "out"));
  $("applyIn").addEventListener("click", () => apply("bezier", "in"));
  document.querySelectorAll("[data-mode]").forEach(b =>
    b.addEventListener("click", () => apply(b.dataset.mode, "both")));
  // Mirror flips the curve end to end: out and in (and their speeds) swap.
  $("mirrorBtn").addEventListener("click", () => {
    setEase({ out: state.in, in: state.out, outSlope: state.inSlope, inSlope: state.outSlope });
    commit();
  });
  $("copyBtn").addEventListener("click", copyEase);
  $("pasteBtn").addEventListener("click", pasteEase);
  updatePasteButton();

  // Clone selected keys to the playhead; the copies get selected. Alt: select all. Shift: reversed.
  let cloning = false;
  $("cloneBtn").addEventListener("click", async ev => {
    if (cloning) return;
    cloning = true;
    const reverse = ev.shiftKey, selectAll = ev.altKey;
    const r = parseResult(await evalHost(`easelClone(${reverse}, ${selectAll})`));
    cloning = false;
    if (!r.ok) return setStatus(r.error, true);
    setStatus(`${reverse ? "Reversed clone" : "Cloned"}: ${r.keys} keyframe${r.keys === 1 ? "" : "s"}${selectAll ? ", all selected" : ""}`);
  });
  // Reset: keyframes go Linear, and the graph shows a straight line to match.
  // A speed of 1x the average on both sides puts the handles on the diagonal.
  $("resetBtn2").addEventListener("click", () => {
    setEase({ out: 33.3, in: 33.3, outSlope: 1, inSlope: 1 });
    apply("reset", "both");
  });
  $("viewToggle").addEventListener("click", () => {
    settings.view = state.view === "speed" ? "value" : "speed";
    applySettings();
    saveSettings();
  });

  // ---------- Presets ----------
  function presetIcon(p) {
    const pts = Curve.sampleSpeed(p, 60).map(q => `${(1 + q[0] * 20).toFixed(1)},${(16 - Math.max(-0.1, q[1]) * 14).toFixed(1)}`);
    return `<svg viewBox="0 0 22 18"><polyline points="${pts.join(" ")}"/></svg>`;
  }

  function renderPresets() {
    const grid = $("presetGrid");
    grid.textContent = "";
    const add = document.createElement("button");
    add.className = "preset add";
    add.innerHTML = '<svg viewBox="0 0 16 16"><path d="M8 5v6M5 8h6"/></svg>'; // drawn plus: centers exactly
    add.title = "Save current curve as a preset";
    add.setAttribute("aria-label", add.title);
    add.addEventListener("click", addPreset);
    grid.appendChild(add);

    state.presets.forEach(p => {
      const b = document.createElement("button");
      b.className = "preset";
      // Tooltip: the name, plus the values when the name isn't already the values.
      const values = `${shown(p.out)} / ${shown(p.in)}`;
      b.title = p.name === values ? p.name : `${p.name}  (${values})`;
      b.setAttribute("aria-label", p.name);
      b.innerHTML = presetIcon(p);
      b._preset = p;
      b.addEventListener("mousedown", ev => startPresetDrag(ev, b, p));
      b.addEventListener("click", () => {
        if (dragJustEnded) return;
        setEase(p);
        if (settings.presetClick === "apply") apply("bezier", "both");
        else setStatus(`Loaded "${p.name}" · double-click to apply`);
      });
      // When a click only loads, a double-click applies.
      b.addEventListener("dblclick", () => {
        if (settings.presetClick !== "load" || dragJustEnded) return;
        setEase(p);
        apply("bezier", "both");
      });
      b.addEventListener("contextmenu", ev => {
        ev.preventDefault();
        openMenu(p, ev.clientX, ev.clientY);
      });
      grid.appendChild(b);
    });
  }

  // Drag a preset to reorder. A press that moves under 5px stays a click.
  let dragJustEnded = false;
  function startPresetDrag(ev, el, p) {
    // A new press starts a new gesture: the click that ended the last drag is over.
    dragJustEnded = false;
    if (ev.button !== 0) return;
    const sx = ev.clientX, sy = ev.clientY;
    let dragging = false, target = null;
    const clearMarks = () => document.querySelectorAll(".drop-before, .drop-after")
      .forEach(n => n.classList.remove("drop-before", "drop-after"));

    const move = e => {
      if (!dragging && Math.hypot(e.clientX - sx, e.clientY - sy) < 5) return;
      if (!dragging) { dragging = true; el.classList.add("dragging"); }
      // Near the top or bottom of the preset area, scroll so hidden rows can be reached.
      const grid = $("presetGrid"), gr = grid.getBoundingClientRect();
      if (e.clientY < gr.top + 12) grid.scrollTop -= 8;
      else if (e.clientY > gr.bottom - 12) grid.scrollTop += 8;
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      let over = hit && hit.closest(".preset:not(.add)");
      // In a gap between presets (where the marker line sits) nothing is hit:
      // use the preset right next to the pointer in that row, or keep the marker.
      if (!over) {
        let best = null, bestDist = Infinity;
        grid.querySelectorAll(".preset:not(.add)").forEach(p => {
          const r = p.getBoundingClientRect();
          if (e.clientY < r.top - 4 || e.clientY > r.bottom + 4) return;
          const d = e.clientX < r.left ? r.left - e.clientX : e.clientX > r.right ? e.clientX - r.right : 0;
          if (d < bestDist) { bestDist = d; best = p; }
        });
        if (!best || bestDist > 8) return;
        over = best;
      }
      clearMarks();
      target = null;
      if (over !== el) {
        const r = over.getBoundingClientRect();
        const after = e.clientX > r.left + r.width / 2;
        over.classList.add(after ? "drop-after" : "drop-before");
        target = { preset: over._preset, after };
      }
    };
    const up = () => {
      clearMarks();
      el.classList.remove("dragging");
      if (!dragging) return;
      // The click that follows this release must not apply the preset.
      // Cleared on the next press, so it never depends on timing.
      dragJustEnded = true;
      if (!target) return;
      const list = state.presets, from = list.indexOf(p);
      let to = list.indexOf(target.preset) + (target.after ? 1 : 0);
      if (from < to) to--;
      if (from === to) return;
      list.splice(from, 1);
      list.splice(to, 0, p);
      renderPresets();
      persist();
      setStatus(`Moved "${p.name}"`);
    };
    trackDrag(move, up);
  }

  // ---------- Storage ----------
  // In AE, data lives in the user folder via the host. In a plain browser, localStorage stands in.
  const encodeArg = text => encodeURIComponent(text).replace(/'/g, "%27");
  const decodeText = encoded => {
    try { return encoded && encoded !== "undefined" ? decodeURIComponent(encoded) : ""; } catch (e) { return ""; }
  };

  async function saveText(hostFn, key, text) {
    if (!hasHost) {
      try { localStorage.setItem(key, text); } catch (e) { /* preview only */ }
      return;
    }
    const r = parseResult(await evalHost(`${hostFn}("${encodeArg(text)}")`));
    if (!r.ok) setStatus(r.error, true);
  }

  async function loadText(hostFn, key) {
    if (hasHost) return decodeText(await evalHost(`${hostFn}()`));
    try { return localStorage.getItem(key) || ""; } catch (e) { return ""; }
  }

  const presetsJson = () => JSON.stringify({ version: 1, presets: state.presets }, null, 2);
  const persist = () => saveText("easelSavePresets", "easel-presets", presetsJson());

  // Keeps only entries that look like presets, with sane numbers.
  function cleanPresets(list) {
    if (!Array.isArray(list)) return null;
    return list.filter(p => p && isFinite(p.out) && isFinite(p.in)).map((p, i) => ({
      id: String(p.id || "p" + Date.now().toString(36) + i),
      name: String(p.name || `${round(p.out)} / ${round(p.in)}`).slice(0, 40),
      out: clampInf(Number(p.out)), in: clampInf(Number(p.in)),
      outSlope: Number(p.outSlope) || 0, inSlope: Number(p.inSlope) || 0
    }));
  }

  async function loadPresets() {
    let list = null;
    try { list = cleanPresets(JSON.parse(await loadText("easelLoadPresets", "easel-presets")).presets); } catch (e) { list = null; }
    state.presets = list || DEFAULT_PRESETS.map(p => ({ ...p }));
    renderPresets();
  }

  function addPreset() {
    const p = {
      id: "p" + Date.now().toString(36),
      name: `${shown(state.out)} / ${shown(state.in)}`,
      out: state.out, in: state.in, outSlope: state.outSlope, inSlope: state.inSlope
    };
    state.presets.push(p);
    renderPresets();
    persist();
    setStatus(`Saved "${p.name}"`);
  }

  function place(el, x, y) {
    el.hidden = false;
    el.style.left = Math.max(4, Math.min(x, innerWidth - el.offsetWidth - 4)) + "px";
    el.style.top = Math.max(4, Math.min(y, innerHeight - el.offsetHeight - 4)) + "px";
  }

  function openMenu(p, x, y) {
    menuPreset = p;
    $("renameForm").hidden = true;
    place($("menu"), x, y);
  }

  $("menu").addEventListener("click", ev => {
    const action = ev.target.dataset.action;
    const p = menuPreset;
    if (!action || !p) return;
    const rect = $("menu").getBoundingClientRect();
    $("menu").hidden = true;
    if (action === "update") {
      Object.assign(p, { out: state.out, in: state.in, outSlope: state.outSlope, inSlope: state.inSlope });
      setStatus(`Updated "${p.name}"`);
    } else if (action === "delete") {
      state.presets = state.presets.filter(q => q !== p);
      setStatus(`Deleted "${p.name}"`);
    } else if (action === "rename") {
      $("renameInput").value = p.name;
      place($("renameForm"), rect.left, rect.top);
      $("renameInput").focus();
      $("renameInput").select();
      return;
    }
    renderPresets();
    persist();
  });

  function finishRename(save) {
    if ($("renameForm").hidden) return;
    $("renameForm").hidden = true;
    const name = $("renameInput").value.trim();
    if (save && name && menuPreset) {
      menuPreset.name = name;
      renderPresets();
      persist();
    }
  }
  $("renameForm").addEventListener("submit", ev => { ev.preventDefault(); finishRename(true); });
  $("renameInput").addEventListener("blur", () => finishRename(true));
  $("renameInput").addEventListener("keydown", ev => { if (ev.key === "Escape") finishRename(false); });
  document.addEventListener("mousedown", ev => {
    if (!$("menu").hidden && !$("menu").contains(ev.target)) $("menu").hidden = true;
  });
  // Clicking anywhere outside the panel (it loses focus) or pressing Escape closes the menu.
  window.addEventListener("blur", () => { $("menu").hidden = true; });
  document.addEventListener("keydown", ev => { if (ev.key === "Escape") $("menu").hidden = true; });
  document.addEventListener("contextmenu", ev => ev.preventDefault());

  // ---------- Settings ----------
  const validHex = v => /^#[0-9a-f]{6}$/i.test(v);

  // On the Light appearance a very light accent color would vanish, so draw a darker
  // shade of it there. The chosen color itself is kept unchanged.
  function visibleAccent(hex, appearance) {
    const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    const lightness = (rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722) / 255;
    if (appearance !== "light" || lightness <= 0.5) return hex;
    return "#" + rgb.map(v => Math.round(v * 0.6).toString(16).padStart(2, "0")).join("");
  }

  function applySettings() {
    if (!["darkest", "dark", "light"].includes(settings.appearance)) settings.appearance = "dark";
    document.documentElement.dataset.theme = settings.appearance;
    document.documentElement.style.setProperty("--accent", visibleAccent(settings.accent, settings.appearance));
    if (!["small", "medium", "large"].includes(settings.iconSize)) settings.iconSize = "medium";
    document.body.classList.toggle("presets-small", settings.iconSize === "small");
    document.body.classList.toggle("presets-large", settings.iconSize === "large");
    state.view = settings.view === "value" ? "value" : "speed";
    $("viewToggle").textContent = state.view === "speed" ? "Speed" : "Value";
    $("viewToggle").title = state.view === "speed" ? "Showing speed graph. Click for value graph" : "Showing value graph. Click for speed graph";
    // Settings note on how to apply when a click only loads.
    $("loadHint").hidden = settings.presetClick !== "load";
    renderSettings();
    drawGraph();
  }

  let settingsTimer = null;
  function saveSettings() {
    clearTimeout(settingsTimer);
    settingsTimer = setTimeout(() => saveText("easelSaveSettings", "easel-settings", JSON.stringify(settings, null, 2)), 250);
  }

  async function loadSettings() {
    try {
      const data = JSON.parse(await loadText("easelLoadSettings", "easel-settings"));
      Object.keys(DEFAULT_SETTINGS).forEach(k => {
        if (data && typeof data[k] === typeof DEFAULT_SETTINGS[k]) settings[k] = data[k];
      });
      if (!validHex(settings.accent)) settings.accent = DEFAULT_SETTINGS.accent;
      // Older versions had two icon sizes: their "small" is today's "medium".
      if (data && typeof data.iconSize !== "string" && typeof data.presetSize === "string") {
        settings.iconSize = data.presetSize === "large" ? "large" : "medium";
      }
      // Older versions saved "theme" (dark / medium / light). Carry the look over.
      if (data && typeof data.appearance !== "string" && typeof data.theme === "string") {
        settings.appearance = { dark: "darkest", medium: "dark", default: "dark", light: "light" }[data.theme] || "dark";
      }
    } catch (e) { /* first run: defaults */ }
  }

  function setSetting(key, value) {
    settings[key] = value;
    applySettings();
    saveSettings();
    if (key === "iconSize" || key === "presetClick") renderPresets();
  }

  function renderSettings() {
    document.querySelectorAll(".swatch").forEach(s =>
      s.setAttribute("aria-pressed", String(s.dataset.color.toLowerCase() === settings.accent.toLowerCase())));
    if (document.activeElement !== $("hexInput")) {
      $("hexInput").value = settings.accent;
      $("hexInput").classList.remove("invalid");
    }
    document.querySelectorAll(".segmented").forEach(group => {
      const value = String(settings[group.dataset.setting]);
      group.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.value === value)));
    });
  }

  ACCENTS.forEach(color => {
    const s = document.createElement("button");
    s.className = "swatch";
    s.dataset.color = color;
    s.style.background = color;
    s.title = color;
    s.setAttribute("aria-label", "Accent color " + color);
    s.addEventListener("click", () => setSetting("accent", color));
    $("swatches").appendChild(s);
  });

  $("hexInput").addEventListener("input", () => {
    let v = $("hexInput").value.trim();
    if (v && v[0] !== "#") v = "#" + v;
    const ok = validHex(v);
    $("hexInput").classList.toggle("invalid", !ok);
    if (ok) setSetting("accent", v.toLowerCase());
  });
  $("hexInput").addEventListener("blur", renderSettings);

  document.querySelectorAll(".segmented").forEach(group => {
    group.querySelectorAll("button").forEach(b => b.addEventListener("click", () => {
      const key = group.dataset.setting;
      const value = typeof DEFAULT_SETTINGS[key] === "boolean" ? b.dataset.value === "true" : b.dataset.value;
      setSetting(key, value);
      if (key === "snap" && value) setEase(state);
    }));
  });

  function openSettings(open) {
    $("settings").hidden = !open;
    if (open) { resetArmed = false; $("resetBtn").textContent = "Reset to defaults"; $("settingsClose").focus(); }
    else $("settingsBtn").focus();
  }
  $("settingsBtn").addEventListener("click", () => openSettings(true));
  $("settingsClose").addEventListener("click", () => openSettings(false));
  document.addEventListener("keydown", ev => {
    if (ev.key === "Escape" && !$("settings").hidden) openSettings(false);
  });

  $("exportBtn").addEventListener("click", async () => {
    if (!hasHost) return setStatus("Export needs After Effects", true);
    const r = parseResult(await evalHost(`easelExportPresets("${encodeArg(presetsJson())}")`));
    if (r.ok) setStatus(`Exported ${state.presets.length} presets`);
    else if (!r.cancelled) setStatus(r.error, true);
  });

  // Import adds presets; ones with the same curve as an existing preset are skipped.
  $("importBtn").addEventListener("click", async () => {
    if (!hasHost) return setStatus("Import needs After Effects", true);
    const text = decodeText(await evalHost("easelImportPresets()"));
    if (!text) return;
    let list = null;
    try { const data = JSON.parse(text); list = cleanPresets(Array.isArray(data) ? data : data.presets); } catch (e) { list = null; }
    if (!list) return setStatus("That file has no Easel presets", true);
    const key = p => [round(p.out), round(p.in), round(p.outSlope * 100), round(p.inSlope * 100)].join("|");
    const have = new Set(state.presets.map(key));
    const fresh = list.filter(p => !have.has(key(p)));
    fresh.forEach((p, i) => { p.id = "p" + Date.now().toString(36) + i; });
    state.presets.push(...fresh);
    renderPresets();
    persist();
    setStatus(`Imported ${fresh.length} preset${fresh.length === 1 ? "" : "s"}` + (fresh.length < list.length ? `, skipped ${list.length - fresh.length} duplicates` : ""));
  });

  // Two clicks: the first arms the button, the second resets.
  let resetArmed = false;
  $("resetBtn").addEventListener("click", () => {
    if (!resetArmed) {
      resetArmed = true;
      $("resetBtn").textContent = "Click again to reset presets";
      return;
    }
    resetArmed = false;
    $("resetBtn").textContent = "Reset to defaults";
    state.presets = DEFAULT_PRESETS.map(p => ({ ...p }));
    renderPresets();
    persist();
    setStatus("Presets reset to defaults");
  });

  // ---------- Follow selection ----------
  // AE has no keyframe-selection event for panels, so check about twice a second.
  // Skipped while the mouse is down in the panel, a number field has focus or an
  // apply is running, so it never overwrites an edit in progress.
  let pointerDown = false, polling = false, selectionKey = null;
  document.addEventListener("mousedown", () => { pointerDown = true; }, true);
  window.addEventListener("mouseup", () => { pointerDown = false; }, true);
  window.addEventListener("blur", () => { pointerDown = false; });

  async function pollSelection() {
    if (!hasHost || !settings.followSelection || polling || applying || pointerDown || document.hidden) return;
    const active = document.activeElement;
    if (active && active.tagName === "INPUT") return;
    polling = true;
    try {
      const r = parseResult(await evalHost(`easelPoll(${JSON.stringify(selectionKey || "")})`));
      if (r.same) return;
      selectionKey = r.key || "";
      if (r.ok && !pointerDown && !applying) setEase({ out: r.out, in: r.in, outSlope: r.outSlope, inSlope: r.inSlope });
    } finally {
      polling = false;
    }
  }
  setInterval(pollSelection, 450);

  // A button clicked with the mouse lets go of focus afterwards. Otherwise, when
  // the panel gets focus back (e.g. clicking a slider handle after the timeline),
  // the last clicked button would show the keyboard focus ring. Keyboard use
  // (Tab, Enter, Space) keeps focus as usual.
  document.addEventListener("click", ev => {
    const btn = ev.target.closest && ev.target.closest("button");
    if (!btn || ev.detail === 0) return;
    setTimeout(() => { if (document.activeElement === btn) btn.blur(); }, 0);
  }, true);

  function openUrl(url) {
    if (window.cep && window.cep.util && window.cep.util.openURLInDefaultBrowser) window.cep.util.openURLInDefaultBrowser(url);
    else window.open(url, "_blank");
  }

  // About line and optional support link in Settings.
  $("aboutVersion").textContent = "Easel " + EASEL_VERSION;
  document.querySelectorAll("a[data-url]").forEach(a => a.addEventListener("click", ev => {
    ev.preventDefault();
    openUrl(a.dataset.url);
  }));
  if (SUPPORT_URL) {
    $("supportLink").hidden = false;
    $("supportLink").addEventListener("click", ev => {
      ev.preventDefault();
      openUrl(SUPPORT_URL);
    });
  }

  // ---------- Updates ----------
  // Asks GitHub for the newest release, at most once a day (or on demand).
  // Easel never downloads anything itself: "Download" opens the release page.
  const RELEASES_API = "https://api.github.com/repos/alexkozka/Easel/releases/latest";
  const UPDATE_KEY = "easel-update-check";
  const DAY = 24 * 60 * 60 * 1000;

  // "0.9.1" > "0.9.0" -> 1. A leading "v" is ignored.
  function compareVersions(a, b) {
    const pa = String(a).replace(/^v/i, "").split(".").map(n => parseInt(n, 10) || 0);
    const pb = String(b).replace(/^v/i, "").split(".").map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }

  let update = null; // { version, url } when a newer release exists
  function showUpdate(found, message) {
    update = found && compareVersions(found.version, EASEL_VERSION) > 0 ? found : null;
    $("settingsBtn").classList.toggle("has-update", !!update);
    $("settingsBtn").title = update ? `Settings: Easel ${update.version} is available` : "Settings";
    $("downloadUpdateBtn").hidden = !update;
    if (update) $("downloadUpdateBtn").textContent = `Download ${update.version}`;
    $("updateStatus").textContent = message || (update
      ? `Easel ${update.version} is available. You have ${EASEL_VERSION}.`
      : `You're up to date (${EASEL_VERSION}).`);
  }

  async function checkForUpdates(manual) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(UPDATE_KEY)); } catch (e) { saved = null; }
    if (!manual && saved && Date.now() - saved.time < DAY) {
      showUpdate(saved.version ? saved : null, saved.version ? null : "Easel checks for updates once a day.");
      return;
    }
    if (manual) $("updateStatus").textContent = "Checking…";
    try {
      const res = await fetch(RELEASES_API, { headers: { Accept: "application/vnd.github+json" }, cache: "no-store" });
      if (res.status === 404) {
        try { localStorage.setItem(UPDATE_KEY, JSON.stringify({ time: Date.now() })); } catch (e) { /* ok */ }
        return showUpdate(null, manual ? "No releases published yet." : null);
      }
      if (!res.ok) throw new Error("GitHub said " + res.status);
      const data = await res.json();
      const found = { version: String(data.tag_name || "").replace(/^v/i, ""), url: data.html_url };
      try { localStorage.setItem(UPDATE_KEY, JSON.stringify({ time: Date.now(), ...found })); } catch (e) { /* ok */ }
      showUpdate(found);
    } catch (e) {
      // Offline or GitHub unreachable: stay quiet unless asked.
      if (manual) showUpdate(update, "Couldn't reach GitHub. Check your internet connection.");
    }
  }

  $("checkUpdateBtn").addEventListener("click", () => checkForUpdates(true));
  $("downloadUpdateBtn").addEventListener("click", () => { if (update) openUrl(update.url); });

  // Mark the preset area when it scrolls, so the scrollbar uses the right padding (see CSS).
  function updatePresetScroll() {
    const g = $("presetGrid");
    g.classList.toggle("has-scroll", g.scrollHeight > g.clientHeight + 1);
  }
  new ResizeObserver(updatePresetScroll).observe($("presetGrid"));
  new MutationObserver(updatePresetScroll).observe($("presetGrid"), { childList: true });

  new ResizeObserver(drawGraph).observe(canvas);
  // AE loads host.jsx once per session. Reloading it here means a panel reload picks up host updates.
  async function reloadHost() {
    if (!hasHost) return;
    const raw = decodeURI(window.__adobe_cep__.getSystemPath("extension"));
    const dir = raw.replace(/^file:\/\/(\/(?=[A-Za-z]:))?/, "");
    await evalHost(`$.evalFile(${JSON.stringify(dir + "/jsx/host.jsx")})`);
  }

  (async () => {
    await reloadHost();
    await loadSettings();
    applySettings();
    render();
    await loadPresets();
    checkForUpdates(false);
    if (!hasHost) setStatus("Preview mode: not connected to After Effects");
  })();
})();
