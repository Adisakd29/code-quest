/*
 * exam.js — ห้องสอบเขียนโค้ด ฝั่งนักเรียน (/exam?code=XXXXXX)
 *
 * ลำดับ: ใส่รหัสห้อง (ต้องล็อกอิน) → รอครูเริ่ม → อ่านกติกา → กด "เริ่มทำข้อสอบ" (เต็มจอ) → เขียนโค้ดในสมุดแบบ Jupyter
 *        → ส่งงาน หรือหมดเวลา (ส่งอัตโนมัติ)
 * ระหว่างทำ: ถ้าหน้าสอบถูกซ่อน (สลับแอป/แท็บ, ปิดจอ, ปิดหรือรีเฟรชหน้า) หรือหน้าต่างเสียโฟกัส → แจ้งเซิร์ฟเวอร์ (sendBeacon พร้อมงานล่าสุด)
 *        → "ตก" ล็อกทันที · ครูปลดล็อกได้จากหน้าครู แล้วหน้านี้ให้ทำต่อ
 * สมุดใช้ code-lab.js ตัวเดียวกับห้องเขียนโค้ด (window.CQ_EXAM) — ห้ามวาง/คัดลอกเหมือนกัน · งานเก็บที่เซิร์ฟเวอร์ ไม่ปนกับสมุดในเครื่อง
 */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const params = new URLSearchParams(location.search);
  let code = (params.get("code") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  let exam = null, attempt = null, offset = 0, monitoring = false, loaded = false, book = null, dirty = false;
  let shown = "", saveTimer = 0, pollTimer = 0, tickTimer = 0, submitting = false;
  const now = () => Date.now() + offset;

  /* ───────── หน้าจอซ้อน (overlay) ───────── */
  const ov = document.createElement("div");
  ov.id = "examOverlay"; ov.className = "ex-overlay";
  ov.innerHTML = '<div class="ex-card" role="dialog" aria-modal="true" aria-live="polite"><div id="exBody"></div></div>';
  document.body.appendChild(ov);
  const show = html => { $("exBody").innerHTML = html; ov.classList.remove("hide"); };
  const hideOverlay = () => ov.classList.add("hide");
  const logo = '<div class="ex-logo"><span class="ex-dot"></span>ห้องสอบเขียนโค้ด</div>';

  async function api(method, path, body) {
    const r = await fetch(path, { method, credentials: "same-origin", headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    let data = null; try { data = await r.json(); } catch (e) { data = null; }
    if (data && data.exam && data.exam.now) offset = data.exam.now - Date.now();
    else if (data && data.now) offset = data.now - Date.now();
    return { status: r.status, data: data || {} };
  }
  const fmtTime = t => new Date(t).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const REASON = { hidden: "สลับแอป/แท็บ หรือปิดหน้าจอ", blur: "ออกไปใช้หน้าต่างหรือโปรแกรมอื่น", pagehide: "ปิดหรือรีเฟรชหน้าสอบ", fullscreen: "ออกจากโหมดเต็มจอ" };

  /* ───────── 1) ใส่รหัสห้อง ───────── */
  function askCode(err) {
    show(logo + '<h1>เข้าห้องสอบ</h1><p class="ex-muted">ใส่รหัสห้องที่ครูให้</p>' +
      '<form id="codeForm" class="ex-code-form" autocomplete="off"><input id="codeInput" maxlength="8" inputmode="text" autocapitalize="characters" spellcheck="false" placeholder="เช่น ABCDE1" value="' + esc(code) + '" aria-label="รหัสห้องสอบ">' +
      '<button class="ex-btn go" type="submit">เข้าห้อง</button></form>' + (err ? '<p class="ex-err">' + esc(err) + "</p>" : "") +
      '<p class="ex-muted small"><a href="/">กลับหน้าหลัก</a> · ครูสร้างห้องสอบได้ที่ <a href="/exam/host">หน้าครู</a></p>');
    $("codeForm").onsubmit = e => {
      e.preventDefault();
      code = $("codeInput").value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
      if (code.length < 4) return askCode("รหัสห้องไม่ถูกต้อง");
      history.replaceState(null, "", "/exam?code=" + code);
      join();
    };
    setTimeout(() => $("codeInput").focus(), 30);
  }

  /* ───────── 2) เข้าห้อง ───────── */
  async function join() {
    show(logo + '<p class="ex-muted">กำลังเข้าห้องสอบ…</p>');
    let r;
    try { r = await api("POST", "/api/exams/" + code + "/join"); } catch (e) { return show(logo + '<p class="ex-err">เชื่อมต่อไม่ได้ — ตรวจอินเทอร์เน็ตแล้ว <a href="">ลองใหม่</a></p>'); }
    if (r.status === 401 || r.status === 503) {
      const next = encodeURIComponent("/exam?code=" + code);
      return show(logo + "<h1>ต้องเข้าสู่ระบบก่อน</h1><p>ห้องสอบใช้บัญชีของนักเรียนยืนยันตัวตน</p>" +
        '<a class="ex-btn go" href="/?login=1&next=' + next + '">เข้าสู่ระบบ / สมัครสมาชิก</a>');
    }
    if (r.status !== 200) return askCode(r.data.error || "เข้าห้องสอบไม่สำเร็จ");
    exam = r.data.exam; attempt = r.data.attempt;
    shown = attempt.status + "/" + exam.status;
    route();
    poll();
  }

  /* ───────── สถานะ → หน้าจอ ───────── */
  const rules = () => '<ul class="ex-rules">' +
    "<li><b>ห้ามออกจากหน้านี้</b> — สลับแอป สลับแท็บ ปิดหน้าจอ รีเฟรช หรือคลิกไปโปรแกรมอื่น <b>ถือว่าสอบตกทันที</b></li>" +
    "<li>มือถือ: เปิด <b>โหมดห้ามรบกวน / โหมดเครื่องบิน+Wi-Fi</b> ก่อนเริ่ม (สายเรียกเข้าหรือการแจ้งเตือนที่กดเข้าไปจะทำให้หลุด)</li>" +
    "<li>คัดลอกและวางโค้ดไม่ได้ — พิมพ์เองทั้งหมด</li>" +
    "<li>งานบันทึกอัตโนมัติ · หมดเวลาแล้วระบบส่งงานให้เอง</li></ul>";
  const head = () => "<h1>" + esc(exam.title) + '</h1><p class="ex-muted">รหัสห้อง <b>' + esc(exam.code) + "</b> · เวลาสอบ " + exam.durationMin + " นาที" + (exam.questions ? " · " + exam.questions + " ข้อ (โจทย์บนกระดาษ)" : "") + "</p>";

  function route() {
    const st = attempt ? attempt.status : "joined";
    if (st === "failed") return showFailed();
    if (st === "submitted") return showDone("ส่งงานแล้ว", "ครูจะตรวจงานของคุณ · ปิดหน้านี้ได้");
    if (st === "timeout" || exam.status === "ended") return showDone("หมดเวลาสอบ", st === "working" || st === "timeout" ? "ระบบเก็บงานล่าสุดของคุณให้ครูแล้ว" : "การสอบนี้จบแล้ว");
    if (exam.status === "waiting") {
      return show(logo + head() + '<div class="ex-wait"><span class="ex-spin"></span>รอครูเริ่มการสอบ…</div>' + rules() + '<p class="ex-muted small">หน้านี้จะเปลี่ยนเองเมื่อครูกดเริ่ม · ระหว่างรอยังไม่นับการออกจากหน้า</p>');
    }
    // ครูเริ่มแล้ว
    if (monitoring) return;
    const resume = attempt && attempt.status === "working" && (attempt.savedAt || (attempt.violations || []).length);
    show(logo + head() + rules() + '<p class="ex-time">เหลือเวลา <b id="preLeft">' + left() + "</b></p>" +
      '<button class="ex-btn go big" id="beginBtn">' + (resume ? "ทำข้อสอบต่อ" : "เริ่มทำข้อสอบ") + "</button>" +
      '<p class="ex-muted small">กดแล้วหน้าจอจะเป็นแบบเต็มจอ (ถ้าเครื่องรองรับ) และเริ่มตรวจการออกจากหน้าสอบ</p>');
    $("beginBtn").onclick = begin;
  }
  function showFailed() {
    stopMonitor();
    const v = (attempt.violations || []).filter(x => x.reason !== "unlock");
    const last = v[v.length - 1];
    show(logo + '<div class="ex-fail-ic" aria-hidden="true">✕</div><h1 class="ex-fail">สอบตก — ออกจากหน้าสอบ</h1>' +
      (last ? '<p>' + esc(REASON[last.reason] || "ออกจากหน้าสอบ") + " เมื่อ " + fmtTime(last.at) + "</p>" : "") +
      '<p class="ex-muted">งานที่ทำไว้ถูกส่งให้ครูแล้ว · ถ้าเป็นเหตุสุดวิสัย ให้แจ้งครู — ครูปลดล็อกให้ทำต่อได้ (หน้านี้จะเปลี่ยนเอง)</p>');
    exitFullscreen();
  }
  function showDone(title, msg) {
    stopMonitor();
    show(logo + '<div class="ex-ok-ic" aria-hidden="true">✓</div><h1>' + esc(title) + "</h1><p>" + esc(msg) + "</p>");
    exitFullscreen();
  }

  /* ───────── เวลา ───────── */
  function left() {
    if (!exam || !exam.endsAt) return "–";
    const ms = Math.max(0, new Date(exam.endsAt).getTime() - now());
    const s = Math.ceil(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0");
  }
  function tick() {
    const t = left();
    if ($("preLeft")) $("preLeft").textContent = t;
    if ($("exTimer")) {
      $("exTimer").textContent = t;
      const ms = new Date(exam.endsAt).getTime() - now();
      $("exTimer").parentNode.classList.toggle("low", ms < 5 * 60 * 1000);
      if (monitoring && ms <= 0) submit(true);
    }
  }

  /* ───────── 3) เริ่มทำ ───────── */
  async function begin() {
    $("beginBtn").disabled = true;
    enterFullscreen();
    const r = await api("POST", "/api/exams/" + code + "/begin");
    if (r.status !== 200) { $("beginBtn").disabled = false; return refresh(); }
    exam = r.data.exam; attempt = r.data.attempt;
    hideOverlay();
    shown = "";
    if (!loaded) loadNotebook();
    setTimeout(() => { if (attempt.status === "working" && !submitting) monitoring = true; }, 600);   // ให้การสลับเข้าเต็มจอเสร็จก่อนเริ่มตรวจ
  }
  function loadNotebook() {
    loaded = true;
    const saved = attempt && attempt.data && Array.isArray(attempt.data.cells) ? attempt.data : null;
    const cells = [];
    if (!saved) {
      if (exam.questions) for (let i = 1; i <= exam.questions; i++) { cells.push({ type: "markdown", code: "## ข้อ " + i }); cells.push({ type: "code", code: "" }); }
      else cells.push({ type: "code", code: "" });
    }
    window.CQ_EXAM = { title: exam.title, book: saved, cells, onSave: b => { book = b; dirty = true; clearTimeout(saveTimer); saveTimer = setTimeout(save, 1500); } };
    // แถบบน: ซ่อนปุ่มกลับ ใส่นาฬิกาและปุ่มส่งงาน
    const top = document.querySelector(".nb-top");
    const back = top.querySelector('a[href="/"]'); if (back) back.remove();
    const timer = document.createElement("div");
    timer.className = "ex-timer"; timer.setAttribute("role", "timer"); timer.setAttribute("aria-label", "เวลาที่เหลือ");
    timer.innerHTML = '<span class="ex-timer-ic" aria-hidden="true">⏱</span><b id="exTimer">' + left() + "</b>";
    top.insertBefore(timer, top.firstChild);
    const sendBtn = document.createElement("button");
    sendBtn.className = "ex-send"; sendBtn.id = "exSend"; sendBtn.textContent = "ส่งงาน";
    sendBtn.onclick = askSubmit;
    top.appendChild(sendBtn);
    const s = document.createElement("script");
    s.src = "code-lab.js";
    s.onload = () => { book = window.__notebook.book(); };
    document.body.appendChild(s);
  }

  /* ───────── บันทึก / ส่ง ───────── */
  const current = () => (window.__notebook ? window.__notebook.book() : book);
  async function save() {
    if (!dirty || !current() || submitting) return;
    dirty = false;
    try {
      const r = await api("PUT", "/api/exams/" + code + "/save", { data: current() });
      if (r.status === 409) refresh();
      else if (r.status !== 200) dirty = true;
      else if (r.data.endsAt) exam.endsAt = r.data.endsAt;
      setSaved(r.status === 200);
    } catch (e) { dirty = true; setSaved(false); }
  }
  function setSaved(ok) {
    const el = $("exTimer"); if (!el) return;
    el.parentNode.title = ok ? "บันทึกล่าสุด " + new Date().toLocaleTimeString("th-TH") : "บันทึกไม่สำเร็จ — จะลองใหม่";
    el.parentNode.classList.toggle("offline", !ok);
  }
  function askSubmit() {
    const box = document.createElement("div");
    box.className = "ex-overlay";
    box.innerHTML = '<div class="ex-card"><h1>ส่งงานตอนนี้?</h1><p>ส่งแล้วจะแก้ไขต่อไม่ได้</p>' +
      '<div class="ex-row"><button class="ex-btn" id="exNo">ทำต่อ</button><button class="ex-btn go" id="exYes">ส่งงาน</button></div></div>';
    document.body.appendChild(box);
    box.querySelector("#exNo").onclick = () => box.remove();
    box.querySelector("#exYes").onclick = () => { box.remove(); submit(false); };
  }
  async function submit(auto) {
    if (submitting) return;
    submitting = true; monitoring = false;
    show(logo + '<p class="ex-muted">' + (auto ? "หมดเวลา — กำลังส่งงานให้อัตโนมัติ…" : "กำลังส่งงาน…") + "</p>");
    let r = null;
    try { r = await api("POST", "/api/exams/" + code + "/submit", { data: current() || { cells: [] } }); } catch (e) { r = null; }
    if (r && r.status === 200) { attempt.status = "submitted"; return showDone(auto ? "หมดเวลา — ส่งงานแล้ว" : "ส่งงานแล้ว", "ครูจะตรวจงานของคุณ · ปิดหน้านี้ได้"); }
    if (r && r.status === 409) { submitting = false; return refresh(); }
    submitting = false; monitoring = !auto;
    show(logo + '<p class="ex-err">ส่งงานไม่สำเร็จ — ตรวจอินเทอร์เน็ต</p><button class="ex-btn go" id="exRetry">ลองส่งอีกครั้ง</button>');
    $("exRetry").onclick = () => submit(auto);
  }

  /* ───────── ตรวจการออกจากหน้าสอบ ───────── */
  function violation(reason) {
    if (!monitoring || submitting) return;
    monitoring = false;
    const body = JSON.stringify({ reason, data: current() || null });
    let sent = false;
    try { sent = navigator.sendBeacon("/api/exams/" + code + "/violation", new Blob([body], { type: "application/json" })); } catch (e) { sent = false; }
    if (!sent) fetch("/api/exams/" + code + "/violation", { method: "POST", credentials: "same-origin", keepalive: true, headers: { "Content-Type": "application/json" }, body }).catch(() => {});
    attempt.status = "failed";
    attempt.violations = (attempt.violations || []).concat([{ at: new Date(now()).toISOString(), reason }]);
    try { if (window.__notebook) window.__notebook.stop(); } catch (e) { /* ไม่เป็นไร */ }
    showFailed();
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") violation("hidden"); });
  window.addEventListener("pagehide", () => violation("pagehide"));
  window.addEventListener("blur", () => {
    // เช็กซ้ำหลังจากนั้นเล็กน้อย: โฟกัสที่ย้ายไปมาภายในหน้าเว็บเองไม่นับ
    setTimeout(() => { if (monitoring && !document.hasFocus() && document.visibilityState === "visible") violation("blur"); }, 250);
  });

  /* ───────── เต็มจอ ───────── */
  function enterFullscreen() {
    const el = document.documentElement;
    const fn = el.requestFullscreen || el.webkitRequestFullscreen;
    if (fn) { try { const p = fn.call(el, { navigationUI: "hide" }); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ไม่รองรับ */ } }
  }
  function exitFullscreen() {
    const fs = document.fullscreenElement || document.webkitFullscreenElement;
    if (fs) { try { (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch (e) { /* ไม่เป็นไร */ } }
  }
  // ออกจากเต็มจอ (เช่น กด Esc) ไม่นับเป็นตก แต่ให้ปุ่มกลับเข้าเต็มจอ
  const fsBar = document.createElement("button");
  fsBar.className = "ex-fsbar hide"; fsBar.textContent = "แตะเพื่อกลับเข้าโหมดเต็มจอ";
  fsBar.onclick = () => { enterFullscreen(); fsBar.classList.add("hide"); };
  document.body.appendChild(fsBar);
  document.addEventListener("fullscreenchange", () => {
    const supported = !!(document.documentElement.requestFullscreen);
    fsBar.classList.toggle("hide", !(monitoring && supported && !document.fullscreenElement));
  });

  /* ───────── ติดตามสถานะจากเซิร์ฟเวอร์ ───────── */
  function stopMonitor() { monitoring = false; fsBar.classList.add("hide"); }
  async function refresh() {
    let r;
    try { r = await api("GET", "/api/exams/" + code + "/me"); } catch (e) { return; }
    if (r.status !== 200) return;
    const prev = attempt ? attempt.status : null, prevExam = exam ? exam.status : null;
    exam = r.data.exam;
    attempt = Object.assign(attempt || {}, r.data.attempt);
    if (monitoring) {
      if (attempt.status !== "working" || exam.status !== "running") route();
      return;
    }
    const sig = attempt.status + "/" + exam.status;
    if (submitting || sig === shown) return;          // ไม่วาดหน้าซ้ำ (ปุ่มที่กำลังจะแตะจะได้ไม่ถูกแทนที่)
    shown = sig;
    if (attempt.status === "working" && prev === "failed") return loadedResume();
    route();
  }
  function loadedResume() {   // ครูปลดล็อก → กดทำต่อ (ต้องมีการแตะเพื่อเข้าเต็มจอ)
    show(logo + head() + '<p class="ex-ok-text">ครูปลดล็อกให้ทำต่อแล้ว</p>' + rules() + '<p class="ex-time">เหลือเวลา <b id="preLeft">' + left() + "</b></p>" +
      '<button class="ex-btn go big" id="beginBtn">ทำข้อสอบต่อ</button>');
    $("beginBtn").onclick = begin;
  }
  function poll() {
    clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (monitoring) { dirty = true; save(); }   // ระหว่างสอบ: บันทึก = แจ้งว่ายังอยู่ (ครูเห็นว่าออนไลน์)
      refresh();
    }, monitoring ? 15000 : 3000);
  }
  setInterval(() => { const want = monitoring ? 15000 : 3000; if (want !== poll.cur) { poll.cur = want; poll(); } }, 1000);
  tickTimer = setInterval(tick, 500);

  // เตรียม Python ล่วงหน้าระหว่างรอ (มือถือสเปกต่ำโหลดนาน) — เก็บไว้ใน cache ของเบราว์เซอร์
  fetch("/api/pyodide-version").then(r => r.json()).then(v => {
    ["pyodide.js", "pyodide.asm.js", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"].forEach(f => fetch("/vendor/pyodide/" + v.version + "/" + f).catch(() => {}));
  }).catch(() => {});

  if (code.length >= 4) join(); else askCode();
  window.__exam = { state: () => ({ exam, attempt, monitoring, loaded }), save, violation };
})();
