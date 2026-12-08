// Easel: After Effects host functions (ExtendScript / ES3).
// Results are returned as small hand-built JSON strings.

var EASEL_MIN_INFLUENCE = 0.1;

function easelClampInfluence(v) {
    return Math.max(EASEL_MIN_INFLUENCE, Math.min(100, Number(v)));
}

function easelError(message) {
    return '{"ok":false,"error":"' + String(message).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]+/g, " ") + '"}';
}

function easelIsSelected(prop, keyIndex, selected) {
    for (var i = 0; i < selected.length; i++) {
        if (selected[i] === keyIndex) return true;
    }
    return false;
}

// Every keyframed property that has selected keys in the active comp.
function easelTargets() {
    var comp = app.project ? app.project.activeItem : null;
    var out = [];
    if (!(comp instanceof CompItem)) return out;
    var props = comp.selectedProperties;
    for (var i = 0; i < props.length; i++) {
        var p = props[i];
        if (p.propertyType === PropertyType.PROPERTY && p.numKeys > 0 && p.selectedKeys.length > 0) {
            out.push(p);
        }
    }
    return out;
}

function easelArcLength(prop, k1, k2) {
    var a = prop.keyValue(k1), b = prop.keyValue(k2);
    var ta = prop.keyOutSpatialTangent(k1), tb = prop.keyInSpatialTangent(k2);
    var n = Math.min(a.length, b.length), steps = 48, total = 0, last = a;
    for (var s = 1; s <= steps; s++) {
        var t = s / steps, u = 1 - t, pt = [], d = 0;
        for (var i = 0; i < n; i++) {
            var c1 = a[i] + (ta[i] || 0), c2 = b[i] + (tb[i] || 0);
            pt[i] = u * u * u * a[i] + 3 * u * u * t * c1 + 3 * u * t * t * c2 + t * t * t * b[i];
            d += (pt[i] - last[i]) * (pt[i] - last[i]);
        }
        total += Math.sqrt(d);
        last = pt;
    }
    return total;
}

// Average value change per second between two keys, one entry per ease dimension.
function easelAverageSpeeds(prop, k1, k2, count) {
    var dt = prop.keyTime(k2) - prop.keyTime(k1), speeds = [], i;
    for (i = 0; i < count; i++) speeds[i] = 0;
    if (dt <= 0) return speeds;

    // isSpatial is also true for Color and Path, which have no spatial tangents.
    var valueType = prop.propertyValueType;
    if (count === 1 && (valueType === PropertyValueType.TwoD_SPATIAL || valueType === PropertyValueType.ThreeD_SPATIAL)) {
        speeds[0] = easelArcLength(prop, k1, k2) / dt;
        return speeds;
    }
    var a = prop.keyValue(k1), b = prop.keyValue(k2);
    if (typeof a === "number" && typeof b === "number") {
        speeds[0] = (b - a) / dt;
    } else if (a && b && typeof a[0] === "number" && a.length === count && b.length === count) {
        for (i = 0; i < count; i++) speeds[i] = (b[i] - a[i]) / dt;
    }
    return speeds;
}

function easelBuildEase(existing, influence, slope, averages) {
    var result = [];
    for (var i = 0; i < existing.length; i++) {
        result[i] = new KeyframeEase(slope * averages[i], easelClampInfluence(influence));
    }
    return result;
}

function easelSameValue(a, b) {
    if (typeof a === "number") return Math.abs(a - b) <= 1e-3 * (1 + Math.abs(a));
    if (!a || !b || a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) {
        if (Math.abs(a[i] - b[i]) > 1e-3 * (1 + Math.abs(a[i]))) return false;
    }
    return true;
}

