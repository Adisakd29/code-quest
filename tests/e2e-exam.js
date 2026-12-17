/**
 * e2e-exam.js — ห้องสอบเขียนโค้ด (/exam นักเรียน · /exam/host ครู) (ต้องมี DATABASE_URL)
 *   API: ต้องล็อกอิน · เฉพาะผู้สร้างห้องควบคุม/ดูงานได้ · ลำดับสถานะ (รอ → เริ่ม → ทำ → ส่ง/ตก/หมดเวลา)
 *        ออกจากหน้า = ตก บันทึกต่อไม่ได้ · ครูปลดล็อก · ให้คะแนน · CSV · หมดเวลาแล้วเก็บงานล่าสุด
 *   เบราว์เซอร์: นักเรียนรอ → ครูกดเริ่ม → เริ่มทำ (สมุดมีหัวข้อ ข้อ 1..n) → งานบันทึกขึ้นเซิร์ฟเวอร์
 *        สลับแอป/แท็บ → ตกทันที → ครูปลดล็อกจากหน้าครู → ทำต่อ (งานเดิมยังอยู่) → ส่งงาน → ครูดูงาน/ให้คะแนน
 *        หน้าต่างเสียโฟกัส → ตก · หมดเวลา → ส่งงานอัตโนมัติ · ยังไม่ล็อกอิน → ปุ่มเข้าสู่ระบบแล้วกลับมาห้องสอบ
 */
