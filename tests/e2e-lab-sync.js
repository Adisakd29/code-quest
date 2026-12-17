/**
 * e2e-lab-sync.js — บันทึกงานห้องเขียนโค้ด (/code) และโฟลว์ชาร์ต (/flow) ขึ้นบัญชี (ต้องมี DATABASE_URL)
 *   API: ต้องล็อกอิน · บันทึก/อ่าน/ลบ · กันเขียนทับงานของอีกเครื่อง (409) · ส่งซ้ำได้ · จำกัดชนิด/รหัส/ขนาด · บัญชีอื่นอ่านไม่ได้
 *   เบราว์เซอร์: เขียนในมือถือตอนยังไม่ล็อกอิน → ล็อกอินแล้วขึ้นบัญชี → เปิดในคอมเห็นงาน · แก้ในคอมแล้วมือถือได้ฉบับใหม่
 *   ลบตามกันทุกเครื่อง · คอมที่ใช้ร่วมกัน: ออกจากระบบแล้วงานถูกซ่อน คนอื่นล็อกอินไม่เห็น เจ้าของกลับมาได้งานคืน
 *   แก้พร้อมกันสองเครื่อง (ชนกัน) → ไม่ทิ้งงาน (เก็บเป็นสำเนา)
 */
"use strict";
const { spawn } = require("child_process");
const path = require("path");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, "..");
const DB = process.env.DATABASE_URL;
const results = [];
const ok = (cond, name, extra) => results.push((cond ? "✓ " : "❌ ") + name + (cond || extra === undefined ? "" : " → " + JSON.stringify(extra).slice(0, 300)));