// A key eased on one side but Linear on the other (because it faces an
// unselected key) gets a half icon in the timeline. This turns the Linear side
// into a Bezier side with the same constant speed (influence 1/3, speed = the
// average), which moves exactly like Linear, so AE draws the full eased icon.
// The motion is sampled before and after; if anything moved, it is put back.
function easelMatchLinearSide(prop, k, isOut) {
    var T = KeyframeInterpolationType;
    var k1 = isOut ? k : k - 1, k2 = isOut ? k + 1 : k;
    if (k1 < 1 || k2 > prop.numKeys) return;
    var inT = prop.keyInInterpolationType(k), outT = prop.keyOutInterpolationType(k);
    if ((isOut ? outT : inT) !== T.LINEAR) return;
    // The neighbouring key's facing side must be Linear or Bezier (not Hold).
    var facing = isOut ? prop.keyInInterpolationType(k2) : prop.keyOutInterpolationType(k1);
    if (facing === T.HOLD) return;

    var t1 = prop.keyTime(k1), t2 = prop.keyTime(k2), n = 12, before = [], i;
    for (i = 1; i < n; i++) before[i] = prop.valueAtTime(t1 + (t2 - t1) * i / n, true);
    var easeIn = prop.keyInTemporalEase(k), easeOut = prop.keyOutTemporalEase(k);
    var side = isOut ? easeOut : easeIn;
    var avg = easelAverageSpeeds(prop, k1, k2, side.length);
    // Candidates: the ease AE reports for the Linear side, then constant speed.
    var reported = [], constant = [];
    for (i = 0; i < side.length; i++) {
        reported[i] = new KeyframeEase(side[i].speed, side[i].influence);
        constant[i] = new KeyframeEase(avg[i], 100 / 3);
    }
    var candidates = [reported, constant];
    for (var c = 0; c < candidates.length; c++) {
        prop.setInterpolationTypeAtKey(k, isOut ? inT : T.BEZIER, isOut ? T.BEZIER : outT);
        prop.setTemporalEaseAtKey(k, isOut ? easeIn : candidates[c], isOut ? candidates[c] : easeOut);
        var same = true;
        for (i = 1; i < n && same; i++) {
            same = easelSameValue(before[i], prop.valueAtTime(t1 + (t2 - t1) * i / n, true));
        }
        if (same) return;
    }
    prop.setTemporalEaseAtKey(k, easeIn, easeOut);
    prop.setInterpolationTypeAtKey(k, inT, outT);
}

// The reverse, for Set Linear: a Bezier side left alone (facing an unselected
// key) becomes Linear if that doesn't change the motion, so the key shows the
// full Linear icon.
function easelMatchBezierSide(prop, k, isOut) {
    var T = KeyframeInterpolationType;
    var k1 = isOut ? k : k - 1, k2 = isOut ? k + 1 : k;
    if (k1 < 1 || k2 > prop.numKeys) return;
    var inT = prop.keyInInterpolationType(k), outT = prop.keyOutInterpolationType(k);
    if ((isOut ? outT : inT) !== T.BEZIER) return;
    var t1 = prop.keyTime(k1), t2 = prop.keyTime(k2), n = 12, before = [], i;
    for (i = 1; i < n; i++) before[i] = prop.valueAtTime(t1 + (t2 - t1) * i / n, true);
    var easeIn = prop.keyInTemporalEase(k), easeOut = prop.keyOutTemporalEase(k);
    var cont = prop.keyTemporalContinuous(k), auto = prop.keyTemporalAutoBezier(k);
    var BEZ_BOTH = T.BEZIER;
    try { prop.setTemporalContinuousAtKey(k, false); } catch (e1) {}
    try { prop.setTemporalAutoBezierAtKey(k, false); } catch (e2) {}
    prop.setInterpolationTypeAtKey(k, isOut ? inT : T.LINEAR, isOut ? T.LINEAR : outT);
    for (i = 1; i < n; i++) {
        if (!easelSameValue(before[i], prop.valueAtTime(t1 + (t2 - t1) * i / n, true))) {
            // Ease first: setting an ease turns Linear sides into Bezier.
            prop.setInterpolationTypeAtKey(k, BEZ_BOTH, BEZ_BOTH);
            prop.setTemporalEaseAtKey(k, easeIn, easeOut);
            prop.setInterpolationTypeAtKey(k, inT, outT);
            try { prop.setTemporalContinuousAtKey(k, cont); } catch (e3) {}
            try { prop.setTemporalAutoBezierAtKey(k, auto); } catch (e4) {}
            return;
        }
    }
}

