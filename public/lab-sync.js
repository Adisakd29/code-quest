/*
 * lab-sync.js — บันทึกงานในห้องเขียนโค้ด (/code) และโฟลว์ชาร์ต (/flow) ขึ้นบัญชี เปิดต่อได้ทุกเครื่อง
 *
 * หลักการ
 * - งานอยู่ใน localStorage เสมอ (ใช้ได้แม้ออฟไลน์/ไม่ล็อกอิน) · ถ้าล็อกอิน ซิงก์กับ /api/lab/:kind
 * - แต่ละเอกสารจำ synced = เวลาของฉบับในบัญชีที่ใช้เป็นฐาน · แก้ในเครื่อง (updated ≠ synced) = ต้องส่งขึ้น
 *   ถ้าในบัญชีถูกแก้จากเครื่องอื่นระหว่างนั้น (ชนกัน) เก็บฉบับของเครื่องนี้เป็นสำเนาใหม่ แล้วดึงฉบับในบัญชีมา — ไม่ทิ้งงานทั้งสองฝั่ง
 * - งานที่ทำตอนยังไม่ล็อกอิน (ไม่มี owner) → ล็อกอินแล้วนำขึ้นบัญชีให้
 * - คอมพิวเตอร์ที่ใช้ร่วมกัน: งานของบัญชีอื่น / งานของบัญชีหลังออกจากระบบ ถูกย้ายไปเก็บซ่อน (stash) ในเครื่อง
 *   ไม่แสดงให้คนถัดไปเห็น และคืนให้เมื่อบัญชีนั้นล็อกอินอีกครั้ง
 * - ลบงาน = ส่ง tombstone ให้เครื่องอื่นลบตาม
 *
 * ใช้: const sync = LabSync.create({ kind, docs, setDocs, currentId, onRemote, ensureOne, badge, note, next })
 *      sync.touch(id) เมื่อเอกสารเปลี่ยน · sync.removed(id) เมื่อลบ
 */
