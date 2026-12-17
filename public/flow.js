/*
 * flow.js — โฟลว์ชาร์ต (/flow) แบบ Flowgorithm สำหรับห้องเรียน
 *
 * - ผังงานแบบมีโครงสร้าง (structured): แตะ "+" บนเส้นเพื่อแทรกสัญลักษณ์ ระบบจัดวางให้เอง → ใช้บนมือถือได้
 * - สัญลักษณ์มีสี: ประกาศตัวแปร · กำหนดค่า · รับค่า · แสดงผล · ถ้า (If) · วนซ้ำ While / For / Do · คอมเมนต์
 * - นิพจน์ใช้ไวยากรณ์ Python (สอนต่อเนื่องกับหลักสูตร Python) — ผังงานถูกแปลงเป็นโค้ด Python แล้วรันใน Pyodide จริง
 *   (py/nb-worker.js + py/kernel.py) โดยแทรก __s("id") ก่อนแต่ละสัญลักษณ์เพื่อไฮไลต์ทีละขั้นและอ่านค่าตัวแปร
 * - รันต่อเนื่องปรับความเร็วได้ · ทีละขั้น · พัก · หยุด · ดูค่าตัวแปร · ดูโค้ด Python (เปิดต่อในห้องเขียนโค้ดได้)
 * - หน้าเว็บ cross-origin isolated: worker รอที่แต่ละขั้นจริง (Atomics) · ถ้าไม่ได้: รันรวดเดียวแล้วเล่นย้อนทีละขั้น
 *   และรับ input ด้วยการรันใหม่พร้อมคำตอบที่สะสม (ข้ามขั้นที่แสดงไปแล้ว)
 * - error แสดงตามจริงของ Python (ภาษาอังกฤษ) และไฮไลต์สัญลักษณ์ที่ผิดเป็นสีแดง
 * - บันทึกใน localStorage หลายผัง · ล็อกอินแล้วซิงก์ขึ้นบัญชี เปิดต่อได้ทุกเครื่อง (lab-sync.js)
 */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const uid = () => Math.random().toString(36).slice(2, 9);
  const STORE = "cq-flow-v1";
  const NAME_RE = /^[A-Za-z_฀-๿][\w฀-๿]*$/;
  const TARGET_RE = /^[A-Za-z_฀-๿][\w฀-๿]*(\[[^\]]+\])*$/;

  /* ═══════════════ ชนิดสัญลักษณ์ ═══════════════ */
  const TYPES = {
    declare: { th: "ประกาศตัวแปร", en: "Declare", fill: "#fff3c4", stroke: "#d48806" },
    assign:  { th: "กำหนดค่า", en: "Assign", fill: "#fff9db", stroke: "#c9a400" },
    input:   { th: "รับค่า", en: "Input", fill: "#dbeafe", stroke: "#2563eb" },
    output:  { th: "แสดงผล", en: "Output", fill: "#dcfce7", stroke: "#16a34a" },
    if:      { th: "ถ้า (If)", en: "If", fill: "#ffe4cc", stroke: "#ea580c" },
    while:   { th: "วนซ้ำ While", en: "While", fill: "#fce7f3", stroke: "#db2777" },
    for:     { th: "วนซ้ำ For", en: "For", fill: "#f3e8ff", stroke: "#9333ea" },
    do:      { th: "ทำ-แล้ว-วน (Do)", en: "Do", fill: "#ffe4e6", stroke: "#e11d48" },
    comment: { th: "คอมเมนต์", en: "Comment", fill: "#f3f4f6", stroke: "#9ca3af" },
  };
  const TERM = { fill: "#ede9fe", stroke: "#7c3aed" };
  const DTYPES = { int: "จำนวนเต็ม (int)", float: "ทศนิยม (float)", str: "ข้อความ (str)", bool: "จริง/เท็จ (bool)" };

  const newBlock = t => {
    const b = { id: uid(), t };
    if (t === "declare") Object.assign(b, { names: "", dtype: "int", array: false, size: "" });
    if (t === "assign") Object.assign(b, { v: "", e: "" });
    if (t === "input") Object.assign(b, { v: "" });
    if (t === "output") Object.assign(b, { e: "", nl: true });
    if (t === "if") Object.assign(b, { c: "", yes: [], no: [] });
    if (t === "while" || t === "do") Object.assign(b, { c: "", body: [] });
    if (t === "for") Object.assign(b, { v: "i", from: "1", to: "10", step: "1", body: [] });
    if (t === "comment") Object.assign(b, { text: "" });
    return b;
  };
  const B = (t, o) => Object.assign(newBlock(t), o);

  /* ═══════════════ ตัวอย่าง ═══════════════ */
  const EXAMPLES = [
    { name: "ทักทาย (รับค่า/แสดงผล)", body: () => [
      B("declare", { names: "name", dtype: "str" }),
      B("output", { e: '"ชื่ออะไรครับ"' }),
      B("input", { v: "name" }),
      B("output", { e: '"สวัสดี", name' }),
    ] },
    { name: "เลขคู่หรือคี่ (If)", body: () => [
      B("declare", { names: "n", dtype: "int" }),
      B("output", { e: '"ใส่ตัวเลข"' }),
      B("input", { v: "n" }),
      B("if", { c: "n % 2 == 0", yes: [B("output", { e: 'n, "เป็นเลขคู่"' })], no: [B("output", { e: 'n, "เป็นเลขคี่"' })] }),
    ] },
    { name: "ผลรวม 1 ถึง n (For)", body: () => [
      B("declare", { names: "n, total", dtype: "int" }),
      B("input", { v: "n" }),
      B("assign", { v: "total", e: "0" }),
      B("for", { v: "i", from: "1", to: "n", step: "1", body: [B("assign", { v: "total", e: "total + i" })] }),
      B("output", { e: '"ผลรวม =", total' }),
    ] },
    { name: "นับถอยหลัง (While)", body: () => [
      B("declare", { names: "count", dtype: "int" }),
      B("assign", { v: "count", e: "5" }),
      B("while", { c: "count > 0", body: [B("output", { e: "count" }), B("assign", { v: "count", e: "count - 1" })] }),
      B("output", { e: '"ปล่อยจรวด!"' }),
    ] },
    { name: "เกรดจากคะแนน (If ซ้อน)", body: () => [
      B("declare", { names: "score", dtype: "int" }),
      B("input", { v: "score" }),
      B("if", { c: "score >= 80", yes: [B("output", { e: '"เกรด A"' })], no: [
        B("if", { c: "score >= 50", yes: [B("output", { e: '"ผ่าน"' })], no: [B("output", { e: '"ไม่ผ่าน"' })] }),
      ] }),
    ] },
  ];

  /* ═══════════════ ที่เก็บ ═══════════════ */
  const newChart = (name, body) => ({ id: uid(), name, body: body || [], updated: Date.now() });
  let db = null;
  try { db = JSON.parse(localStorage.getItem(STORE) || "null"); } catch (e) { db = null; }
  if (!db || !Array.isArray(db.charts) || !db.charts.length) {
    const c = Object.assign(newChart("ผังงานที่ 1", EXAMPLES[0].body()), { pristine: true });
    db = { charts: [c], current: c.id, zoom: 1 };
  }
  let chart = db.charts.find(c => c.id === db.current) || db.charts[0];
  let saveTimer = null;
  function persist() { try { localStorage.setItem(STORE, JSON.stringify(db)); } catch (e) { setStatus("บันทึกในเครื่องไม่ได้ (โหมดส่วนตัว?)", "bad"); } }
  let sync = null;   // lab-sync.js (สร้างตอนท้ายไฟล์)
  function changed() { chart.updated = Date.now(); delete chart.pristine; clearTimeout(saveTimer); saveTimer = setTimeout(persist, 300); if (sync) sync.touch(chart.id); render(); }
  window.addEventListener("pagehide", persist);
  // เปิดหลายแท็บ: รับผังที่ใหม่กว่าจากแท็บอื่น (กันแท็บเก่าบันทึกทับ)
  window.addEventListener("storage", e => {
    if (e.key !== STORE || !e.newValue) return;
    let other; try { other = JSON.parse(e.newValue); } catch (err) { return; }
    if (!other || !Array.isArray(other.charts)) return;
    let cur = false;
    other.charts.forEach(oc => {
      const mine = db.charts.find(c => c.id === oc.id);
      if (!mine) db.charts.push(oc);
      else if ((oc.updated || 0) > (mine.updated || 0)) { Object.assign(mine, oc); if (mine === chart) cur = true; }
    });
    if (cur && !run.active) render();
  });

  const statusEl = $("status");
  function setStatus(text, kind) { statusEl.textContent = text; statusEl.className = "fl-status" + (kind ? " " + kind : ""); }

  /* ═══════════════ ค้นหา/แก้ไขโครงสร้าง ═══════════════ */
  function childLists(b) {
    if (b.t === "if") return [["yes", b.yes], ["no", b.no]];
    if (b.body) return [["body", b.body]];
    return [];
  }
  function findBlock(id, list = chart.body) {
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.id === id) return { list, index: i, block: b };
      for (const [, l] of childLists(b)) { const r = findBlock(id, l); if (r) return r; }
    }
    return null;
  }
  function walk(list, fn) { list.forEach(b => { fn(b); childLists(b).forEach(([, l]) => walk(l, fn)); }); }
  function cloneBlock(b) {
    const c = JSON.parse(JSON.stringify(b));
    const reid = x => { x.id = uid(); childLists(x).forEach(([, l]) => l.forEach(reid)); };
    reid(c);
    return c;
  }
  function declaredTypes() {
    const types = {};
    walk(chart.body, b => {
      if (b.t !== "declare") return;
      b.names.split(",").map(s => s.trim()).filter(Boolean).forEach(n => { if (!(n in types)) types[n] = b.array ? "list" : b.dtype; });
    });
    return types;
  }

  /* ═══════════════ ข้อความบนสัญลักษณ์ ═══════════════ */
  function labelOf(b) {
    switch (b.t) {
      case "declare": return (b.array ? b.dtype + "[" + (b.size || "?") + "] " : b.dtype + " ") + (b.names || "?");
      case "assign": return (b.v || "?") + " = " + (b.e || "?");
      case "input": return "รับค่า " + (b.v || "?");
      case "output": return "แสดง " + (b.e || "?");
      case "if": case "while": case "do": return b.c || "?";
      case "for": return (b.v || "?") + " = " + (b.from || "?") + " ถึง " + (b.to || "?") + (String(b.step).trim() !== "1" ? " ทีละ " + b.step : "");
      case "comment": return "# " + (b.text || "");
    }
    return "";
  }
  const measureCtx = document.createElement("canvas").getContext("2d");
  const FONT = "14px 'JetBrains Mono', 'IBM Plex Sans Thai', monospace";
  function textW(s) { measureCtx.font = FONT; return Math.ceil(measureCtx.measureText(s).width); }
  const clip = s => (s.length > 42 ? s.slice(0, 40) + "…" : s);

  /* ═══════════════ จัดวาง (ขนาด) ═══════════════ */
  const SH = 44, DH = 58, HH = 46, GAP = 36, MINW = 120;
  const sizeMemo = new Map();
  function sizeSeq(list) {
    let l = MINW / 2, r = MINW / 2, h = GAP;
    list.forEach(b => { const s = sizeBlock(b); l = Math.max(l, s.l); r = Math.max(r, s.r); h += s.h + GAP; });
    return { l, r, h };
  }
  function sizeBlock(b) {
    if (sizeMemo.has(b.id)) return sizeMemo.get(b.id);
    const tw = textW(clip(labelOf(b)));
    let s;
    if (b.t === "if") {
      const dw = Math.max(110, tw + 76);
      const L = sizeSeq(b.no), R = sizeSeq(b.yes);
      const lo = Math.max(L.r + 18, dw / 2 + 16), ro = Math.max(R.l + 18, dw / 2 + 16);   // ระยะจากกึ่งกลางถึงเส้นกิ่ง
      s = { l: lo + L.l, r: ro + R.r, h: DH / 2 + Math.max(L.h, R.h) + 26, dw, lo, ro, L, R };
    } else if (b.t === "while" || b.t === "for" || b.t === "do") {
      const hw = Math.max(110, tw + 54);
      const Bd = sizeSeq(b.body);
      const side = Math.max(Bd.l, hw / 2) + 26, sideR = Math.max(Bd.r, hw / 2) + 26;
      s = { l: side + 6, r: sideR + 6, h: (b.t === "do" ? Bd.h + HH + 16 : HH + Bd.h + 40), hw, side, sideR, Bd };
    } else {
      const w = Math.max(MINW, tw + (b.t === "input" || b.t === "output" ? 52 : 34));
      s = { l: w / 2, r: w / 2, h: SH, w };
    }
    sizeMemo.set(b.id, s);
    return s;
  }

  /* ═══════════════ วาด SVG ═══════════════ */
  let lists = new Map();   // key ของจุดแทรก → array
  function shapeSvg(kind, cx, y, w, h, style, id, text, title) {
    const x = cx - w / 2;
    let el;
    if (kind === "term") el = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}"/>`;
    else if (kind === "rect") el = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4"/>`;
    else if (kind === "declare") el = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4"/><path class="inner" d="M${x + 9} ${y}V${y + h}M${x} ${y + 9}H${x + w}"/>`;
    else if (kind === "para") { const k = 14; el = `<polygon points="${x + k},${y} ${x + w},${y} ${x + w - k},${y + h} ${x},${y + h}"/>`; }
    else if (kind === "diamond") el = `<polygon points="${cx},${y} ${cx + w / 2},${y + h / 2} ${cx},${y + h} ${cx - w / 2},${y + h / 2}"/>`;
    else if (kind === "hex") { const k = 16; el = `<polygon points="${x + k},${y} ${x + w - k},${y} ${x + w},${y + h / 2} ${x + w - k},${y + h} ${x + k},${y + h} ${x},${y + h / 2}"/>`; }
    else if (kind === "comment") el = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" stroke-dasharray="5 4"/>`;
    return `<g class="shape" data-id="${id}" style="--f:${style.fill};--s:${style.stroke}" tabindex="0" role="button" aria-label="${esc(title)}">` +
      `<title>${esc(title)}</title>${el}<text x="${cx}" y="${y + h / 2}">${esc(text)}</text></g>`;
  }
  const line = (pts, arrow) => `<polyline class="ln" points="${pts.map(p => p.join(",")).join(" ")}"${arrow ? ' marker-end="url(#arr)"' : ""}/>`;
  // จุดแทรก = ตัวลูกศรเอง (แบบ Flowgorithm): พื้นที่แตะโปร่งใสกว้าง 44px ครอบเส้น · เลื่อนเมาส์/โฟกัสแล้วเส้นเป็นสีม่วง
  const plus = (cx, y0, key, idx) => `<g class="ins" data-key="${key}" data-idx="${idx}" tabindex="0" role="button" aria-label="แทรกสัญลักษณ์ที่ลูกศรนี้">` +
    `<rect class="hit" x="${cx - 22}" y="${y0}" width="44" height="${GAP}"/><line class="hl" x1="${cx}" y1="${y0 + 2}" x2="${cx}" y2="${y0 + GAP - 9}"/></g>`;

  function drawSeq(list, key, cx, y, out) {
    lists.set(key, list);
    const conn = (yy, idx) => { out.push(line([[cx, yy], [cx, yy + GAP]], true)); out.push(plus(cx, yy, key, idx)); };
    conn(y, 0); y += GAP;
    list.forEach((b, i) => { y = drawBlock(b, cx, y, out); conn(y, i + 1); y += GAP; });
    return y;
  }
  function drawBlock(b, cx, y, out) {
    const s = sizeBlock(b), st = TYPES[b.t], full = labelOf(b), text = clip(full), title = st.th + ": " + full;
    if (b.t === "if") {
      out.push(shapeSvg("diamond", cx, y, s.dw, DH, st, b.id, text, title));
      const my = y + DH / 2, lx = cx - s.lo, rx = cx + s.ro;
      out.push(line([[cx - s.dw / 2, my], [lx, my]]), line([[cx + s.dw / 2, my], [rx, my]]));
      out.push(`<text class="lbl" x="${cx - s.dw / 2 - 4}" y="${my - 12}" text-anchor="end">เท็จ</text><text class="lbl" x="${cx + s.dw / 2 + 4}" y="${my - 12}" text-anchor="start">จริง</text>`);
      const ly = drawSeq(b.no, b.id + ":no", lx, my, out), ry = drawSeq(b.yes, b.id + ":yes", rx, my, out);
      const merge = y + s.h - 14;
      out.push(line([[lx, ly], [lx, merge], [cx, merge]]), line([[rx, ry], [rx, merge], [cx, merge]]), line([[cx, merge], [cx, y + s.h]]));
      out.push(`<circle class="dot" cx="${cx}" cy="${merge}" r="4"/>`);
      return y + s.h;
    }
    if (b.t === "while" || b.t === "for") {
      out.push(shapeSvg("hex", cx, y, s.hw, HH, st, b.id, text, title));
      const by = y + HH, end = drawSeq(b.body, b.id + ":body", cx, by, out);
      const xl = cx - s.side, xr = cx + s.sideR, my = y + HH / 2;
      out.push(line([[cx, end], [cx, end + 10], [xl, end + 10], [xl, my], [cx - s.hw / 2, my]], true));   // วนกลับ
      out.push(line([[cx + s.hw / 2, my], [xr, my], [xr, end + 26], [cx, end + 26], [cx, y + s.h]]));     // ออกจากลูป
      out.push(`<text class="lbl" x="${cx + 16}" y="${by + 10}" text-anchor="start">จริง</text><text class="lbl" x="${cx + s.hw / 2 + 4}" y="${my - 12}" text-anchor="start">เท็จ</text>`);
      return y + s.h;
    }
    if (b.t === "do") {
      const top = y + 8;
      out.push(line([[cx, y], [cx, top]]));
      const end = drawSeq(b.body, b.id + ":body", cx, top, out);
      out.push(shapeSvg("hex", cx, end, s.hw, HH, st, b.id, text, title));
      const my = end + HH / 2, xl = cx - s.side;
      out.push(line([[cx - s.hw / 2, my], [xl, my], [xl, y + 4], [cx, y + 4]], true));   // จริง → ทำซ้ำ
      out.push(line([[cx, end + HH], [cx, y + s.h]]));
      out.push(`<text class="lbl" x="${cx - s.hw / 2 - 4}" y="${my - 12}" text-anchor="end">จริง</text><text class="lbl" x="${cx + 16}" y="${end + HH + 10}" text-anchor="start">เท็จ</text>`);
      return y + s.h;
    }
    const kind = b.t === "input" || b.t === "output" ? "para" : b.t === "declare" ? "declare" : b.t === "comment" ? "comment" : "rect";
    out.push(shapeSvg(kind, cx, y, s.w, SH, st, b.id, text, title));
    return y + SH;
  }

  const svgBox = $("svgBox"), canvas = $("canvas");
  let zoom = db.zoom || 1;
  function render() {
    sizeMemo.clear(); lists = new Map();
    const S = sizeSeq(chart.body);
    const termW = 110, pad = 24;
    const l = Math.max(S.l, termW / 2) + pad, r = Math.max(S.r, termW / 2) + pad;
    const cx = l, out = [];
    let y = pad;
    out.push(shapeSvg("term", cx, y, termW, 40, TERM, "start", "เริ่ม", "เริ่มต้นโปรแกรม"));
    y = drawSeq(chart.body, "main", cx, y + 40, out);
    out.push(shapeSvg("term", cx, y, termW, 40, TERM, "end", "จบ", "จบโปรแกรม"));
    const W = l + r, H = y + 40 + pad;
    svgBox.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" id="chartSvg" viewBox="0 0 ${W} ${H}" width="${W * zoom}" height="${H * zoom}" role="img" aria-label="ผังงาน ${esc(chart.name)}">` +
      `<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#4b5563"/></marker></defs>` +
      out.join("") + "</svg>";
    svgBox.dataset.w = W; svgBox.dataset.h = H;
    $("chartName").textContent = chart.name;
    if (run.current) markShape(run.current, run.errorId ? "error" : "running");
    if (run.errorId) markShape(run.errorId, "error");
    updatePython();
  }
  function setZoom(z) {
    zoom = Math.max(0.35, Math.min(2.2, z));
    db.zoom = zoom; persist();
    const svg = $("chartSvg");
    if (svg) { svg.setAttribute("width", svgBox.dataset.w * zoom); svg.setAttribute("height", svgBox.dataset.h * zoom); }
  }
  $("zoomIn").onclick = () => setZoom(zoom * 1.2);
  $("zoomOut").onclick = () => setZoom(zoom / 1.2);
  $("zoomFit").onclick = () => setZoom(Math.min((canvas.clientWidth - 16) / svgBox.dataset.w, 1.4));
  canvas.addEventListener("wheel", e => { if (e.ctrlKey) { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); } }, { passive: false });

  /* ═══════════════ แตะบนผัง ═══════════════ */
  let insertAt = null, editing = null, clipboard = null;
  svgBox.addEventListener("click", e => {
    if (run.active) { setStatus("กำลังรันอยู่ — กดหยุดก่อนแก้ไขผัง", "wait"); return; }
    const ins = e.target.closest(".ins"), sh = e.target.closest(".shape");
    if (ins) openPicker(ins.dataset.key, +ins.dataset.idx);
    else if (sh && sh.dataset.id !== "start" && sh.dataset.id !== "end") openEditor(findBlock(sh.dataset.id).block, false);
  });
  svgBox.addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.closest(".ins,.shape")) { e.preventDefault(); e.target.closest(".ins,.shape").dispatchEvent(new MouseEvent("click", { bubbles: true })); } });

  /* ───────── แผ่นเลือก/แก้ไข ───────── */
  function openSheet(el) { el.classList.remove("hide"); const f = el.querySelector("input,select,button:not([data-close])"); if (f) setTimeout(() => f.focus(), 30); }
  function closeSheets() { document.querySelectorAll(".fl-sheet").forEach(s => s.classList.add("hide")); svgBox.querySelectorAll(".ins.picked").forEach(n => n.classList.remove("picked")); }
  document.querySelectorAll(".fl-sheet").forEach(s => {
    s.addEventListener("click", e => { if (e.target === s || e.target.closest("[data-close]")) closeSheets(); });
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeSheets(); });

  function miniShape(t) {
    const st = TYPES[t];
    const k = { input: "para", output: "para", declare: "declare", if: "diamond", while: "hex", for: "hex", do: "hex", comment: "comment" }[t] || "rect";
    const h = k === "diamond" ? 34 : 26;
    return `<svg viewBox="0 0 70 ${h + 4}" width="70" height="${h + 4}" aria-hidden="true">` + shapeSvg(k, 35, 2, 64, h, st, "", "", "").replace(/<text[^>]*><\/text>/, "").replace(' tabindex="0" role="button"', "") + "</svg>";
  }
  function openPicker(key, idx) {
    insertAt = { key, idx };
    const arrow = svgBox.querySelector(`.ins[data-key="${key}"][data-idx="${idx}"]`);
    if (arrow) arrow.classList.add("picked");   // ให้เห็นว่าจะแทรกที่ลูกศรไหน
    const g = $("pickGrid");
    g.innerHTML = Object.keys(TYPES).map(t => `<button type="button" class="fl-pick-btn" data-t="${t}">${miniShape(t)}<span>${TYPES[t].th}</span></button>`).join("") +
      (clipboard ? `<button type="button" class="fl-pick-btn paste" data-t="paste"><span class="fl-paste-ic">📋</span><span>วาง: ${esc(clip(labelOf(clipboard)))}</span></button>` : "");
    openSheet($("pickSheet"));
  }
  $("pickGrid").addEventListener("click", e => {
    const btn = e.target.closest(".fl-pick-btn"); if (!btn) return;
    const list = lists.get(insertAt.key);
    if (btn.dataset.t === "paste") { list.splice(insertAt.idx, 0, cloneBlock(clipboard)); closeSheets(); changed(); return; }
    const b = newBlock(btn.dataset.t);
    closeSheets();
    if (b.t === "comment") { openEditor(b, true); return; }
    openEditor(b, true);
  });

  const FIELD = (id, label, value, opts = {}) =>
    `<label class="fl-field"><span>${label}</span><input id="${id}" value="${esc(value)}" ${opts.mono === false ? "" : 'class="mono"'} autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="${esc(opts.ph || "")}"></label>` +
    (opts.hint ? `<small class="fl-hint">${opts.hint}</small>` : "");
  function openEditor(b, isNew) {
    editing = { b, isNew };
    $("editTitle").textContent = (isNew ? "เพิ่ม: " : "แก้ไข: ") + TYPES[b.t].th;
    $("editErr").classList.add("hide");
    let h = "";
    if (b.t === "declare") {
      h = FIELD("fNames", "ชื่อตัวแปร (หลายตัวคั่นด้วย ,)", b.names, { ph: "เช่น x, y" }) +
        `<label class="fl-field"><span>ชนิดข้อมูล</span><select id="fType">${Object.entries(DTYPES).map(([k, v]) => `<option value="${k}"${b.dtype === k ? " selected" : ""}>${v}</option>`).join("")}</select></label>` +
        `<label class="fl-check"><input type="checkbox" id="fArray"${b.array ? " checked" : ""}> เป็นอาร์เรย์ (list)</label>` +
        FIELD("fSize", "ขนาดอาร์เรย์", b.size, { ph: "เช่น 5" });
    } else if (b.t === "assign") {
      h = FIELD("fVar", "ตัวแปร", b.v, { ph: "เช่น total หรือ a[i]" }) + FIELD("fExpr", "นิพจน์ (เขียนแบบ Python)", b.e, { ph: "เช่น total + 1" });
    } else if (b.t === "input") {
      h = FIELD("fVar", "รับค่าเก็บในตัวแปร", b.v, { ph: "เช่น n", hint: "แปลงชนิดตามที่ประกาศตัวแปรไว้ (int / float / bool) · ไม่ได้ประกาศ = ข้อความ (str)" });
    } else if (b.t === "output") {
      h = FIELD("fExpr", "สิ่งที่จะแสดง (นิพจน์ Python · หลายค่าคั่นด้วย ,)", b.e, { ph: 'เช่น "ผลรวม", total' }) +
        `<label class="fl-check"><input type="checkbox" id="fNl"${b.nl ? " checked" : ""}> ขึ้นบรรทัดใหม่หลังแสดงผล</label>`;
    } else if (b.t === "if" || b.t === "while" || b.t === "do") {
      h = FIELD("fCond", "เงื่อนไข (นิพจน์ Python)", b.c, { ph: "เช่น x > 0 and x < 10", hint: b.t === "do" ? "ทำในลูปก่อน 1 รอบ แล้ววนซ้ำต่อเมื่อเงื่อนไขเป็นจริง" : "" });
    } else if (b.t === "for") {
      h = FIELD("fVar", "ตัวแปรนับ", b.v, { ph: "i" }) + FIELD("fFrom", "เริ่มที่", b.from) + FIELD("fTo", "ถึง (รวมค่านี้ด้วย)", b.to) + FIELD("fStep", "เพิ่มทีละ (ติดลบ = นับถอยหลัง)", b.step);
    } else if (b.t === "comment") {
      h = FIELD("fText", "ข้อความคอมเมนต์", b.text, { mono: false });
    }
    $("editFields").innerHTML = h;
    ["copyBlock", "cutBlock", "delBlock"].forEach(id => $(id).classList.toggle("hide", isNew));
    openSheet($("editSheet"));
  }
  const val = id => ($(id) ? $(id).value.trim() : "");
  // คีย์บอร์ดมือถือใส่เครื่องหมายคำพูดโค้งเอง → Python อ่านไม่ออก
  const straight = s => s.replace(/[“”„‟″＂]/g, '"').replace(/[‘’‚‛′＇]/g, "'");
  $("editForm").addEventListener("submit", e => {
    e.preventDefault();
    const { b, isNew } = editing;
    const err = msg => { $("editErr").textContent = msg; $("editErr").classList.remove("hide"); };
    const next = {};
    if (b.t === "declare") {
      const names = val("fNames").split(",").map(s => s.trim()).filter(Boolean);
      if (!names.length) return err("ใส่ชื่อตัวแปรอย่างน้อย 1 ตัว");
      const bad = names.find(n => !NAME_RE.test(n)); if (bad) return err('ชื่อตัวแปร "' + bad + '" ใช้ไม่ได้ — ใช้ตัวอักษร ตัวเลข _ และห้ามขึ้นต้นด้วยตัวเลข');
      Object.assign(next, { names: names.join(", "), dtype: $("fType").value, array: $("fArray").checked, size: val("fSize") });
      if (next.array && !next.size) return err("ใส่ขนาดอาร์เรย์");
    } else if (b.t === "assign") {
      if (!TARGET_RE.test(val("fVar"))) return err("ชื่อตัวแปรใช้ไม่ได้");
      if (!val("fExpr")) return err("ใส่นิพจน์");
      Object.assign(next, { v: val("fVar"), e: straight(val("fExpr")) });
    } else if (b.t === "input") {
      if (!TARGET_RE.test(val("fVar"))) return err("ชื่อตัวแปรใช้ไม่ได้");
      next.v = val("fVar");
    } else if (b.t === "output") {
      if (!val("fExpr")) return err("ใส่สิ่งที่จะแสดง");
      Object.assign(next, { e: straight(val("fExpr")), nl: $("fNl").checked });
    } else if (b.t === "if" || b.t === "while" || b.t === "do") {
      if (!val("fCond")) return err("ใส่เงื่อนไข");
      next.c = straight(val("fCond"));
    } else if (b.t === "for") {
      if (!NAME_RE.test(val("fVar"))) return err("ชื่อตัวแปรนับใช้ไม่ได้");
      if (!val("fFrom") || !val("fTo") || !val("fStep")) return err("ใส่ค่าเริ่ม ค่าสุดท้าย และค่าที่เพิ่มให้ครบ");
      if (/^[-+]?0+(\.0*)?$/.test(val("fStep"))) return err("เพิ่มทีละ 0 ไม่ได้ (จะวนไม่รู้จบ)");
      Object.assign(next, { v: val("fVar"), from: straight(val("fFrom")), to: straight(val("fTo")), step: straight(val("fStep")) });
    } else if (b.t === "comment") {
      next.text = val("fText");
    }
    Object.assign(b, next);
    if (isNew) lists.get(insertAt.key).splice(insertAt.idx, 0, b);
    closeSheets();
    changed();
  });
  $("delBlock").onclick = () => {
    const f = findBlock(editing.b.id); if (!f) return;
    const inner = childLists(f.block).reduce((n, [, l]) => n + l.length, 0);
    if (inner && !confirm("ลบสัญลักษณ์นี้พร้อมสัญลักษณ์ข้างใน " + inner + " อัน?")) return;
    f.list.splice(f.index, 1); closeSheets(); changed();
  };
  $("copyBlock").onclick = () => { clipboard = cloneBlock(editing.b); closeSheets(); setStatus("คัดลอกแล้ว — แตะลูกศรตรงที่ต้องการแล้วเลือก \"วาง\"", "ok"); };
  $("cutBlock").onclick = () => {
    const f = findBlock(editing.b.id); if (!f) return;
    clipboard = cloneBlock(f.block); f.list.splice(f.index, 1); closeSheets(); changed();
    setStatus("ตัดแล้ว — แตะลูกศรตรงที่ต้องการแล้วเลือก \"วาง\"", "ok");
  };

  /* ═══════════════ แปลงเป็น Python ═══════════════ */
  function rangeArgs(b) {
    const step = String(b.step).trim(), neg = /^-/.test(step);
    const to = String(b.to).trim();
    const end = /^-?\d+$/.test(to) ? String(+to + (neg ? -1 : 1)) : to + (neg ? " - 1" : " + 1");
    return step === "1" ? `${b.from}, ${end}` : `${b.from}, ${end}, ${step}`;
  }
  /** instr = true: แทรก __s("id") สำหรับไฮไลต์ · map[บรรทัด] = id สัญลักษณ์ (จับคู่ error กับสัญลักษณ์) */
  function genPython(instr) {
    const lines = [], map = [], types = declaredTypes();
    const emit = (ind, text, id) => { lines.push("    ".repeat(ind) + text); map.push(id); };
    const S = (ind, id) => { if (instr) emit(ind, `__s("${id}")`, id); };
    const cond = (id, c) => (instr ? `__s("${id}") or (${c})` : c);
    function seq(list, ind) {
      if (!list.length) { emit(ind, "pass", null); return; }
      list.forEach(b => block(b, ind));
    }
    function block(b, ind) {
      switch (b.t) {
        case "declare": {
          const init = { int: "0", float: "0.0", str: '""', bool: "False" }[b.dtype];
          S(ind, b.id);
          b.names.split(",").map(s => s.trim()).filter(Boolean).forEach(n => emit(ind, b.array ? `${n} = [${init}] * (${b.size})` : `${n} = ${init}`, b.id));
          break;
        }
        case "assign": S(ind, b.id); emit(ind, `${b.v} = ${b.e}`, b.id); break;
        case "input": {
          S(ind, b.id);
          const base = b.v.replace(/\[.*$/, ""), t = types[base];
          const rhs = t === "int" ? "int(input())" : t === "float" ? "float(input())" : t === "bool" ? 'input().strip().lower() in ("true", "1", "จริง")' : "input()";
          emit(ind, `${b.v} = ${rhs}`, b.id);
          break;
        }
        case "output": S(ind, b.id); emit(ind, b.nl ? `print(${b.e})` : `print(${b.e}, end="")`, b.id); break;
        case "if": {
          // "เท็จ" ที่มีแค่ If อีกอันข้างใน → เขียนเป็น elif แบบที่คนเขียน Python ใช้จริง
          let cur = b, kw = "if";
          for (;;) {
            emit(ind, `${kw} ${cond(cur.id, cur.c)}:`, cur.id);
            seq(cur.yes, ind + 1);
            if (cur.no.length === 1 && cur.no[0].t === "if") { cur = cur.no[0]; kw = "elif"; continue; }
            if (cur.no.length) { emit(ind, "else:", cur.id); seq(cur.no, ind + 1); }
            break;
          }
          break;
        }
        case "while":
          emit(ind, `while ${cond(b.id, b.c)}:`, b.id);
          seq(b.body, ind + 1);
          break;
        case "for":
          S(ind, b.id);
          emit(ind, `for ${b.v} in range(${rangeArgs(b)}):`, b.id);
          seq(b.body, ind + 1);
          if (instr) emit(ind + 1, `__s("${b.id}")`, b.id);
          break;
        case "do":
          emit(ind, "while True:", b.id);
          seq(b.body, ind + 1);
          emit(ind + 1, `if not (${cond(b.id, b.c)}):`, b.id);
          emit(ind + 2, "break", b.id);
          break;
        case "comment": emit(ind, "# " + (b.text || ""), b.id); break;
      }
    }
    S(0, "start");
    seq(chart.body, 0);
    S(0, "end");
    if (!instr && lines.length === 1 && lines[0] === "pass") lines[0] = "# (ผังงานว่าง)";
    return { code: lines.join("\n") + "\n", map };
  }
  function updatePython() {
    const { code } = genPython(false);
    const ln = code.replace(/\n$/, "").split("\n");
    $("pyCode").innerHTML = '<span class="py-gutter">' + ln.map((_, i) => i + 1).join("\n") + '</span><code>' + window.cqHighlightPy(code) + "</code>";
  }
  $("copyPy").onclick = async () => {
    try { await navigator.clipboard.writeText(genPython(false).code); setStatus("คัดลอกโค้ด Python แล้ว", "ok"); }
    catch (e) { setStatus("คัดลอกไม่ได้ในเบราว์เซอร์นี้", "bad"); }
  };
  // เปิดต่อในห้องเขียนโค้ด: สร้างสมุดใหม่ (Markdown ชื่อผัง + เซลล์โค้ด) ในที่เก็บของ /code
  $("openPy").onclick = () => {
    try {
      const KEY = "cq-notebook-v1";
      const nb = JSON.parse(localStorage.getItem(KEY) || "null") || { books: [], current: null, font: 16 };
      const cell = (type, code) => ({ id: uid() + uid(), type, code, out: "", err: "", value: null, count: null });
      const book = { id: uid() + uid(), name: chart.name, updated: Date.now(),
        cells: [cell("markdown", "# " + chart.name + "\nแปลงจากโฟลว์ชาร์ต"), cell("code", genPython(false).code.replace(/\n$/, "")), cell("code", "")] };
      nb.books.push(book); nb.current = book.id;
      localStorage.setItem(KEY, JSON.stringify(nb));
      location.href = "/code";
    } catch (e) { setStatus("เปิดในห้องเขียนโค้ดไม่ได้ (บันทึกในเครื่องไม่ได้)", "bad"); }
  };

  /* ═══════════════ เคอร์เนล Python ═══════════════ */
  const K = { worker: null, ready: null, isolated: false, ctl: null, data: null, intr: null };
  function startKernel() {
    const w = new Worker("/py/nb-worker.js");
    K.worker = w;
    const iso = typeof SharedArrayBuffer !== "undefined" && self.crossOriginIsolated === true;
    const boot = { type: "boot" };
    if (iso) {
      K.ctl = new Int32Array(new SharedArrayBuffer(8));
      K.data = new Uint8Array(new SharedArrayBuffer(1 << 16));
      K.intr = new Uint8Array(new SharedArrayBuffer(1));
      Object.assign(boot, { ctl: K.ctl.buffer, data: K.data.buffer, intr: K.intr.buffer });
    } else { K.ctl = K.data = K.intr = null; }
    setStatus("กำลังเตรียม Python… (ครั้งแรกอาจใช้เวลาครู่หนึ่ง วาดผังรอได้เลย)", "wait");
    K.ready = fetch("/api/pyodide-version").then(r => r.json()).then(v => new Promise((resolve, reject) => {
      boot.ver = v.version;
      const onMsg = ({ data }) => {
        if (data.type === "ready") { w.removeEventListener("message", onMsg); K.isolated = data.isolated; if (!run.active) setStatus("พร้อมรัน — แตะลูกศรเพื่อเพิ่มสัญลักษณ์ แตะสัญลักษณ์เพื่อแก้ไข", "ok"); resolve(); }
        else if (data.type === "fatal") { w.removeEventListener("message", onMsg); reject(new Error(data.error)); }
      };
      w.addEventListener("message", onMsg);
      w.postMessage(boot);
    }));
    K.ready.catch(() => setStatus("โหลด Python ไม่สำเร็จ — ตรวจอินเทอร์เน็ตแล้วรีเฟรชหน้า", "bad"));
    w.addEventListener("message", e => onWorker(e.data));
  }

  /* ═══════════════ รันผังงาน ═══════════════ */
  const run = {
    active: false, paused: false, id: 0, events: [], busy: false, pendingAck: false, waitingInput: false,
    current: null, errorId: null, map: [], answers: [], seed: 0, skipSteps: 0, stepsShown: 0, textShown: 0, textSeen: 0, prevVars: {},
  };
  const consoleEl = $("console");
  const delay = () => +$("speed").value;

  function markShape(id, cls) {
    document.querySelectorAll(".shape.running,.shape.error").forEach(n => { if (!(cls === "running" && n.classList.contains("error"))) n.classList.remove("running"); });
    const el = svgBox.querySelector(`.shape[data-id="${id}"]`);
    if (el) {
      el.classList.add(cls);
      if (cls !== "error" || true) {
        const r = el.getBoundingClientRect(), c = canvas.getBoundingClientRect();
        if (r.top < c.top + 10 || r.bottom > c.bottom - 10 || r.left < c.left || r.right > c.right) el.scrollIntoView({ block: "center", inline: "center", behavior: delay() >= 300 ? "smooth" : "auto" });
      }
    }
  }
  function clearMarks() { svgBox.querySelectorAll(".shape.running,.shape.error").forEach(n => n.classList.remove("running", "error")); }
  function appendConsole(text, cls) {
    if (!text) return;
    if (cls) { const s = document.createElement("span"); s.className = cls; s.textContent = text; consoleEl.appendChild(s); }
    else { const last = consoleEl.lastChild; if (last && last.nodeType === 3) last.appendData(text); else consoleEl.appendChild(document.createTextNode(text)); }
    consoleEl.parentNode.scrollTop = consoleEl.parentNode.scrollHeight;
  }
  function showVars(json) {
    let rows = [];
    try { rows = JSON.parse(json); } catch (e) { rows = []; }
    const body = $("varsBody"), now = {};
    body.innerHTML = rows.map(([n, t, v]) => {
      now[n] = v;
      const ch = run.prevVars[n] !== undefined && run.prevVars[n] !== v ? " changed" : run.prevVars[n] === undefined ? " new" : "";
      return `<tr class="${ch}"><td class="mono">${esc(n)}</td><td>${esc(t)}</td><td class="mono">${esc(v)}</td></tr>`;
    }).join("");
    run.prevVars = now;
    $("varsEmpty").classList.toggle("hide", rows.length > 0);
  }
  function setButtons() {
    $("runBtn").disabled = run.active && !run.paused;
    $("runBtn").querySelector("span").textContent = run.active ? "ทำต่อ" : "รัน";
    $("stepBtn").disabled = run.active && !run.paused;
    $("pauseBtn").disabled = !run.active || run.paused;
    $("stopBtn").disabled = !run.active;
    document.body.classList.toggle("running", run.active);
  }

  async function startRun(paused) {
    if (run.active) { if (run.paused) { run.paused = !!paused; if (paused) advanceOnce(); else resume(); } return; }
    closeSheets();
    Object.assign(run, { active: true, paused: !!paused, events: [], busy: false, pendingAck: false, waitingInput: false, current: null, errorId: null,
      answers: [], seed: Math.floor(Math.random() * 1e9), skipSteps: 0, stepsShown: 0, textShown: 0, textSeen: 0, prevVars: {} });
    clearMarks(); consoleEl.textContent = ""; showVars("[]"); $("askForm").classList.add("hide");
    setButtons();
    try { await K.ready; } catch (e) { finish("โหลด Python ไม่สำเร็จ", "bad"); return; }
    setStatus(run.paused ? "ทีละขั้น — กด \"ทีละขั้น\" เพื่อไปต่อ" : "กำลังรัน…", "wait");
    send();
  }
  function send() {
    const { code, map } = genPython(true);
    run.map = map;
    run.id++;
    run.textSeen = 0;
    K.worker.postMessage({ type: "flow", id: run.id, code, seed: run.seed, replay: K.isolated ? null : run.answers });
  }
  function onWorker(m) {
    if (!run.active || m.id !== run.id) return;
    if (m.type === "stream" || m.type === "step" || m.type === "input" || m.type === "done") { run.events.push(m); pump(); }
  }
  function ack(state) { if (K.isolated) { Atomics.store(K.ctl, 0, state); Atomics.notify(K.ctl, 0); } }

  function pump() {
    while (!run.busy && run.events.length && run.active) {
      const ev = run.events.shift();
      if (ev.type === "stream") {
        // โหมดสำรอง (รันซ้ำเพื่อรับ input): แสดงเฉพาะส่วนที่ยังไม่เคยแสดง
        let fresh = ev.text;
        if (!K.isolated) {
          const start = run.textSeen; run.textSeen += ev.text.length;
          if (run.textShown > start) fresh = ev.text.slice(Math.min(ev.text.length, run.textShown - start));
        }
        if (fresh) { appendConsole(fresh, ev.name === "stderr" ? "err" : ""); run.textShown += fresh.length; }
      } else if (ev.type === "step") {
        if (run.skipSteps > 0) { run.skipSteps--; continue; }
        run.stepsShown++;
        run.current = ev.sid;
        if (run.paused || delay() > 0) { markShape(ev.sid, "running"); showVars(ev.vars); }
        else queueUi(ev);   // ความเร็ว "ทันที": อัปเดตหน้าจอเฟรมละครั้ง ไม่ให้หน้าเว็บค้าง (ปุ่มหยุดยังกดได้)
        if (run.paused) { run.busy = true; run.pendingAck = true; setStatus("ทีละขั้น — กด \"ทีละขั้น\" เพื่อไปต่อ", "wait"); setButtons(); return; }
        const d = delay();
        if (d > 0) { run.busy = true; run.timer = setTimeout(() => { run.busy = false; ack(3); pump(); }, d); return; }
        ack(3);
        if (!K.isolated && run.events.length > 200) { run.busy = true; setTimeout(() => { run.busy = false; pump(); }, 0); return; }   // โหมดสำรอง: แบ่งเล่นเป็นช่วง
      } else if (ev.type === "input") {
        askInput();
        return;
      } else if (ev.type === "done") {
        done(ev.result);
        return;
      }
    }
  }
  let uiEv = null, uiRaf = 0;
  function queueUi(ev) {
    uiEv = ev;
    if (!uiRaf) uiRaf = requestAnimationFrame(() => { uiRaf = 0; if (uiEv) { markShape(uiEv.sid, "running"); showVars(uiEv.vars); uiEv = null; } });
  }
  function advanceOnce() { if (run.pendingAck) { run.pendingAck = false; run.busy = false; ack(3); setStatus("ทีละขั้น", "wait"); pump(); } }
  function resume() { run.paused = false; setStatus("กำลังรัน…", "wait"); setButtons(); advanceOnce(); }
  function askInput() {
    run.busy = true; run.waitingInput = true;
    const sh = run.current && findBlock(run.current);
    $("askLabel").textContent = sh && sh.block.t === "input" ? sh.block.v + " =" : "รับค่า";
    $("askForm").classList.remove("hide");
    selectTab("out");
    setStatus("รอรับค่า — พิมพ์คำตอบแล้วกดส่ง", "wait");
    setTimeout(() => $("askInput").focus({ preventScroll: true }), 30);
  }
  $("askForm").addEventListener("submit", e => {
    e.preventDefault();
    if (!run.waitingInput) return;
    const text = straight($("askInput").value);
    $("askInput").value = ""; $("askForm").classList.add("hide");
    run.waitingInput = false;
    appendConsole(text + "\n", "in"); run.textShown += text.length + 1;
    setStatus(run.paused ? "ทีละขั้น" : "กำลังรัน…", "wait");
    if (K.isolated) {
      const bytes = new TextEncoder().encode(text).slice(0, K.data.length);
      K.data.set(bytes); Atomics.store(K.ctl, 1, bytes.length); ack(1);
      run.busy = false; pump();
    } else {
      // โหมดสำรอง: รันใหม่พร้อมคำตอบทั้งหมด ข้ามขั้นและข้อความที่แสดงไปแล้ว
      run.answers.push(text);
      run.skipSteps = run.stepsShown; run.stepsShown = 0;
      run.events = []; run.busy = false;
      send();
    }
  });
  function done(r) {
    if (r.status === "need_input") { askInput(); return; }
    if (r.status === "error") {
      if (r.error_type === "KeyboardInterrupt") { finish("หยุดแล้ว", "bad"); return; }
      const lastLine = String(r.error || "").trim().split("\n").pop();
      appendConsole((consoleEl.textContent && !consoleEl.textContent.endsWith("\n") ? "\n" : "") + lastLine + "\n", "err");
      const id = r.line ? run.map[r.line - 1] : run.current;
      if (id) { run.errorId = id; clearMarks(); markShape(id, "error"); }
      finish("มี error" + (id && id !== "start" && id !== "end" ? " ที่สัญลักษณ์สีแดง" : ""), "bad", true);
      return;
    }
    finish("รันจบแล้ว", "ok");
  }
  function finish(msg, kind, keepMarks) {
    clearTimeout(run.timer); clearTimeout(run.killTimer);
    run.active = false; run.paused = false; run.busy = false; run.pendingAck = false; run.waitingInput = false; run.events = [];
    if (!keepMarks) { run.current = null; }
    $("askForm").classList.add("hide");
    setStatus(msg, kind);
    setButtons();
  }
  function stop() {
    if (!run.active) return;
    clearTimeout(run.timer);
    if (K.isolated) {
      if (run.pendingAck || run.waitingInput || run.busy) { ack(2); }
      else K.intr[0] = 2;
      run.paused = false; run.pendingAck = false; run.waitingInput = false; run.busy = false;
      $("askForm").classList.add("hide");
      // ผลลัพธ์ KeyboardInterrupt จะตามมาจาก worker
      const myId = run.id;   // ถ้าเคอร์เนลไม่ตอบใน 1.5 วินาที (เช่นติดในโค้ดที่ไม่ได้เช็ก interrupt) ค่อยรีสตาร์ต — เฉพาะการรันรอบนี้
      run.killTimer = setTimeout(() => { if (run.active && run.id === myId) { K.worker.terminate(); startKernel(); finish("หยุดแล้ว", "bad"); } }, 1500);
    } else {
      K.worker.terminate(); startKernel(); finish("หยุดแล้ว", "bad");
    }
  }
  $("runBtn").onclick = () => startRun(false);
  $("stepBtn").onclick = () => startRun(true);
  $("pauseBtn").onclick = () => { if (run.active && !run.paused) { run.paused = true; setStatus("พักอยู่ — กด \"ทำต่อ\" หรือ \"ทีละขั้น\"", "wait"); setButtons(); } };
  $("stopBtn").onclick = stop;
  $("speed").onchange = () => { try { localStorage.setItem("cq-flow-speed", $("speed").value); } catch (e) { /* ไม่เป็นไร */ } };
  try { const sp = localStorage.getItem("cq-flow-speed"); if (sp) $("speed").value = sp; } catch (e) { /* ไม่เป็นไร */ }

  /* ───────── แผงผลลัพธ์ ───────── */
  function selectTab(t) {
    document.querySelectorAll(".fl-tab").forEach(b => { const on = b.dataset.tab === t; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); });
    document.querySelectorAll(".fl-pane").forEach(p => p.classList.toggle("hide", p.dataset.pane !== t));
  }
  document.querySelectorAll(".fl-tab").forEach(b => { b.onclick = () => selectTab(b.dataset.tab); });
  $("panelSize").onclick = () => {
    const on = $("fl").classList.toggle("panel-big");
    $("panelSize").setAttribute("aria-pressed", String(on));
  };

  /* ───────── เมนู ───────── */
  function renderCharts() {
    $("chartList").innerHTML = db.charts.slice().sort((a, b) => b.updated - a.updated).map(c =>
      `<li class="fl-item${c.id === chart.id ? " on" : ""}"><button class="fl-open" data-id="${c.id}"><b>${esc(c.name)}</b><small>${new Date(c.updated).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" })}</small></button>` +
      (db.charts.length > 1 ? `<button class="fl-del" data-del="${c.id}" aria-label="ลบ ${esc(c.name)}">ลบ</button>` : "") + "</li>").join("");
    $("exampleList").innerHTML = EXAMPLES.map((x, i) => `<button class="fl-btn small" data-ex="${i}">${esc(x.name)}</button>`).join("");
  }
  function openChart(c) {
    if (run.active) stop();
    chart = c; db.current = c.id; persist();
    run.errorId = null; run.current = null; consoleEl.textContent = ""; showVars("[]");
    render();
    setTimeout(() => $("zoomFit").click(), 0);
  }
  $("menuBtn").onclick = () => { renderCharts(); openSheet($("menuSheet")); };
  $("chartList").addEventListener("click", e => {
    const o = e.target.closest(".fl-open"), d = e.target.closest(".fl-del");
    if (o) { openChart(db.charts.find(c => c.id === o.dataset.id)); closeSheets(); }
    if (d) {
      const c = db.charts.find(x => x.id === d.dataset.del);
      if (!confirm('ลบผัง "' + c.name + '"? กู้คืนไม่ได้')) return;
      db.charts = db.charts.filter(x => x !== c);
      if (sync) sync.removed(c.id);
      if (c === chart) openChart(db.charts[0]);
      persist(); renderCharts();
    }
  });
  $("exampleList").addEventListener("click", e => {
    const b = e.target.closest("[data-ex]"); if (!b) return;
    const ex = EXAMPLES[+b.dataset.ex];
    const c = newChart(ex.name, ex.body());
    db.charts.push(c); openChart(c); closeSheets();
    if (sync) sync.touch(c.id);
  });
  $("newChart").onclick = () => {
    let n = db.charts.length + 1;
    while (db.charts.some(c => c.name === "ผังงานที่ " + n)) n++;
    const c = newChart("ผังงานที่ " + n, []);
    db.charts.push(c); openChart(c); closeSheets();
    if (sync) sync.touch(c.id);
  };
  $("renameChart").onclick = () => {
    const name = (prompt("ชื่อผังงาน", chart.name) || "").trim().slice(0, 40);
    if (!name) return;
    chart.name = name; chart.updated = Date.now(); delete chart.pristine; persist(); render(); renderCharts();
    if (sync) sync.touch(chart.id);
  };
  const fileSafe = () => chart.name.replace(/[\\/:*?"<>|]+/g, "_") || "flowchart";
  function download(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  $("pyChart").onclick = () => download(fileSafe() + ".py", genPython(false).code, "text/x-python");
  // รูปผังงาน: ฝังสไตล์ลงใน SVG เพื่อให้เปิดนอกเว็บได้หน้าตาเดิม
  $("pngChart").onclick = () => {
    const svg = $("chartSvg").cloneNode(true);
    svg.querySelectorAll(".ins").forEach(n => n.remove());
    svg.querySelectorAll(".running,.error").forEach(n => n.classList.remove("running", "error"));
    svg.setAttribute("width", svgBox.dataset.w); svg.setAttribute("height", svgBox.dataset.h);
    const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
    style.textContent = SVG_EXPORT_CSS;
    svg.insertBefore(style, svg.firstChild);
    svg.querySelectorAll(".shape").forEach(g => { const st = g.getAttribute("style"); g.querySelectorAll("rect,polygon").forEach(s => { s.setAttribute("fill", /--f:([^;]+)/.exec(st)[1]); s.setAttribute("stroke", /--s:([^;]+)/.exec(st)[1]); }); });
    download(fileSafe() + ".svg", new XMLSerializer().serializeToString(svg), "image/svg+xml");
  };
  const SVG_EXPORT_CSS = "text{font:14px 'JetBrains Mono','IBM Plex Sans Thai',monospace;dominant-baseline:central;text-anchor:middle;fill:#1f2937}" +
    ".lbl{font-size:12px;fill:#6b7280}.ln{fill:none;stroke:#4b5563;stroke-width:1.6}.dot{fill:#4b5563}rect,polygon{stroke-width:2}.inner{stroke:#d48806;fill:none}";

  /* ───────── ความสูงจอจริง (คีย์บอร์ดมือถือ) ───────── */
  function fitViewport() { const vv = window.visualViewport; document.documentElement.style.setProperty("--vvh", (vv ? vv.height : innerHeight) + "px"); }
  if (window.visualViewport) visualViewport.addEventListener("resize", fitViewport);
  window.addEventListener("resize", fitViewport);
  fitViewport();

  /* ───────── เริ่มต้น ───────── */
  render();
  setButtons();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => render());   // วัดความกว้างข้อความใหม่เมื่อฟอนต์มาครบ
  startKernel();
  // บันทึกขึ้นบัญชี (ถ้าล็อกอิน) — ผังจากเครื่องอื่นที่ใหม่กว่าจะถูกดึงมาแทน
  if (window.LabSync) sync = window.LabSync.create({
    kind: "flow", next: "/flow", badge: $("syncBadge"), note: $("syncNote"),
    docs: () => db.charts,
    setDocs: arr => { db.charts = arr; },
    ensureOne: () => { db.charts.push(Object.assign(newChart("ผังงานที่ 1", EXAMPLES[0].body()), { pristine: true })); },
    onBadge: () => { renderCharts(); openSheet($("menuSheet")); },
    onRemote: info => {
      const same = db.charts.find(c => c.id === chart.id);
      if (!same) openChart(db.charts.find(c => c.id === db.current) || db.charts[0]);
      else if (info.changed.includes(chart.id) && !run.active) { chart = same; render(); }
      persist();
      if (!$("menuSheet").classList.contains("hide")) renderCharts();
    },
  });
  window.__flow = { chart: () => chart, run, K, genPython, render, sync: () => sync };
})();