function easelApplyBezier(prop, k, doIn, doOut, o) {
    var inType = prop.keyInInterpolationType(k);
    var outType = prop.keyOutInterpolationType(k);
    var finalIn = doIn ? KeyframeInterpolationType.BEZIER : inType;
    var finalOut = doOut ? KeyframeInterpolationType.BEZIER : outType;

    // Continuous or auto-bezier keys would mirror one side onto the other.
    try { prop.setTemporalContinuousAtKey(k, false); } catch (e1) {}
    try { prop.setTemporalAutoBezierAtKey(k, false); } catch (e2) {}

    prop.setInterpolationTypeAtKey(k, finalIn, finalOut);
    var easeIn = prop.keyInTemporalEase(k);
    var easeOut = prop.keyOutTemporalEase(k);
    // A side at the start or end of the timeline has no neighbour: zero speed.
    var none = function (n) { var z = []; for (var i = 0; i < n; i++) z[i] = 0; return z; };
    if (doIn) easeIn = easelBuildEase(easeIn, o.inInf, o.inSlope,
        k > 1 ? easelAverageSpeeds(prop, k - 1, k, easeIn.length) : none(easeIn.length));
    if (doOut) easeOut = easelBuildEase(easeOut, o.outInf, o.outSlope,
        k < prop.numKeys ? easelAverageSpeeds(prop, k, k + 1, easeOut.length) : none(easeOut.length));
    prop.setTemporalEaseAtKey(k, easeIn, easeOut);
    prop.setInterpolationTypeAtKey(k, finalIn, finalOut);
}

function easelApplyKey(prop, k, doIn, doOut, o) {
    // Reset: the whole keyframe goes back to Linear on both sides.
    if (o.mode === "reset") {
        if (!prop.isInterpolationTypeValid(KeyframeInterpolationType.LINEAR)) return false;
        try { prop.setTemporalContinuousAtKey(k, false); } catch (e1) {}
        try { prop.setTemporalAutoBezierAtKey(k, false); } catch (e2) {}
        prop.setInterpolationTypeAtKey(k, KeyframeInterpolationType.LINEAR, KeyframeInterpolationType.LINEAR);
        return true;
    }
    // Auto Bezier: the whole keyframe becomes Auto Bezier (AE's round keyframe icon).
    if (o.mode === "autobezier") {
        if (!prop.isInterpolationTypeValid(KeyframeInterpolationType.BEZIER)) return false;
        prop.setInterpolationTypeAtKey(k, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER);
        prop.setTemporalContinuousAtKey(k, true);
        prop.setTemporalAutoBezierAtKey(k, true);
        return true;
    }
    if (o.mode === "hold") {
        var HOLD = KeyframeInterpolationType.HOLD;
        if (!prop.isInterpolationTypeValid(HOLD)) return false;
        // The in side becomes Hold too (full square icon) when the span into this key
        // is already held: first key, or the previous key holds. Keys run in order,
        // so a selected previous key is already Hold here. Otherwise the in side is
        // left alone so the motion into this key doesn't change.
        var inHeld = k === 1 || prop.keyOutInterpolationType(k - 1) === HOLD;
        try { prop.setTemporalContinuousAtKey(k, false); } catch (e3) {}
        try { prop.setTemporalAutoBezierAtKey(k, false); } catch (e4) {}
        prop.setInterpolationTypeAtKey(k, inHeld ? HOLD : prop.keyInInterpolationType(k), HOLD);
        return true;
    }
    if (!doIn && !doOut) return false;
    // Paste: sides copied from Linear or Hold keys come back as Linear or Hold,
    // the rest get the copied Bezier ease.
    if (o.mode === "paste") {
        var T = KeyframeInterpolationType;
        var typeOf = function (s) {
            var t = null;
            if (s === "linear") t = T.LINEAR;
            if (s === "hold") t = T.HOLD;
            if (t !== null && !prop.isInterpolationTypeValid(t)) t = null;
            return t;
        };
        var inT = doIn ? typeOf(o.inType) : null, outT = doOut ? typeOf(o.outType) : null;
        var bezIn = doIn && inT === null, bezOut = doOut && outT === null;
        if ((bezIn || bezOut) && !prop.isInterpolationTypeValid(T.BEZIER)) return false;
        if (bezIn || bezOut) easelApplyBezier(prop, k, bezIn, bezOut, o);
        if (inT !== null || outT !== null) {
            try { prop.setTemporalContinuousAtKey(k, false); } catch (e5) {}
            try { prop.setTemporalAutoBezierAtKey(k, false); } catch (e6) {}
            prop.setInterpolationTypeAtKey(k,
                inT !== null ? inT : prop.keyInInterpolationType(k),
                outT !== null ? outT : prop.keyOutInterpolationType(k));
        }
        return true;
    }
    if (o.mode === "linear") {
        if (!prop.isInterpolationTypeValid(KeyframeInterpolationType.LINEAR)) return false;
        prop.setInterpolationTypeAtKey(k,
            doIn ? KeyframeInterpolationType.LINEAR : prop.keyInInterpolationType(k),
            doOut ? KeyframeInterpolationType.LINEAR : prop.keyOutInterpolationType(k));
        // The side left alone shows as Linear too, if its motion stays the same.
        try {
            if (!doOut) easelMatchBezierSide(prop, k, true);
            if (!doIn) easelMatchBezierSide(prop, k, false);
        } catch (e8) {}
        return true;
    }
    if (!prop.isInterpolationTypeValid(KeyframeInterpolationType.BEZIER)) return false;
    easelApplyBezier(prop, k, doIn, doOut, o);
    // The side left alone (facing an unselected key) shows as eased too, if that
    // can be done without changing its motion.
    try {
        if (!doOut) easelMatchLinearSide(prop, k, true);
        if (!doIn) easelMatchLinearSide(prop, k, false);
    } catch (e7) {}
    return true;
}