(function () {
  "use strict";
  const CLOUD = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18a4.5 4.5 0 0 1-.5-8.97A6 6 0 0 1 18 8.5a4 4 0 0 1 .5 9.5z"/>';
  const ICONS = {
    ok: CLOUD + '<path d="m9.5 13.5 2 2 3.5-3.5"/></svg>',
    busy: CLOUD + '<path d="M12 11v4m-2-2h4"/></svg>',
    off: CLOUD + '<path d="M4 4l16 16"/></svg>',
    warn: CLOUD + '<path d="M12 11v2.5m0 2.2v.1"/></svg>',
  };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const newId = () => (Date.now().toString(36) + Math.random().toString(36).slice(2, 8));

  function create(o) {
    const KEY = "cq-lab-sync-" + o.kind;
    let st;
    try { st = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { st = null; }
    if (!st || typeof st !== "object") st = {};
    st.dirty = st.dirty || {}; st.gone = st.gone || {}; st.stash = st.stash || {};
    const saveState = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* เต็ม/โหมดส่วนตัว */ } };

    let user = null, mode = "init", pushTimer = 0, busy = false, again = false, lastSync = 0, lastErr = "";
    const find = id => o.docs().find(d => d.id === id);
    const payload = d => { const c = Object.assign({}, d); delete c.owner; delete c.synced; delete c.pristine; return c; };

    async function api(method, path, body) {
      const r = await fetch(path, { method, credentials: "same-origin", headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
      let data = null; try { data = await r.json(); } catch (e) { data = null; }
      return { status: r.status, data };
    }

    /* ───────── สถานะที่แสดง ───────── */
    function show(state, text) {
      mode = state;
      if (o.badge) {
        const ic = { synced: "ok", saving: "busy", guest: "off", offline: "warn", error: "warn", init: "busy" }[state];
        o.badge.innerHTML = ICONS[ic];
        o.badge.className = "sync-badge " + state;
        const label = { synced: "บันทึกในบัญชีแล้ว", saving: "กำลังบันทึกขึ้นบัญชี…", guest: "ยังไม่ได้เข้าสู่ระบบ — งานอยู่ในเครื่องนี้เท่านั้น (แตะเพื่อเข้าสู่ระบบ)",
          offline: "ออฟไลน์ — จะบันทึกขึ้นบัญชีเมื่อกลับมาออนไลน์", error: text || "บันทึกขึ้นบัญชีไม่สำเร็จ", init: "กำลังตรวจบัญชี…" }[state];
        o.badge.title = label; o.badge.setAttribute("aria-label", label);
      }
      if (o.note) {
        const login = '<a class="sync-login" href="/?login=1&next=' + encodeURIComponent(o.next) + '">เข้าสู่ระบบ</a>';
        o.note.innerHTML = state === "guest"
          ? "งานเก็บในเบราว์เซอร์ของเครื่องนี้เท่านั้น — " + login + " เพื่อบันทึกขึ้นบัญชีและเปิดต่อได้ทุกเครื่อง (งานที่ทำไว้แล้วจะถูกนำขึ้นบัญชีให้)"
          : state === "offline" ? "ออฟไลน์ — งานเก็บในเครื่องนี้ไว้ก่อน จะบันทึกขึ้นบัญชี " + esc(user ? user.name : "") + " เมื่อกลับมาออนไลน์"
          : state === "error" ? esc(text || "บันทึกขึ้นบัญชีไม่สำเร็จ") + " — งานยังอยู่ในเครื่องนี้"
          : user ? "บันทึกขึ้นบัญชี <b>" + esc(user.name) + "</b> อัตโนมัติ เปิดต่อได้ทุกเครื่องที่เข้าสู่ระบบ" + (lastSync ? " · ล่าสุด " + new Date(lastSync).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }) : "")
          : "กำลังตรวจบัญชี…";
      }
    }
    if (o.badge) o.badge.addEventListener("click", () => {
      if (mode === "guest") location.href = "/?login=1&next=" + encodeURIComponent(o.next);
      else if (o.onBadge) o.onBadge();
    });

    /* ───────── แยกงานตามเจ้าของ (เครื่องที่ใช้ร่วมกัน) ───────── */
    function arrangeOwners() {
      const keep = [];
      let changed = false;
      if (user) {
        const mine = st.stash[user.id] || [];
        delete st.stash[user.id];
        mine.forEach(d => { const cur = keep.find(x => x.id === d.id) || find(d.id); if (!cur) { o.docs().push(d); changed = true; } });
      }
      o.docs().forEach(d => {
        if (user && !d.owner && d.pristine) keep.push(d);   // เอกสารตัวอย่างที่สร้างให้อัตโนมัติและยังไม่ได้แตะ → ตัดสินหลังดึงจากบัญชี
        else if (user && !d.owner) { d.owner = user.id; st.dirty[d.id] = 1; keep.push(d); changed = true; }      // งานที่ทำตอนยังไม่ล็อกอิน → ขึ้นบัญชี
        else if (d.owner && (!user || d.owner !== user.id)) {                                         // ของบัญชีอื่น → เก็บซ่อน
          (st.stash[d.owner] = st.stash[d.owner] || []).push(d); changed = true;
        } else keep.push(d);
      });
      if (changed) { o.setDocs(keep); if (!keep.length) o.ensureOne(); saveState(); }
      return changed;
    }

    /* ───────── ดึงจากบัญชี ───────── */
    async function pull() {
      const r = await api("GET", "/api/lab/" + o.kind);
      if (r.status === 401) return goGuest();
      if (r.status !== 200) throw new Error("http " + r.status);
      const changedIds = [], removedIds = [];
      const remoteIds = new Set();
      for (const rd of r.data.docs) {
        remoteIds.add(rd.id);
        let local = find(rd.id);
        if (local && local.owner !== user.id) continue;
        const localEdited = local && (st.dirty[rd.id] || local.updated !== local.synced);
        if (rd.deleted) {   // ลบจากเครื่องอื่น → ลบตาม (ถ้าเครื่องนี้แก้ค้างไว้ เก็บเป็นสำเนาก่อน)
          if (local) {
            if (localEdited && local.synced !== undefined) keepCopy(local);
            else if (localEdited) { continue; }   // ยังไม่เคยขึ้นบัญชีจากเครื่องนี้ → ส่งขึ้นใหม่ตามปกติ
            o.setDocs(o.docs().filter(d => d !== local)); removedIds.push(rd.id); delete st.dirty[rd.id];
          }
          continue;
        }
        if (st.gone[rd.id]) continue;   // ลบในเครื่องนี้แล้ว รอส่งไปลบในบัญชี
        if (local && rd.updated === local.synced) { if (localEdited) st.dirty[rd.id] = 1; continue; }   // บัญชีไม่เปลี่ยน
        if (local && rd.updated === local.updated) { local.synced = rd.updated; delete st.dirty[rd.id]; continue; }   // ฉบับเดียวกันอยู่แล้ว
        // ในบัญชีมีฉบับที่เครื่องนี้ยังไม่เคยเห็น
        if (local && localEdited) keepCopy(local);
        const full = await api("GET", "/api/lab/" + o.kind + "/" + encodeURIComponent(rd.id));
        if (full.status !== 200 || !full.data || !full.data.data) continue;
        const doc = Object.assign({}, full.data.data, { id: rd.id, name: full.data.name || full.data.data.name || "", updated: full.data.updated, synced: full.data.updated, owner: user.id });
        local = find(rd.id);
        if (local) { Object.keys(local).forEach(k => { if (!(k in doc)) delete local[k]; }); Object.assign(local, doc); }
        else o.docs().push(doc);
        delete st.dirty[rd.id];
        changedIds.push(rd.id);
      }
      o.docs().forEach(d => { if (d.owner === user.id && !remoteIds.has(d.id)) st.dirty[d.id] = 1; });   // ยังไม่เคยขึ้นบัญชี
      // เอกสารตัวอย่างอัตโนมัติที่ยังไม่ได้แตะ: บัญชีมีงานอยู่แล้ว → ไม่ต้องเพิ่มซ้ำ (กันทุกเครื่องส่ง "สมุดที่ 1" ขึ้นไปคนละเล่ม)
      const pristine = o.docs().filter(d => !d.owner && d.pristine);
      if (pristine.length) {
        if (o.docs().some(d => d.owner === user.id)) { o.setDocs(o.docs().filter(d => !pristine.includes(d))); pristine.forEach(d => removedIds.push(d.id)); }
        else pristine.forEach(d => { d.owner = user.id; st.dirty[d.id] = 1; });
      }
      if (!o.docs().length) o.ensureOne();
      saveState();
      if (changedIds.length || removedIds.length) o.onRemote({ changed: changedIds, removed: removedIds });
    }
    function keepCopy(local) {
      const copy = JSON.parse(JSON.stringify(local));
      copy.id = newId(); copy.name = (local.name || "") + " (สำเนาจากเครื่องนี้)"; copy.updated = Date.now(); copy.owner = user.id; delete copy.synced;
      o.docs().push(copy); st.dirty[copy.id] = 1;
      if (o.renewIds) o.renewIds(copy);
    }

    /* ───────── ส่งขึ้นบัญชี ───────── */
    async function push() {
      for (const id of Object.keys(st.gone)) {
        const r = await api("DELETE", "/api/lab/" + o.kind + "/" + encodeURIComponent(id), { updated: st.gone[id] });
        if (r.status === 401) return goGuest();
        if (r.status === 200 || r.status === 400) delete st.gone[id];
        else throw new Error("http " + r.status);
      }
      for (const id of Object.keys(st.dirty)) {
        const d = find(id);
        if (!d || (user && d.owner !== user.id)) { delete st.dirty[id]; continue; }
        if (!d.updated) d.updated = Date.now();
        if (d.updated === d.synced) { delete st.dirty[id]; continue; }
        const sent = d.updated;
        const r = await api("PUT", "/api/lab/" + o.kind + "/" + encodeURIComponent(id), { name: d.name || "", updated: sent, base: d.synced === undefined ? null : d.synced, data: payload(d) });
        if (r.status === 401) return goGuest();
        if (r.status === 200) { d.synced = sent; if (d.updated === sent) delete st.dirty[id]; continue; }
        if (r.status === 409) {   // ในบัญชีถูกแก้จากอีกเครื่อง → เก็บงานของเครื่องนี้เป็นสำเนา แล้วดึงฉบับในบัญชีมาแทน
          keepCopy(d); delete st.dirty[id]; d.synced = -1; d.updated = -1;
          again = true; continue;
        }
        if (r.status === 413 || r.status === 400) { delete st.dirty[id]; lastErr = (r.data && r.data.error) || "บันทึกงานนี้ไม่ได้"; continue; }
        throw new Error("http " + r.status);
      }
      saveState();
    }

    async function run() {
      if (!user) return;
      if (busy) { again = true; return; }
      busy = true; lastErr = "";
      show("saving");
      try {
        do { again = false; await push(); if (!user) break; await pull(); if (!user) break; await push(); } while (again && user);
        if (user) { lastSync = Date.now(); lastErr ? show("error", lastErr) : show("synced"); }
      } catch (e) {
        if (user) show(navigator.onLine === false ? "offline" : "offline");
      } finally { busy = false; }
    }

    function goGuest() {
      user = null;
      arrangeOwners();
      o.onRemote({ changed: [], removed: [], owners: true });
      show("guest");
    }

    async function start() {
      show("init");
      let me;
      try { me = await api("GET", "/api/lab/" + o.kind); } catch (e) { me = null; }
      if (!me) { arrangeLocalOnly(); show("offline"); return; }
      if (me.status !== 200 || !me.data || !me.data.owner) { goGuest(); return; }   // 401 ยังไม่ล็อกอิน · 503 เซิร์ฟเวอร์ไม่มีฐานข้อมูล
      user = { id: me.data.owner, name: me.data.name };
      if (arrangeOwners()) o.onRemote({ changed: [], removed: [], owners: true });
      await run();
    }
    // ออฟไลน์ตั้งแต่เปิด: ไม่รู้ว่าใครล็อกอิน → แสดงทุกอย่างในเครื่องตามเดิม
    function arrangeLocalOnly() { /* ไม่ย้ายอะไร */ }

    /* ───────── ตัวกระตุ้น ───────── */
    function touch(id) {
      if (user) { const d = find(id); if (d && !d.owner) d.owner = user.id; }
      st.dirty[id] = 1; saveState();
      if (!user) return;
      clearTimeout(pushTimer);
      pushTimer = setTimeout(run, 1500);
    }
    function removed(id) {
      delete st.dirty[id];
      if (user) { st.gone[id] = Date.now(); saveState(); clearTimeout(pushTimer); pushTimer = setTimeout(run, 500); }
      else saveState();
    }
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") run(); else if (user && Object.keys(st.dirty).length) run(); });
    window.addEventListener("online", run);
    setInterval(() => { if (document.visibilityState === "visible") run(); }, 90 * 1000);

    start();
    return { touch, removed, now: run, user: () => user };
  }

  window.LabSync = { create };
})();