(async () => {
  if (!DB) { console.log("ข้าม e2e-lab-sync (ไม่มี DATABASE_URL)"); return; }
  const port = 3713, BASE = `http://localhost:${port}`;
  const srv = spawn("node", ["server.js"], { cwd: ROOT, env: Object.assign({}, process.env, { PORT: String(port), JWT_SECRET: "lab-sync-e2e", EMAIL_MX_CHECK: "off", CQ_TEST_HOOKS: "1" }), stdio: ["ignore", "pipe", "pipe"] });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + "/api/version")).ok) break; } catch {} await new Promise(r => setTimeout(r, 500)); }
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const stamp = Date.now().toString(36);
  const PW = "ชอบกินมะม่วงตอนเช้า2026";
  try {
    /* ───────── API ───────── */
    const api = await browser.newContext();
    const R = (m, p, data) => api.request.fetch(BASE + p, { method: m, data, failOnStatusCode: false }).then(async r => ({ status: r.status(), data: await r.json().catch(() => null) }));
    ok((await R("GET", "/api/lab/notebook")).status === 401, "API: ต้องล็อกอินก่อน (401)");
    const u1 = { email: `lab1.${stamp}@gmail.com`, password: PW, name: "นักเรียนหนึ่ง" };
    ok((await R("POST", "/api/register", u1)).status === 200, "API: สมัครผู้ใช้ 1");
    const put1 = await R("PUT", "/api/lab/notebook/apidoc01", { name: "ทดสอบ", updated: 1000, base: null, data: { id: "apidoc01", name: "ทดสอบ", cells: [{ code: "print(1)" }] } });
    ok(put1.status === 200, "API: บันทึกเอกสารใหม่", put1);
    const list = await R("GET", "/api/lab/notebook");
    ok(list.status === 200 && list.data.docs.some(d => d.id === "apidoc01" && d.updated === 1000 && !d.deleted), "API: รายการมีเอกสาร", list.data);
    const got = await R("GET", "/api/lab/notebook/apidoc01");
    ok(got.status === 200 && got.data.data.cells[0].code === "print(1)", "API: อ่านเนื้อหาเอกสาร", got.data);
    const stale = await R("PUT", "/api/lab/notebook/apidoc01", { name: "x", updated: 3000, base: 500, data: { a: 1 } });
    ok(stale.status === 409 && stale.data.updated === 1000, "API: ฐานไม่ตรง (เครื่องอื่นแก้ไปแล้ว) → 409 ไม่เขียนทับ", stale);
    ok((await R("PUT", "/api/lab/notebook/apidoc01", { name: "ทดสอบ", updated: 2000, base: 1000, data: { v: 2 } })).status === 200, "API: แก้ต่อจากฐานที่ถูกต้อง");
    ok((await R("PUT", "/api/lab/notebook/apidoc01", { name: "ทดสอบ", updated: 2000, base: 1000, data: { v: 2 } })).status === 200, "API: ส่งซ้ำฉบับเดิมได้ (เน็ตหลุดแล้วส่งใหม่)");
    ok((await R("GET", "/api/lab/secret/apidoc01")).status === 404, "API: ชนิดเอกสารที่ไม่รู้จัก → 404");
    ok((await R("PUT", "/api/lab/notebook/..%2Fx", { updated: 1, data: {} })).status === 400, "API: รหัสเอกสารแปลก → 400");
    const big = await R("PUT", "/api/lab/flow/bigdoc01", { name: "ใหญ่", updated: 5, data: { s: "x".repeat(1100 * 1024) } });
    ok(big.status === 413, "API: เอกสารใหญ่เกิน 1 MB → 413", big.status);
    ok((await R("DELETE", "/api/lab/notebook/apidoc01", { updated: 4000 })).status === 200, "API: ลบเอกสาร");
    const after = await R("GET", "/api/lab/notebook");
    ok(after.data.docs.find(d => d.id === "apidoc01").deleted === true && (await R("GET", "/api/lab/notebook/apidoc01")).status === 404, "API: ลบแล้วเหลือแค่เครื่องหมายลบ (ให้เครื่องอื่นลบตาม)");
    ok((await R("PUT", "/api/lab/notebook/apidoc01", { name: "คืนชีพ", updated: 5000, base: 2000, data: { v: 3 } })).status === 200, "API: บันทึกทับเอกสารที่ถูกลบได้ (แก้ค้างจากเครื่องอื่น)");
    await R("PUT", "/api/lab/flow/u1flow01", { name: "ของหนึ่ง", updated: 10, data: { body: [] } });
    const api2 = await browser.newContext();
    const R2 = (m, p, data) => api2.request.fetch(BASE + p, { method: m, data, failOnStatusCode: false }).then(async r => ({ status: r.status(), data: await r.json().catch(() => null) }));
    await R2("POST", "/api/register", { email: `lab2.${stamp}@gmail.com`, password: PW, name: "นักเรียนสอง" });
    ok((await R2("GET", "/api/lab/flow/u1flow01")).status === 404 && !(await R2("GET", "/api/lab/flow")).data.docs.length, "API: บัญชีอื่นมองไม่เห็นงานของเรา");
    await api.close(); await api2.close();

    /* ───────── เบราว์เซอร์: มือถือ → คอม ───────── */
    const u3 = { email: `lab3.${stamp}@gmail.com`, password: PW, name: "มานี" };
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const pc = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const errs = [];
    const page = async ctx => { const p = await ctx.newPage(); p.on("pageerror", e => errs.push(String(e))); return p; };
    const badge = (p, cls) => p.waitForFunction(c => document.getElementById("syncBadge").classList.contains(c), cls, { timeout: 30000 });
    const kernelReady = p => p.waitForFunction(() => /Python พร้อม/.test(document.getElementById("status").textContent), null, { timeout: 120000 });

    const ph = await page(phone);
    await ph.goto(BASE + "/code");
    await badge(ph, "guest");
    ok(/ยังไม่ได้เข้าสู่ระบบ/.test(await ph.getAttribute("#syncBadge", "aria-label")), "มือถือ (ยังไม่ล็อกอิน): แสดงว่างานอยู่ในเครื่องนี้เท่านั้น");
    await ph.evaluate(t => window.__notebook.setCode(0, t), 'print("งานจากมือถือ")');
    await ph.waitForTimeout(800);
    // สมัคร/ล็อกอินบนมือถือ (ผ่านหน้าเข้าสู่ระบบ แล้วพากลับมาห้องเขียนโค้ด)
    await ph.request.post(BASE + "/api/register", { data: u3 });
    await ph.goto(BASE + "/?login=1&next=/code");
    await ph.waitForURL(/\/code$/, { timeout: 30000 });
    ok(true, "ล็อกอินแล้วพากลับมาห้องเขียนโค้ดเอง (?next=/code)");
    await badge(ph, "synced");
    ok(/บันทึกในบัญชีแล้ว/.test(await ph.getAttribute("#syncBadge", "aria-label")), "มือถือ (ล็อกอินแล้ว): งานที่ทำไว้ก่อนล็อกอินขึ้นบัญชีแล้ว");

    const pp = await page(pc);
    await pp.request.post(BASE + "/api/login", { data: { email: u3.email, password: PW } });
    await pp.goto(BASE + "/code");
    await badge(pp, "synced");
    await pp.waitForFunction(() => [...document.querySelectorAll(".cell-code")].some(t => t.value.includes("งานจากมือถือ")), null, { timeout: 15000 });
    ok(true, "คอม: เปิดห้องเขียนโค้ดแล้วเห็นงานที่เขียนจากมือถือ");
    const books = await pp.evaluate(() => JSON.parse(localStorage.getItem("cq-notebook-v1")).books.length);
    ok(books === 1, "คอม: ไม่มีสมุดตัวอย่างซ้ำ (สมุดอัตโนมัติที่ยังไม่แตะไม่ถูกส่งขึ้นบัญชี)", books);

    // แก้ในคอม → มือถือได้ฉบับใหม่
    await pp.evaluate(t => window.__notebook.setCode(0, t), 'print("แก้ที่คอม")');
    await pp.waitForTimeout(400);
    await badge(pp, "saving").catch(() => {});
    await badge(pp, "synced");
    await ph.evaluate(() => window.__notebook.sync().now());
    await ph.waitForFunction(() => document.querySelector(".cell-code").value === 'print("แก้ที่คอม")', null, { timeout: 15000 });
    ok(true, "มือถือ: ได้โค้ดที่แก้จากคอม");

    // โฟลว์ชาร์ต: สร้างจากตัวอย่างบนมือถือ → คอมเห็น
    await ph.goto(BASE + "/flow");
    await badge(ph, "synced");
    await ph.locator("#menuBtn").tap();
    await ph.locator("[data-ex]", { hasText: "นับถอยหลัง" }).tap();
    await ph.waitForTimeout(2200);
    await pp.goto(BASE + "/flow");
    await badge(pp, "synced");
    await pp.locator("#menuBtn").click();
    await pp.waitForFunction(() => /นับถอยหลัง/.test(document.getElementById("chartList").textContent), null, { timeout: 15000 });
    ok(true, "โฟลว์ชาร์ต: ผังที่สร้างบนมือถืออยู่ในรายการบนคอม");
    // ลบบนคอม → มือถือลบตาม (สร้างผังใหม่ก่อน เพราะลบผังสุดท้ายไม่ได้)
    await pp.locator("#newChart").click();
    await pp.locator("#menuBtn").click();
    pp.once("dialog", d => d.accept());
    const chartId = await pp.evaluate(() => JSON.parse(localStorage.getItem("cq-flow-v1")).charts.find(c => /นับถอยหลัง/.test(c.name)).id);
    await pp.locator(`[data-del="${chartId}"]`).click();
    await pp.waitForTimeout(1500);
    await badge(pp, "synced");
    await ph.evaluate(() => window.__flow.sync().now());
    await ph.waitForFunction(id => !JSON.parse(localStorage.getItem("cq-flow-v1")).charts.some(c => c.id === id), chartId, { timeout: 15000 });
    ok(true, "ลบผังบนคอม → มือถือลบตาม");

    // แก้พร้อมกันสองเครื่อง: มือถือแก้แบบออฟไลน์ คอมแก้และบันทึกก่อน → มือถือกลับมาออนไลน์ ไม่ทิ้งงาน
    await ph.goto(BASE + "/code"); await badge(ph, "synced");
    await pp.goto(BASE + "/code"); await badge(pp, "synced");
    await phone.setOffline(true);
    await ph.evaluate(t => window.__notebook.setCode(0, t), 'print("มือถือแก้ตอนออฟไลน์")');
    await ph.waitForTimeout(2500);
    await pp.evaluate(t => window.__notebook.setCode(0, t), 'print("คอมแก้ทีหลัง")');
    await pp.waitForTimeout(400); await badge(pp, "synced");
    await pp.waitForTimeout(2000);
    await phone.setOffline(false);
    await ph.evaluate(() => window.__notebook.sync().now());
    await ph.waitForFunction(() => JSON.parse(localStorage.getItem("cq-notebook-v1")).books.length === 2, null, { timeout: 15000 });
    const nb = await ph.evaluate(() => JSON.parse(localStorage.getItem("cq-notebook-v1")).books.map(b => [b.name, b.cells[0].code]));
    ok(nb.some(([n, c]) => c === 'print("คอมแก้ทีหลัง")') && nb.some(([n, c]) => /สำเนาจากเครื่องนี้/.test(n) && c === 'print("มือถือแก้ตอนออฟไลน์")'),
      "แก้พร้อมกันสองเครื่อง: ได้ฉบับจากคอม และเก็บงานของมือถือเป็นสำเนา (ไม่มีงานหาย)", nb);

    // คอมที่ใช้ร่วมกัน: ออกจากระบบ → งานถูกซ่อน · อีกคนล็อกอินไม่เห็น · เจ้าของกลับมาได้คืน
    await pp.request.post(BASE + "/api/logout");
    await pp.goto(BASE + "/code"); await badge(pp, "guest");
    const guestSees = await pp.evaluate(() => [...document.querySelectorAll(".cell-code")].map(t => t.value).join("|"));
    ok(!/คอมแก้|มือถือ/.test(guestSees), "คอมที่ใช้ร่วมกัน: ออกจากระบบแล้วไม่เห็นงานของบัญชีเดิม", guestSees);
    await pp.request.post(BASE + "/api/login", { data: { email: `lab2.${stamp}@gmail.com`, password: PW } });
    await pp.goto(BASE + "/code"); await badge(pp, "synced");
    const otherSees = await pp.evaluate(() => [...document.querySelectorAll(".cell-code")].map(t => t.value).join("|"));
    ok(!/คอมแก้|มือถือ/.test(otherSees), "คอมที่ใช้ร่วมกัน: บัญชีอื่นล็อกอินแล้วไม่เห็นงานของเรา", otherSees);
    await pp.request.post(BASE + "/api/logout");
    await pp.request.post(BASE + "/api/login", { data: { email: u3.email, password: PW } });
    await pp.goto(BASE + "/code"); await badge(pp, "synced");
    await pp.waitForFunction(() => [...document.querySelectorAll(".cell-code")].some(t => /คอมแก้ทีหลัง/.test(t.value)) || /คอมแก้ทีหลัง/.test(localStorage.getItem("cq-notebook-v1")), null, { timeout: 15000 });
    ok(true, "คอมที่ใช้ร่วมกัน: เจ้าของล็อกอินกลับมาได้งานคืน");
    ok(errs.length === 0, "ไม่มี JavaScript error", errs);
  } catch (e) {
    ok(false, "เกิดข้อผิดพลาดระหว่างทดสอบ: " + (e && e.message || e).split("\n")[0]);
  } finally {
    await browser.close();
    srv.kill();
    console.log("\n── บันทึกงานขึ้นบัญชี (/code · /flow) ──");
    results.forEach(r => console.log(r));
    const bad = results.filter(r => r.startsWith("❌")).length;
    console.log(bad ? `\n${bad} รายการไม่ผ่าน` : `\nผ่านทั้งหมด ${results.length} รายการ`);
    process.exitCode = bad ? 1 : 0;
  }
})();