// mode: "bezier" | "linear" | "hold" | "reset" | "autobezier" | "paste". sides: "both" | "out" | "in" | "all".
// outType / inType (paste only): "bezier" | "linear" | "hold", the copied keys' side types.
// "all" eases both sides of every selected key, including the sides facing unselected keys.
// In every mode, a selected first or last key also gets its outside-the-timeline side set.
function easelApply(outInf, inInf, outSlope, inSlope, mode, sides, outType, inType) {
    var changed = 0, undoOpen = false;
    try {
        var targets = easelTargets();
        if (!targets.length) return easelError("Select keyframes first");
        var o = { outInf: outInf, inInf: inInf, outSlope: outSlope, inSlope: inSlope, mode: mode,
            outType: outType, inType: inType };

        app.beginUndoGroup("Easel: apply ease");
        undoOpen = true;
        for (var t = 0; t < targets.length; t++) changed += easelApplyProp(targets[t], o, sides);
    } catch (err) {
        return easelError(err.toString());
    } finally {
        if (undoOpen) app.endUndoGroup();
    }
    return '{"ok":true,"keys":' + changed + "}";
}

// Paste with one copied ease per property: each selected property takes the
// copied entry with the same matchName (Position from Position, Scale from
// Scale; the 2nd copied Position goes to the 2nd selected Position, and so on).
// A property with no match takes the first copied entry.
// list: [{match, out, in, outSlope, inSlope, outType, inType}, ...]
function easelPaste(list) {
    var changed = 0, undoOpen = false;
    try {
        var targets = easelTargets();
        if (!targets.length) return easelError("Select keyframes first");
        if (!list || !list.length) return easelError("Copy an ease first");
        var used = {};
        app.beginUndoGroup("Easel: paste ease");
        undoOpen = true;
        for (var t = 0; t < targets.length; t++) {
            var name = targets[t].matchName, nth = used[name] || 0, seen = 0, e = null;
            used[name] = nth + 1;
            for (var i = 0; i < list.length; i++) {
                if (list[i].match !== name) continue;
                e = list[i];
                if (seen++ === nth) break;
            }
            if (e === null) e = list[0];
            changed += easelApplyProp(targets[t], { outInf: e.out, inInf: e["in"], outSlope: e.outSlope,
                inSlope: e.inSlope, mode: "paste", outType: e.outType, inType: e.inType }, "all");
        }
    } catch (err) {
        return easelError(err.toString());
    } finally {
        if (undoOpen) app.endUndoGroup();
    }
    return '{"ok":true,"keys":' + changed + "}";
}