"use strict";
const { spawn } = require("child_process");
const path = require("path");
const { Pool } = require("pg");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, "..");
const DB = process.env.DATABASE_URL;
const results = [];
const ok = (cond, name, extra) => results.push((cond ? "✓ " : "❌ ") + name + (cond || extra === undefined ? "" : " → " + JSON.stringify(extra).slice(0, 300)));
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  if (!DB) { console.log("ข้าม e2e-exam (ไม่มี DATABASE_URL)"); return; }
  const port = 3714, BASE = `http://localhost:${port}`;
  const srv = spawn("node", ["server.js"], { cwd: ROOT, env: Object.assign({}, process.env, { PORT: String(port), JWT_SECRET: "exam-e2e", EMAIL_MX_CHECK: "off", CQ_TEST_HOOKS: "1" }), stdio: ["ignore", "pipe", "pipe"] });
  let srvErr = ""; srv.stderr.on("data", d => { srvErr += d; });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + "/api/version")).ok) break; } catch {} await sleep(500); }
  const pool = new Pool({ connectionString: DB });
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const stamp = Date.now().toString(36);
  const PW = "ชอบกินมะม่วงตอนเช้า2026";
  const client = async () => {
    const ctx = await browser.newContext();
    ctx.R = (m, p, data) => ctx.request.fetch(BASE + p, { method: m, data, failOnStatusCode: false }).then(async r => ({ status: r.status(), data: await r.json().catch(() => null), text: "" }));
    return ctx;
  };
  try {
    /* ───────── API ───────── */
    const t = await client(), s1 = await client(), s2 = await client(), anon = await client();
    ok((await anon.R("POST", "/api/exams", { title: "x", durationMin: 10 })).status === 401, "API: สร้างห้องต้องล็อกอิน");
    await t.R("POST", "/api/register", { email: `teach.${stamp}@gmail.com`, password: PW, name: "ครูสมศรี" });
    await s1.R("POST", "/api/register", { email: `stu1.${stamp}@gmail.com`, password: PW, name: "เด็กชายหนึ่ง" });
    await s2.R("POST", "/api/register", { email: `stu2.${stamp}@gmail.com`, password: PW, name: "เด็กหญิงสอง" });
    ok((await t.R("POST", "/api/exams", { title: "x", durationMin: 0 })).status === 400, "API: เวลาสอบ 0 นาที → 400");
    const cr = await t.R("POST", "/api/exams", { title: "สอบย่อย if-else", durationMin: 30, questions: 2 });
    ok(cr.status === 200 && /^[A-Z0-9]{6}$/.test(cr.data.exam.code) && cr.data.exam.status === "waiting", "API: ครูสร้างห้อง ได้รหัส 6 ตัว", cr.data);
    const C = cr.data.exam.code;
    ok((await t.R("GET", "/api/exams")).data.exams.some(e => e.code === C), "API: ห้องอยู่ในรายการของครู");
    ok((await anon.R("POST", `/api/exams/${C}/join`)).status === 401, "API: นักเรียนต้องล็อกอินก่อนเข้าห้อง");
    ok((await s1.R("POST", "/api/exams/ZZZZZ9/join")).status === 404, "API: รหัสห้องผิด → 404");
    const j1 = await s1.R("POST", `/api/exams/${C}/join`);
    ok(j1.status === 200 && j1.data.attempt.status === "joined" && j1.data.exam.status === "waiting", "API: นักเรียนเข้าห้อง (รอเริ่ม)", j1.data);
    ok((await s1.R("POST", `/api/exams/${C}/begin`)).status === 409, "API: ครูยังไม่เริ่ม → เริ่มทำไม่ได้");
    ok((await s1.R("POST", `/api/exams/${C}/start`)).status === 404 && (await s1.R("GET", `/api/exams/${C}/monitor`)).status === 404, "API: นักเรียนควบคุม/ดูหน้าครูไม่ได้");
    await s2.R("POST", `/api/exams/${C}/join`);
    const st = await t.R("POST", `/api/exams/${C}/start`);
    ok(st.status === 200 && st.data.exam.status === "running" && Math.abs(new Date(st.data.exam.endsAt) - Date.now() - 30 * 60000) < 60000, "API: ครูกดเริ่ม → นาฬิกา 30 นาที", st.data);
    ok((await t.R("POST", `/api/exams/${C}/start`)).status === 409, "API: กดเริ่มซ้ำไม่ได้");
    ok((await s1.R("PUT", `/api/exams/${C}/save`, { data: { cells: [] } })).status === 409, "API: ยังไม่กดเริ่มทำ → บันทึกไม่ได้");
    ok((await s1.R("POST", `/api/exams/${C}/begin`)).data.attempt.status === "working", "API: นักเรียนเริ่มทำ");
    const book = { id: "x", name: "สอบ", cells: [{ type: "code", code: "print('hi')", out: "hi\n" }] };
    ok((await s1.R("PUT", `/api/exams/${C}/save`, { data: book })).status === 200, "API: บันทึกงาน");
    ok((await s1.R("PUT", `/api/exams/${C}/save`, { data: { s: "x".repeat(1100 * 1024) } })).status === 400, "API: งานใหญ่เกิน 1 MB → ไม่รับ");
    const vi = await s1.R("POST", `/api/exams/${C}/violation`, { reason: "hidden", data: Object.assign({}, book, { cells: [{ type: "code", code: "print('last')" }] }) });
    ok(vi.status === 200, "API: แจ้งออกจากหน้าสอบ", vi);
    const me1 = await s1.R("GET", `/api/exams/${C}/me`);
    ok(me1.data.attempt.status === "failed" && me1.data.attempt.violations[0].reason === "hidden", "API: ออกจากหน้า → สถานะ ตก", me1.data);
    ok((await s1.R("PUT", `/api/exams/${C}/save`, { data: book })).status === 409 && (await s1.R("POST", `/api/exams/${C}/begin`)).status === 409, "API: ตกแล้วบันทึก/เริ่มใหม่เองไม่ได้");
    const mon = await t.R("GET", `/api/exams/${C}/monitor`);
    const a1 = mon.data.attempts.find(a => a.name === "เด็กชายหนึ่ง");
    ok(a1 && a1.status === "failed" && a1.email === `stu1.${stamp}@gmail.com` && mon.data.attempts.length === 2, "API: ครูเห็นสถานะ ตก + อีเมล", mon.data);
    const work = await t.R("GET", `/api/exams/${C}/attempts/${a1.id}`);
    ok(work.data.attempt.data.cells[0].code === "print('last')", "API: งานตอนออกจากหน้าถูกเก็บไว้ให้ครู", work.data);
    const other = await client(); await other.R("POST", "/api/register", { email: `teach2.${stamp}@gmail.com`, password: PW, name: "ครูอื่น" });
    ok((await other.R("GET", `/api/exams/${C}/attempts/${a1.id}`)).status === 404 && (await other.R("POST", `/api/exams/${C}/attempts/${a1.id}/unlock`)).status === 404, "API: ครูคนอื่นดูงาน/ปลดล็อกไม่ได้");
    ok((await t.R("POST", `/api/exams/${C}/attempts/${a1.id}/unlock`)).status === 200, "API: ครูปลดล็อก");
    const me2 = await s1.R("GET", `/api/exams/${C}/me`);
    ok(me2.data.attempt.status === "working" && me2.data.attempt.violations.some(v => v.reason === "unlock"), "API: ปลดล็อกแล้วทำต่อได้ (มีบันทึกการปลดล็อก)", me2.data);
    ok((await s1.R("POST", `/api/exams/${C}/submit`, { data: book })).status === 200, "API: ส่งงาน");
    ok((await s1.R("PUT", `/api/exams/${C}/save`, { data: book })).status === 409, "API: ส่งแล้วแก้ไม่ได้");
    ok((await t.R("POST", `/api/exams/${C}/attempts/${a1.id}/score`, { score: 9.5, note: "ดีมาก" })).status === 200, "API: ให้คะแนน");
    ok((await t.R("POST", `/api/exams/${C}/attempts/${a1.id}/score`, { score: -1 })).status === 400, "API: คะแนนติดลบ → 400");
    ok((await t.R("POST", `/api/exams/${C}/extend`, { minutes: 5 })).status === 200, "API: ต่อเวลา 5 นาที");
    // s2 ยังไม่เริ่มทำ → หมดเวลา (เลื่อนเวลาจบในฐานข้อมูลให้ผ่านไปแล้ว)
    await pool.query(`UPDATE exams SET ends_at = now() - interval '2 minutes' WHERE code = $1`, [C]);
    const mon2 = await t.R("GET", `/api/exams/${C}/monitor`);
    ok(mon2.data.exam.status === "ended" && mon2.data.attempts.find(a => a.name === "เด็กหญิงสอง").status === "timeout" && mon2.data.attempts.find(a => a.name === "เด็กชายหนึ่ง").status === "submitted", "API: หมดเวลา → ห้องจบเอง · คนที่ยังไม่ส่ง = หมดเวลา", mon2.data);
    const s3 = await client(); await s3.R("POST", "/api/register", { email: `stu3.${stamp}@gmail.com`, password: PW, name: "มาสาย" });
    ok((await s3.R("POST", `/api/exams/${C}/join`)).status === 409, "API: ห้องจบแล้วเข้าใหม่ไม่ได้");
    const csv = await t.request.get(`${BASE}/api/exams/${C}/export.csv`);
    const csvText = await csv.text();
    ok(csv.status() === 200 && csvText.charCodeAt(0) === 0xfeff && /เด็กชายหนึ่ง/.test(csvText) && /9\.5/.test(csvText) && /ดีมาก/.test(csvText), "API: ดาวน์โหลด CSV (มี BOM ให้ Excel อ่านไทย)", csvText.slice(0, 200));
    ok((await s1.request.get(`${BASE}/api/exams/${C}/export.csv`)).status() === 404, "API: นักเรียนดาวน์โหลด CSV ไม่ได้");

    /* ───────── เบราว์เซอร์ ───────── */
    const errs = [];
    const watch = p => { p.on("pageerror", e => errs.push(String(e))); return p; };
    const tPage = watch(await t.newPage());
    await tPage.setViewportSize({ width: 1200, height: 800 });
    await tPage.goto(BASE + "/exam/host");
    await tPage.fill("#fTitle", "สอบปฏิบัติ ม.4/2");
    await tPage.fill("#fMin", "20");
    await tPage.fill("#fQ", "3");
    await tPage.click("#createForm button");
    await tPage.waitForSelector("#hxCode");
    const C2 = (await tPage.textContent("#hxCode")).trim();
    ok(/^[A-Z0-9]{6}$/.test(C2) && /\/exam\/host\?code=/.test(tPage.url()), "หน้าครู: สร้างห้องแล้วเปิดหน้าควบคุม แสดงรหัสห้อง", C2);

    // นักเรียน (มือถือ) ยังไม่ล็อกอิน → ปุ่มเข้าสู่ระบบ ที่พากลับมาห้องสอบ
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const sp = watch(await phone.newPage());
    await sp.goto(BASE + "/exam?code=" + C2);
    await sp.waitForSelector('#exBody a[href*="login=1"]');
    ok((await sp.getAttribute('#exBody a[href*="login=1"]', "href")) === "/?login=1&next=" + encodeURIComponent("/exam?code=" + C2), "นักเรียน: ยังไม่ล็อกอิน → ปุ่มเข้าสู่ระบบ (กลับมาห้องสอบ)");
    await sp.request.post(BASE + "/api/register", { data: { email: `stu4.${stamp}@gmail.com`, password: PW, name: "ด.ญ.มือถือ" } });
    await sp.goto(BASE + "/?login=1&next=" + encodeURIComponent("/exam?code=" + C2));
    await sp.waitForURL(/\/exam\?code=/, { timeout: 30000 });
    await sp.waitForSelector(".ex-wait");
    ok(/รอครูเริ่ม/.test(await sp.textContent("#exBody")) && /ตกทันที/.test(await sp.textContent("#exBody")), "นักเรียน: ล็อกอินแล้วกลับมาห้องสอบ · หน้ารอ + กติกา");
    await tPage.waitForFunction(() => /ด\.ญ\.มือถือ/.test(document.getElementById("hxTable").textContent), null, { timeout: 10000 });
    ok(true, "หน้าครู: เห็นนักเรียนเข้าห้อง (อัปเดตเอง)");
    ok(await sp.evaluate(() => document.visibilityState === "visible"), "(ตรวจสภาพ: หน้าเปิดอยู่)");

    await tPage.click('[data-act="start"]');
    await tPage.click('.ex-overlay [data-v="1"]');
    await tPage.waitForFunction(() => /กำลังสอบ/.test(document.getElementById("hxStatus").textContent));
    ok(true, "หน้าครู: กดเริ่มสอบ (มีกล่องยืนยันในหน้า)");
    await sp.waitForSelector("#beginBtn", { timeout: 10000 });
    ok(true, "นักเรียน: ครูเริ่มแล้ว → ปุ่ม เริ่มทำข้อสอบ ขึ้นเอง");
    await sp.click("#beginBtn");
    await sp.waitForFunction(() => window.__notebook && document.querySelectorAll(".cell").length === 6, null, { timeout: 20000 });
    const heads = await sp.evaluate(() => window.__notebook.book().cells.filter(c => c.type === "markdown").map(c => c.code));
    ok(JSON.stringify(heads) === JSON.stringify(["## ข้อ 1", "## ข้อ 2", "## ข้อ 3"]), "นักเรียน: สมุดสอบมีหัวข้อ ข้อ 1–3 + เซลล์โค้ด", heads);
    ok(await sp.evaluate(() => document.body.classList.contains("exam-mode") && !!document.getElementById("exTimer") && !document.querySelector('.nb-top a[href="/"]')), "นักเรียน: มีนาฬิกา + ปุ่มส่ง · ไม่มีปุ่มกลับหน้าหลัก");
    await sp.waitForFunction(() => window.__exam.state().monitoring, null, { timeout: 5000 });
    await sp.evaluate(() => window.__notebook.setCode(1, 'x = 5\nprint("ข้อหนึ่ง", x)'));
    await sp.waitForTimeout(2500);
    const savedRow = (await pool.query(`SELECT a.data, a.status FROM exam_attempts a JOIN exams e ON e.id = a.exam_id WHERE e.code = $1`, [C2])).rows[0];
    ok(savedRow.status === "working" && savedRow.data && savedRow.data.cells[1].code.includes("ข้อหนึ่ง"), "นักเรียน: งานบันทึกขึ้นเซิร์ฟเวอร์อัตโนมัติ", savedRow);
    ok(!(await sp.evaluate(() => localStorage.getItem("cq-notebook-v1") || "")).includes("ข้อหนึ่ง"), "นักเรียน: งานสอบไม่ปนกับสมุดในเครื่อง");

    // สลับแอป/แท็บ
    await sp.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); });
    await sp.waitForSelector(".ex-fail", { timeout: 5000 });
    await sp.evaluate(() => { delete document.visibilityState; });
    ok(/สลับแอป/.test(await sp.textContent("#exBody")), "นักเรียน: สลับแอป/แท็บ → หน้า สอบตก ทันที");
    await tPage.waitForSelector("[data-unlock]", { timeout: 10000 });
    ok(/สลับแอป/.test(await tPage.textContent("#hxTable")), "หน้าครู: เห็น ตก + สาเหตุ/เวลา");
    await tPage.click("[data-unlock]");
    await tPage.click('.ex-overlay [data-v="1"]');
    await sp.waitForSelector("#beginBtn", { timeout: 10000 });
    ok(/ปลดล็อก/.test(await sp.textContent("#exBody")), "นักเรียน: ครูปลดล็อก → หน้าเปลี่ยนเองเป็น ทำข้อสอบต่อ");
    await sp.click("#beginBtn");
    await sp.waitForFunction(() => window.__exam.state().monitoring, null, { timeout: 5000 });
    ok((await sp.evaluate(() => window.__notebook.book().cells[1].code)).includes("ข้อหนึ่ง") && await sp.evaluate(() => document.getElementById("examOverlay").classList.contains("hide")), "นักเรียน: กลับมาทำต่อ งานเดิมยังอยู่");
    await sp.evaluate(() => window.__notebook.setCode(3, 'print("ข้อสอง")'));
    await sp.click("#exSend");
    await sp.click("#exYes");
    await sp.waitForSelector(".ex-ok-ic");
    ok(/ส่งงานแล้ว/.test(await sp.textContent("#exBody")), "นักเรียน: ส่งงาน (กล่องยืนยันในหน้า) → หน้าส่งแล้ว");
    // ส่งแล้วสลับแอปไม่นับ
    await sp.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); });
    await sp.waitForTimeout(800);
    const afterSubmit = (await pool.query(`SELECT a.status, a.data FROM exam_attempts a JOIN exams e ON e.id = a.exam_id WHERE e.code = $1`, [C2])).rows[0];
    ok(afterSubmit.status === "submitted" && afterSubmit.data.cells[3].code.includes("ข้อสอง"), "นักเรียน: ส่งแล้วออกจากหน้าไม่ถูกนับเป็นตก · งานล่าสุดถูกส่ง", afterSubmit.status);

    // ครูดูงาน + ให้คะแนน
    await tPage.waitForFunction(() => /ส่งแล้ว/.test(document.getElementById("hxTable").textContent), null, { timeout: 10000 });
    await tPage.click("[data-view]");
    await tPage.waitForSelector("#gSave");
    const sheetText = await tPage.textContent("#sheetBody");
    ok(/ข้อหนึ่ง/.test(sheetText) && /ข้อสอง/.test(sheetText) && /สลับแอป/.test(sheetText) && /ครูปลดล็อก/.test(sheetText), "หน้าครู: ดูงาน (โค้ด + ประวัติการออก/ปลดล็อก)");
    ok(await tPage.evaluate(() => !!document.querySelector("#sheetBody .hl-str, #sheetBody .hl-kw, #sheetBody [class^=hl-]")), "หน้าครู: โค้ดมีสีแบบ Jupyter");
    await tPage.fill("#gScore", "8");
    await tPage.fill("#gNote", "ข้อ 3 ยังไม่ได้ทำ");
    await tPage.click("#gSave");
    await tPage.waitForFunction(() => document.getElementById("sheet").classList.contains("hide"));
    await tPage.waitForFunction(() => [...document.querySelectorAll("#hxTable td b")].some(b => b.textContent === "8"), null, { timeout: 8000 });
    ok(true, "หน้าครู: บันทึกคะแนนแล้วแสดงในตาราง");

    // นักเรียนคนที่สอง (คอม) — หน้าต่างเสียโฟกัส = ตก
    const pc = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const pp = watch(await pc.newPage());
    await pp.request.post(BASE + "/api/register", { data: { email: `stu5.${stamp}@gmail.com`, password: PW, name: "ด.ช.คอม" } });
    await pp.goto(BASE + "/exam");
    await pp.fill("#codeInput", C2.toLowerCase());
    await pp.click("#codeForm button");
    await pp.waitForSelector("#beginBtn");
    ok(/\/exam\?code=/.test(pp.url()), "นักเรียน: ใส่รหัสห้องเอง (ตัวเล็กก็ได้) → เข้าห้อง");
    await pp.click("#beginBtn");
    await pp.waitForFunction(() => window.__exam && window.__exam.state().monitoring, null, { timeout: 20000 });
    await pp.evaluate(() => { document.hasFocus = () => false; window.dispatchEvent(new Event("blur")); });
    await pp.waitForSelector(".ex-fail", { timeout: 5000 });
    ok(/หน้าต่างหรือโปรแกรมอื่น/.test(await pp.textContent("#exBody")), "นักเรียน: คลิกไปโปรแกรมอื่น (หน้าต่างเสียโฟกัส) → ตก");

    // หมดเวลา → ส่งอัตโนมัติ
    const pp2 = watch(await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage());
    await pp2.request.post(BASE + "/api/register", { data: { email: `stu6.${stamp}@gmail.com`, password: PW, name: "ด.ช.หมดเวลา" } });
    await pp2.goto(BASE + "/exam?code=" + C2);
    await pp2.click("#beginBtn");
    await pp2.waitForFunction(() => window.__exam && window.__exam.state().monitoring, null, { timeout: 20000 });
    await pp2.evaluate(() => window.__notebook.setCode(1, 'print("ทันเวลา")'));
    await pool.query(`UPDATE exams SET ends_at = now() + interval '3 seconds' WHERE code = $1`, [C2]);
    await pp2.waitForSelector(".ex-ok-ic", { timeout: 30000 });
    const late = (await pool.query(`SELECT a.status, a.data FROM exam_attempts a JOIN exams e ON e.id = a.exam_id JOIN users u ON u.id = a.user_id WHERE e.code = $1 AND u.email = $2`, [C2, `stu6.${stamp}@gmail.com`])).rows[0];
    ok(/หมดเวลา/.test(await pp2.textContent("#exBody")) && late.status === "submitted" && late.data.cells[1].code.includes("ทันเวลา"), "นักเรียน: หมดเวลา → ส่งงานให้อัตโนมัติ", late && late.status);

    ok(!errs.length, "ไม่มี error ในหน้าเว็บ", errs);
  } catch (e) {
    ok(false, "เกิดข้อผิดพลาดระหว่างทดสอบ: " + (e && e.message || e));
  } finally {
    await browser.close(); await pool.end(); srv.kill();
  }
  console.log(results.join("\n"));
  const bad = results.filter(r => r.startsWith("❌")).length;
  console.log(`\n${results.length - bad}/${results.length} ผ่าน`);
  if (bad) { if (srvErr) console.log(srvErr.slice(-2000)); process.exit(1); }
})();
