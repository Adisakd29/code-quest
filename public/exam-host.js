/*
 * exam-host.js — ห้องสอบเขียนโค้ด ฝั่งครู (/exam/host)
 * สร้างห้อง (ชื่อ เวลา จำนวนข้อ) → แจกรหัสห้อง → เริ่มสอบ → ดูสถานะทุกคนสด ๆ (ทุก 3 วินาที)
 * ดูงาน · ให้คะแนน/หมายเหตุ · ปลดล็อกคนที่ "ตก" · ต่อเวลา · จบสอบ · ดาวน์โหลด CSV
 */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const main = $("main");
  let offset = 0, current = null, monitorTimer = 0, clockTimer = 0, openId = null, lastRows = "";
  const now = () => Date.now() + offset;

  const EXAM_ST = { waiting: "รอเริ่ม", running: "กำลังสอบ", ended: "จบแล้ว" };
  const ATT_ST = { joined: "รอเริ่ม", working: "กำลังทำ", submitted: "ส่งแล้ว", failed: "ตก (ออกจากหน้า)", timeout: "หมดเวลา" };
  const REASON = { hidden: "สลับแอป/แท็บ หรือปิดหน้าจอ", blur: "หน้าต่างเสียโฟกัส", pagehide: "ปิดหรือรีเฟรชหน้า", fullscreen: "ออกจากเต็มจอ", unlock: "ครูปลดล็อก" };
  const fmt = t => t ? new Date(t).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "–";
  const fmtDate = t => t ? new Date(t).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" }) : "";

  async function api(method, path, body) {
    const r = await fetch(path, { method, credentials: "same-origin", headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    let data = {}; try { data = await r.json(); } catch (e) { /* ว่าง */ }
    if (data && data.exam && data.exam.now) offset = data.exam.now - Date.now();
    return { status: r.status, data: data || {} };
  }
  function toast(msg, bad) {
    const t = document.createElement("div");
    t.className = "ex-fsbar"; t.style.background = bad ? "#b3192f" : "#1f1d2e"; t.textContent = msg; t.setAttribute("role", "status");
    document.body.appendChild(t); setTimeout(() => t.remove(), 2600);
  }

  /* ───────── หน้ารายการ ───────── */
  async function home() {
    stopMonitor();
    $("topTitle").textContent = "ห้องสอบเขียนโค้ด (ครู)";
    $("backBtn").href = "/code"; $("backBtn").onclick = null;
    const r = await api("GET", "/api/exams").catch(() => null);
    if (!r) { main.innerHTML = '<p class="ex-err">เชื่อมต่อไม่ได้</p>'; return; }
    if (r.status === 401 || r.status === 503) {
      main.innerHTML = '<section class="hx-panel"><h2>ต้องเข้าสู่ระบบก่อน</h2><p>ห้องสอบผูกกับบัญชีของครูผู้สร้าง</p>' +
        '<a class="ex-btn go" href="/?login=1&next=' + encodeURIComponent("/exam/host") + '">เข้าสู่ระบบ</a></section>';
      return;
    }
    const list = r.data.exams || [];
    main.innerHTML =
      '<section class="hx-panel"><h2>สร้างห้องสอบ</h2>' +
      '<form class="hx-form" id="createForm" autocomplete="off">' +
      '<label class="hx-field hx-f-title">ชื่อการสอบ<input id="fTitle" maxlength="80" placeholder="เช่น สอบย่อย ม.4/1 เรื่อง if-else"></label>' +
      '<label class="hx-field">เวลา (นาที)<input id="fMin" type="number" min="1" max="300" value="50" inputmode="numeric"></label>' +
      '<label class="hx-field">จำนวนข้อ<input id="fQ" type="number" min="0" max="30" value="3" inputmode="numeric"></label>' +
      '<button class="ex-btn go" type="submit">สร้างห้อง</button></form>' +
      '<p class="ex-muted small" style="margin-top:8px">โจทย์อยู่บนกระดาษ — ระบบจะเตรียมหัวข้อ "ข้อ 1, ข้อ 2, …" พร้อมเซลล์โค้ดให้นักเรียนตามจำนวนข้อ (ใส่ 0 = สมุดเปล่า)</p></section>' +
      '<section class="hx-panel"><h2>ห้องสอบของฉัน</h2><div class="hx-list" id="examList">' +
      (list.length ? list.map(ex =>
        '<button class="hx-item" data-code="' + esc(ex.code) + '"><span class="hx-code">' + esc(ex.code) + '</span><span class="grow"><b>' + esc(ex.title) +
        "</b><br><small>" + ex.durationMin + " นาที · " + (ex.questions || 0) + " ข้อ · ผู้สอบ " + ex.takers + " คน · " + fmtDate(ex.createdAt) + "</small></span>" +
        '<span class="hx-badge st-' + ex.status + '">' + EXAM_ST[ex.status] + "</span></button>").join("")
        : '<p class="hx-empty">ยังไม่มีห้องสอบ</p>') + "</div></section>";
    $("createForm").onsubmit = async e => {
      e.preventDefault();
      const btn = e.target.querySelector("button"); btn.disabled = true;
      const r2 = await api("POST", "/api/exams", { title: $("fTitle").value, durationMin: $("fMin").value, questions: $("fQ").value });
      btn.disabled = false;
      if (r2.status !== 200) return toast(r2.data.error || "สร้างห้องไม่สำเร็จ", true);
      open(r2.data.exam.code);
    };
    main.querySelectorAll(".hx-item").forEach(b => b.onclick = () => open(b.dataset.code));
  }

  /* ───────── หน้าควบคุมห้อง ───────── */
  function open(code) {
    history.pushState(null, "", "/exam/host?code=" + code);
    monitor(code);
  }
  function stopMonitor() { clearInterval(monitorTimer); clearInterval(clockTimer); current = null; lastRows = ""; }
  async function monitor(code) {
    stopMonitor();
    $("backBtn").href = "/exam/host";
    $("backBtn").onclick = e => { e.preventDefault(); history.pushState(null, "", "/exam/host"); home(); };
    main.innerHTML = '<p class="hx-empty">กำลังโหลด…</p>';
    const ok = await refresh(code, true);
    if (!ok) return;
    monitorTimer = setInterval(() => { if (document.visibilityState === "visible") refresh(code); }, 3000);
    clockTimer = setInterval(clock, 500);
  }
  function left(ex) {
    if (ex.status === "waiting") return ex.durationMin + ":00";
    if (ex.status === "ended" || !ex.endsAt) return "0:00";
    const s = Math.max(0, Math.ceil((new Date(ex.endsAt).getTime() - now()) / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s % 60).padStart(2, "0");
  }
  function clock() {
    if (!current || !$("hxClock")) return;
    $("hxClock").textContent = left(current);
    $("hxClock").classList.toggle("low", current.status === "running" && new Date(current.endsAt).getTime() - now() < 5 * 60 * 1000);
  }
  async function refresh(code, first) {
    let r;
    try { r = await api("GET", "/api/exams/" + code + "/monitor"); } catch (e) { return false; }
    if (r.status === 401) { home(); return false; }
    if (r.status !== 200) { main.innerHTML = '<section class="hx-panel"><p class="ex-err">' + esc(r.data.error || "โหลดไม่สำเร็จ") + '</p><a class="ex-btn" href="/exam/host">กลับ</a></section>'; return false; }
    const ex = r.data.exam, rows = r.data.attempts || [];
    const statusChanged = !current || current.status !== ex.status;
    current = ex;
    if (first || statusChanged || !$("hxTable")) renderShell(ex);
    renderControls(ex);
    const key = JSON.stringify(rows) + ex.status + Math.floor(now() / 15000);   // อัปเดตไฟออนไลน์ทุก 15 วินาที
    if (key !== lastRows) { lastRows = key; renderTable(ex, rows); }
    clock();
    return true;
  }
  function renderShell(ex) {
    $("topTitle").textContent = ex.title;
    const link = location.origin + "/exam?code=" + ex.code;
    main.innerHTML =
      '<section class="hx-panel"><div class="hx-head">' +
      '<div><div class="ex-muted small">รหัสห้อง</div><div class="hx-bigcode" id="hxCode">' + esc(ex.code) + "</div></div>" +
      '<div style="flex:1;min-width:200px"><div class="ex-muted small">ให้นักเรียนเปิด</div><div class="hx-link"><b>' + esc(location.host) + "/exam</b> แล้วใส่รหัส<br>หรือลิงก์ตรง: " + esc(link) + "</div>" +
      '<button class="ex-btn" id="copyLink" style="min-height:34px;font-size:13px;margin:6px 0 0">คัดลอกลิงก์</button></div>' +
      '<div style="text-align:right"><div class="ex-muted small">เวลาเหลือ</div><div class="hx-clock" id="hxClock">–</div><span class="hx-badge" id="hxStatus"></span></div>' +
      '</div><div class="hx-actions" id="hxActions"></div></section>' +
      '<section class="hx-panel"><h2>ผู้สอบ</h2><div class="hx-counts" id="hxCounts"></div><div class="hx-wrap"><table class="hx-table" id="hxTable"></table></div>' +
      '<p class="ex-muted small" style="margin-top:8px">● เขียว = หน้าสอบยังเปิดอยู่ (ติดต่อเซิร์ฟเวอร์ใน 40 วินาทีล่าสุด) · "ตก" = ออกจากหน้าสอบ (สลับแอป/แท็บ ปิดจอ รีเฟรช หรือคลิกไปโปรแกรมอื่น) — ถ้าเป็นเหตุสุดวิสัยกด "ปลดล็อก" ให้ทำต่อได้</p></section>';
    $("copyLink").onclick = () => {
      (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject()).then(() => toast("คัดลอกลิงก์แล้ว"), () => toast(link));
    };
  }
  function renderControls(ex) {
    const st = $("hxStatus"); st.className = "hx-badge st-" + ex.status; st.textContent = EXAM_ST[ex.status];
    const box = $("hxActions");
    const sig = ex.status;
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    let h = "";
    if (ex.status === "waiting") h += '<button class="ex-btn go" data-act="start">▶ เริ่มสอบ (' + ex.durationMin + " นาที)</button>";
    if (ex.status === "running") h += '<button class="ex-btn" data-act="extend">+5 นาที</button><button class="ex-btn danger" data-act="end">จบการสอบ</button>';
    h += '<a class="ex-btn" href="/api/exams/' + encodeURIComponent(ex.code) + '/export.csv">ดาวน์โหลดคะแนน (CSV)</a>';
    box.innerHTML = h;
    box.querySelectorAll("[data-act]").forEach(b => b.onclick = () => act(b.dataset.act, b));
  }
  function confirmBox(title, msg, yes) {
    return new Promise(resolve => {
      const box = document.createElement("div");
      box.className = "ex-overlay"; box.style.background = "rgba(20,14,50,.45)";
      box.innerHTML = '<div class="ex-card"><h1>' + esc(title) + "</h1><p>" + esc(msg) + '</p><div class="ex-row"><button class="ex-btn" data-v="0">ยกเลิก</button><button class="ex-btn go" data-v="1">' + esc(yes) + "</button></div></div>";
      document.body.appendChild(box);
      box.querySelectorAll("button").forEach(b => b.onclick = () => { box.remove(); resolve(b.dataset.v === "1"); });
    });
  }
  async function act(kind, btn) {
    const code = current.code;
    if (kind === "end" && !(await confirmBox("จบการสอบเลยไหม?", "คนที่ยังทำอยู่จะถูกเก็บงานล่าสุดเป็น \"หมดเวลา\"", "จบการสอบ"))) return;
    if (kind === "start" && !(await confirmBox("เริ่มสอบ?", "นาฬิกาเริ่มเดินทันที " + current.durationMin + " นาที · นักเรียนที่ยังไม่เข้าห้องก็ยังเข้าได้ระหว่างสอบ", "เริ่มสอบ"))) return;
    btn.disabled = true;
    const r = await api("POST", "/api/exams/" + code + "/" + kind, kind === "extend" ? { minutes: 5 } : undefined);
    btn.disabled = false;
    if (r.status !== 200) toast(r.data.error || "ทำรายการไม่สำเร็จ", true);
    else if (kind === "extend") toast("ต่อเวลา 5 นาทีแล้ว");
    refresh(code);
  }
  function renderTable(ex, rows) {
    const counts = {};
    rows.forEach(a => { counts[a.status] = (counts[a.status] || 0) + 1; });
    $("hxCounts").innerHTML = '<span class="hx-badge" style="background:#f0eef5">ทั้งหมด ' + rows.length + "</span>" +
      ["joined", "working", "submitted", "failed", "timeout"].filter(s => counts[s]).map(s => '<span class="hx-badge st-' + s + '">' + ATT_ST[s] + " " + counts[s] + "</span>").join("");
    if (!rows.length) { $("hxTable").innerHTML = '<tbody><tr><td class="hx-empty">ยังไม่มีนักเรียนเข้าห้อง — ให้นักเรียนล็อกอินแล้วใส่รหัส ' + esc(ex.code) + "</td></tr></tbody>"; return; }
    $("hxTable").innerHTML = "<thead><tr><th>#</th><th>ชื่อ</th><th>สถานะ</th><th class=\"hide-sm\">บันทึกล่าสุด</th><th>คะแนน</th><th></th></tr></thead><tbody>" +
      rows.map((a, i) => {
        const v = (a.violations || []).filter(x => x.reason !== "unlock");
        const online = a.lastSeen && now() - new Date(a.lastSeen).getTime() < 40000 && (a.status === "working" || a.status === "joined");
        const why = v.length ? '<span class="why">ออก ' + v.length + " ครั้ง · ล่าสุด " + fmt(v[v.length - 1].at) + " " + esc(REASON[v[v.length - 1].reason] || "") + "</span>" : "";
        return "<tr><td>" + (i + 1) + '</td><td><span class="hx-online' + (online ? " on" : "") + '" title="' + (online ? "ออนไลน์" : "ไม่ได้เปิดหน้าสอบ") + '"></span><b>' + esc(a.name) +
          '</b><br><small class="ex-muted">' + esc(a.email) + "</small></td>" +
          '<td><span class="hx-badge st-' + a.status + '">' + ATT_ST[a.status] + "</span>" + why + "</td>" +
          '<td class="hide-sm">' + fmt(a.submittedAt || a.savedAt) + "</td>" +
          "<td>" + (a.score == null ? '<span class="ex-muted">–</span>' : "<b>" + a.score + "</b>") + "</td>" +
          '<td style="white-space:nowrap"><button class="ex-btn" data-view="' + a.id + '">ดูงาน</button>' +
          (a.status === "failed" && ex.status === "running" ? '<button class="ex-btn go" data-unlock="' + a.id + '">ปลดล็อก</button>' : "") + "</td></tr>";
      }).join("") + "</tbody>";
    $("hxTable").querySelectorAll("[data-view]").forEach(b => b.onclick = () => view(+b.dataset.view));
    $("hxTable").querySelectorAll("[data-unlock]").forEach(b => b.onclick = () => unlock(+b.dataset.unlock, b));
  }
  async function unlock(id, btn) {
    if (!(await confirmBox("ปลดล็อกให้ทำต่อ?", "นักเรียนจะกลับมาทำข้อสอบต่อได้ (ประวัติการออกจากหน้ายังอยู่)", "ปลดล็อก"))) return;
    if (btn) btn.disabled = true;
    const r = await api("POST", "/api/exams/" + current.code + "/attempts/" + id + "/unlock");
    if (r.status !== 200) toast(r.data.error || "ปลดล็อกไม่สำเร็จ", true); else toast("ปลดล็อกแล้ว");
    refresh(current.code);
    if (openId === id) view(id);
  }

  /* ───────── ดูงาน + ให้คะแนน ───────── */
  const hl = s => (window.cqHighlightPy ? window.cqHighlightPy(s) : esc(s));
  const md = s => {
    if (!window.marked) return "<p>" + esc(s) + "</p>";
    const html = window.marked.parse(String(s || ""), { gfm: true, breaks: true });
    const d = document.createElement("div"); d.innerHTML = html;   // ตัดสคริปต์/อีเวนต์ทิ้ง (งานของนักเรียน)
    d.querySelectorAll("script,style,iframe,object,embed,form,link,meta").forEach(n => n.remove());
    d.querySelectorAll("*").forEach(n => [...n.attributes].forEach(at => { if (/^on/i.test(at.name) || /^\s*javascript:/i.test(at.value)) n.removeAttribute(at.name); }));
    return d.innerHTML;
  };
  async function view(id) {
    openId = id;
    const r = await api("GET", "/api/exams/" + current.code + "/attempts/" + id);
    if (r.status !== 200) return toast(r.data.error || "โหลดงานไม่สำเร็จ", true);
    const a = r.data.attempt, cells = (a.data && Array.isArray(a.data.cells)) ? a.data.cells : [];
    $("sheetTitle").textContent = a.name + " — " + ATT_ST[a.status];
    const v = a.violations || [];
    let h = '<p class="ex-muted small">' + esc(a.email) + " · บันทึกล่าสุด " + fmt(a.savedAt) + (a.submittedAt ? " · ส่ง " + fmt(a.submittedAt) : "") + "</p>";
    if (v.length) h += v.map(x => '<div class="hx-viol"' + (x.reason === "unlock" ? ' style="background:#e3f6ee;color:#0b7a55"' : "") + ">" + fmt(x.at) + " — " + esc(REASON[x.reason] || x.reason) + "</div>").join("");
    if (a.status === "failed" && current.status === "running") h += '<button class="ex-btn go" id="sheetUnlock">ปลดล็อกให้ทำต่อ</button>';
    if (!cells.length) h += '<p class="hx-empty">ยังไม่มีงานที่บันทึก</p>';
    let n = 0;
    cells.forEach(c => {
      if (c.type === "markdown") { h += '<div class="hx-cell"><div class="hx-cell-label"></div><div class="hx-cell-main hx-md">' + md(c.code) + "</div></div>"; return; }
      n++;
      h += '<div class="hx-cell"><div class="hx-cell-label">[' + (c.count == null ? " " : esc(c.count)) + "]:</div><div class=\"hx-cell-main\"><div class=\"hx-code-box\">" + (hl(c.code || "") || "&nbsp;") + "</div>" +
        ((c.out || c.err || c.value != null) ? '<div class="hx-out">' + esc(c.out || "") + (c.err ? '<span class="err">' + esc(c.err) + "</span>" : "") + (c.value != null ? '<span style="color:#d84315">Out: </span>' + esc(c.value) : "") + "</div>" : "") +
        "</div></div>";
    });
    h += '<div class="hx-grade"><label class="hx-field">คะแนน<input class="hx-score" id="gScore" type="number" step="0.5" min="0" max="1000" value="' + (a.score == null ? "" : a.score) + '"></label>' +
      '<textarea id="gNote" maxlength="500" placeholder="หมายเหตุ (ไม่บังคับ)">' + esc(a.note || "") + '</textarea><button class="ex-btn go" id="gSave">บันทึกคะแนน</button></div>';
    $("sheetBody").innerHTML = h;
    $("sheet").classList.remove("hide");
    if ($("sheetUnlock")) $("sheetUnlock").onclick = () => unlock(id);
    $("gSave").onclick = async () => {
      const raw = $("gScore").value.trim();
      const r2 = await api("POST", "/api/exams/" + current.code + "/attempts/" + id + "/score", { score: raw === "" ? null : Number(raw), note: $("gNote").value });
      if (r2.status !== 200) return toast(r2.data.error || "บันทึกไม่สำเร็จ", true);
      toast("บันทึกคะแนนแล้ว"); closeSheet(); refresh(current.code);
    };
  }
  function closeSheet() { $("sheet").classList.add("hide"); openId = null; }
  $("sheetClose").onclick = closeSheet;
  $("sheet").addEventListener("click", e => { if (e.target === $("sheet")) closeSheet(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeSheet(); });

  function route() {
    const code = (new URLSearchParams(location.search).get("code") || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code) monitor(code); else home();
  }
  window.addEventListener("popstate", route);
  route();
})();