// Applies o to the selected keys of one property. Returns how many keys changed.
function easelApplyProp(prop, o, sides) {
    var changed = 0, selected = prop.selectedKeys, count = prop.numKeys;
    for (var s = 0; s < selected.length; s++) {
        var k = selected[s];
        var prevSel = k > 1 && easelIsSelected(prop, k - 1, selected);
        var nextSel = k < count && easelIsSelected(prop, k + 1, selected);
        // Inside a run, ease only the spans between selected keys.
        // A lone selected key is eased on both of its sides.
        var doOut = k < count && (nextSel || !prevSel);
        var doIn = k > 1 && (prevSel || !nextSel);
        if (sides === "out") doIn = false;
        if (sides === "in") doOut = false;
        if (sides === "all") { doIn = true; doOut = true; }
        // Sides facing outside the timeline never affect motion, but AE draws them.
        // Easing them too gives the full Easy Ease (hourglass) keyframe icon.
        if (k === 1 && sides !== "out") doIn = true;
        if (k === count && sides !== "in") doOut = true;
        if (easelApplyKey(prop, k, doIn, doOut, o)) changed++;
    }
    return changed;
}

// ---------- Clone keys ----------

function easelIsSpatialValue(prop) {
    var t = prop.propertyValueType;
    return t === PropertyValueType.TwoD_SPATIAL || t === PropertyValueType.ThreeD_SPATIAL;
}

// Everything needed to recreate one keyframe.
function easelSnapshotKey(prop, k) {
    var s = {
        time: prop.keyTime(k), value: prop.keyValue(k),
        inType: prop.keyInInterpolationType(k), outType: prop.keyOutInterpolationType(k),
        inEase: prop.keyInTemporalEase(k), outEase: prop.keyOutTemporalEase(k),
        tCont: false, tAuto: false
    };
    try { s.tCont = prop.keyTemporalContinuous(k); s.tAuto = prop.keyTemporalAutoBezier(k); } catch (e1) {}
    if (easelIsSpatialValue(prop)) {
        s.inTan = prop.keyInSpatialTangent(k); s.outTan = prop.keyOutSpatialTangent(k);
        try { s.sCont = prop.keySpatialContinuous(k); s.sAuto = prop.keySpatialAutoBezier(k); } catch (e2) {}
    }
    return s;
}

// Copies a fresh KeyframeEase array (the objects AE returns can't be reused as-is everywhere).
function easelCopyEase(list) {
    var out = [];
    for (var i = 0; i < list.length; i++) out.push(new KeyframeEase(list[i].speed, list[i].influence));
    return out;
}

function easelWriteKey(prop, s, time, reverse) {
    var k = prop.addKey(time);
    prop.setValueAtKey(k, s.value);
    // Reversed: what came in now goes out, and the other way round.
    var inType = reverse ? s.outType : s.inType, outType = reverse ? s.inType : s.outType;
    var inEase = reverse ? s.outEase : s.inEase, outEase = reverse ? s.inEase : s.outEase;
    try { prop.setInterpolationTypeAtKey(k, inType, outType); } catch (e1) {}
    try { prop.setTemporalEaseAtKey(k, easelCopyEase(inEase), easelCopyEase(outEase)); } catch (e2) {}
    try { prop.setTemporalContinuousAtKey(k, s.tCont); prop.setTemporalAutoBezierAtKey(k, s.tAuto); } catch (e3) {}
    try { prop.setInterpolationTypeAtKey(k, inType, outType); } catch (e4) {}
    if (s.inTan) {
        try {
            prop.setSpatialTangentsAtKey(k, reverse ? s.outTan : s.inTan, reverse ? s.inTan : s.outTan);
            if (s.sCont !== undefined) { prop.setSpatialContinuousAtKey(k, s.sCont); prop.setSpatialAutoBezierAtKey(k, s.sAuto); }
        } catch (e5) {}
    }
}

// Copies the selected keyframes to the playhead. The earliest selected key (or, reversed,
// the latest) lands at the playhead; spacing is kept across all selected properties.
// reverse: mirror the timing so the motion plays backwards.
// The copies end up selected; selectAll keeps the originals selected too.
function easelClone(reverse, selectAll) {
    var undoOpen = false, count = 0;
    try {
        var comp = app.project ? app.project.activeItem : null;
        var targets = easelTargets();
        if (!targets.length) return easelError("Select keyframes first");

        // Snapshot first: adding keys shifts key indexes.
        var jobs = [], first = Infinity, last = -Infinity, t, i;
        for (t = 0; t < targets.length; t++) {
            var p = targets[t], keys = [], sel = p.selectedKeys;
            for (i = 0; i < sel.length; i++) {
                var s = easelSnapshotKey(p, sel[i]);
                keys.push(s);
                if (s.time < first) first = s.time;
                if (s.time > last) last = s.time;
            }
            jobs.push({ prop: p, keys: keys });
        }
        var playhead = comp.time;

        app.beginUndoGroup(reverse ? "Easel: reversed clone" : "Easel: clone keys");
        undoOpen = true;
        for (t = 0; t < jobs.length; t++) {
            var job = jobs[t], newTimes = [];
            for (i = 0; i < job.keys.length; i++) {
                var src = job.keys[i];
                var time = reverse ? playhead + (last - src.time) : playhead + (src.time - first);
                easelWriteKey(job.prop, src, time, reverse);
                newTimes.push(time);
                count++;
            }
            // Selection: the copies, plus the originals with selectAll (found again by time).
            var prop = job.prop, keepTimes = [];
            keepTimes = newTimes.slice();
            if (selectAll) for (i = 0; i < job.keys.length; i++) keepTimes.push(job.keys[i].time);
            for (i = 1; i <= prop.numKeys; i++) prop.setSelectedAtKey(i, false);
            for (i = 0; i < keepTimes.length; i++) prop.setSelectedAtKey(prop.nearestKeyIndex(keepTimes[i]), true);
        }
    } catch (err) {
        return easelError(err.toString());
    } finally {
        if (undoOpen) app.endUndoGroup();
    }
    return '{"ok":true,"keys":' + count + "}";
}

function easelJsonString(s) {
    return '"' + String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]+/g, " ") + '"';
}

// Reads the ease of the first selected span of every selected property.
// The first property's ease goes to the graph; "props" holds one entry per
// property (with its matchName), so Paste can give each property its own ease.
function easelRead() {
    try {
        var targets = easelTargets();
        if (!targets.length) return easelError("Select keyframes first");
        var first = null, list = [];
        for (var t = 0; t < targets.length; t++) {
            var fields = easelReadProp(targets[t]);
            if (fields === null) continue;
            if (first === null) first = fields;
            list.push("{" + '"match":' + easelJsonString(targets[t].matchName) + "," + fields + "}");
        }
        if (first === null) return easelError("Need two keyframes");
        return '{"ok":true,' + first + ',"props":[' + list.join(",") + "]}";
    } catch (err) {
        return easelError(err.toString());
    }
}

// The ease fields of one property's first selected span, or null without two keys.
function easelReadProp(prop) {
    var selected = prop.selectedKeys, k1 = selected[0], k2;
    if (selected.length > 1) k2 = selected[1];
    else if (k1 < prop.numKeys) k2 = k1 + 1;
    else if (k1 > 1) { k2 = k1; k1 = k1 - 1; }
    else return null;

    var easeOut = prop.keyOutTemporalEase(k1), easeIn = prop.keyInTemporalEase(k2);
    var outAvg = easelAverageSpeeds(prop, k1, k2, easeOut.length);
    var inAvg = easelAverageSpeeds(prop, k1, k2, easeIn.length);
    var d = 0;
    for (var i = 0; i < outAvg.length; i++) {
        if (Math.abs(outAvg[i]) > 1e-6) { d = i; break; }
    }
    var outSlope = Math.abs(outAvg[d]) > 1e-6 ? easeOut[d].speed / outAvg[d] : 0;
    var inSlope = Math.abs(inAvg[d]) > 1e-6 ? easeIn[d].speed / inAvg[d] : 0;
    var outInf = easeOut[d].influence, inInf = easeIn[d].influence;
    // A Linear side is a straight line: show it as speed 1x the average.
    var LIN = KeyframeInterpolationType.LINEAR;
    if (prop.keyOutInterpolationType(k1) === LIN) { outSlope = 1; outInf = 33.3; }
    if (prop.keyInInterpolationType(k2) === LIN) { inSlope = 1; inInf = 33.3; }
    // (Plain ifs: ExtendScript misreads chained ?: expressions.)
    var typeName = function (t) {
        if (t === LIN) return "linear";
        if (t === KeyframeInterpolationType.HOLD) return "hold";
        return "bezier";
    };
    return '"out":' + outInf + ',"in":' + inInf +
        ',"outSlope":' + outSlope + ',"inSlope":' + inSlope +
        ',"outType":"' + typeName(prop.keyOutInterpolationType(k1)) +
        '","inType":"' + typeName(prop.keyInInterpolationType(k2)) + '"';
}

// A short text that changes whenever the keyframe selection changes.
function easelSelectionKey() {
    var comp = app.project ? app.project.activeItem : null;
    if (!(comp instanceof CompItem)) return "";
    var targets = easelTargets(), parts = [comp.id];
    for (var i = 0; i < targets.length; i++) {
        var p = targets[i];
        parts.push(p.propertyGroup(p.propertyDepth).index + "/" + p.propertyDepth + "/" + p.propertyIndex +
            "/" + p.name + "/" + p.numKeys + ":" + p.selectedKeys.join(","));
    }
    return targets.length ? parts.join("|") : "";
}

// Polled by the panel: reads the ease only when the selection changed since lastKey.
function easelPoll(lastKey) {
    try {
        var key = easelSelectionKey();
        if (key === lastKey) return '{"same":true}';
        var keyJson = '"key":"' + key.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
        if (!key) return "{" + keyJson + ',"ok":false}';
        var r = easelRead();
        return "{" + keyJson + "," + r.substring(1);
    } catch (err) {
        return '{"same":true}';
    }
}

// ---------- Files ----------
// Text crosses the bridge URI-encoded so quotes and non-Latin names stay safe.

function easelDataFile(name) {
    var dir = new Folder(Folder.userData.fsName + "/Easel");
    if (!dir.exists) dir.create();
    return new File(dir.fsName + "/" + name);
}

function easelPresetFile() {
    return easelDataFile("presets.json");
}

function easelReadText(f) {
    if (!f || !f.exists) return "";
    f.encoding = "UTF-8";
    if (!f.open("r")) return "";
    var text = f.read();
    f.close();
    return encodeURIComponent(text);
}

function easelWriteText(f, encoded) {
    f.encoding = "UTF-8";
    if (!f.open("w")) return easelError("Could not write " + f.name);
    f.write(decodeURIComponent(encoded));
    f.close();
    return '{"ok":true}';
}

function easelLoadPresets() {
    try { return easelReadText(easelPresetFile()); } catch (err) { return ""; }
}

function easelSavePresets(encoded) {
    try { return easelWriteText(easelPresetFile(), encoded); } catch (err) { return easelError(err.toString()); }
}

function easelLoadSettings() {
    try { return easelReadText(easelDataFile("settings.json")); } catch (err) { return ""; }
}

function easelSaveSettings(encoded) {
    try { return easelWriteText(easelDataFile("settings.json"), encoded); } catch (err) { return easelError(err.toString()); }
}

function easelExportPresets(encoded) {
    try {
        var start = new File(Folder.myDocuments.fsName + "/Easel presets.json");
        var f = start.saveDlg("Export Easel presets", "JSON:*.json");
        if (!f) return '{"ok":false,"cancelled":true}';
        if (!/\.json$/i.test(f.name)) f = new File(f.fsName + ".json");
        return easelWriteText(f, encoded);
    } catch (err) {
        return easelError(err.toString());
    }
}

// Returns the chosen file's text (encoded), or "" when cancelled.
function easelImportPresets() {
    try {
        var f = File.openDialog("Import Easel presets", "JSON:*.json", false);
        return f ? easelReadText(f) : "";
    } catch (err) {
        return "";
    }
}
