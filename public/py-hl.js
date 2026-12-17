/*
 * py-hl.js — ระบายสีโค้ด Python โทนเดียวกับ Jupyter (ใช้ร่วมกันระหว่างห้องเขียนโค้ด /code และโฟลว์ชาร์ต /flow)
 * คืน HTML ที่ escape แล้ว: <span class="hl-kw|hl-const|hl-bi|hl-str|hl-num|hl-com|hl-op|hl-def|hl-cls|hl-dec">
 */
(function () {
  "use strict";
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const PY_KW = new Set("and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case".split(" "));
  const PY_CONST = new Set(["True", "False", "None"]);
  const PY_BUILTIN = new Set(("print input int float str bool len range list dict set tuple type isinstance sum min max abs round sorted reversed enumerate zip map filter " +
    "open any all chr ord hex bin oct divmod pow format repr id hash iter next super object property staticmethod classmethod getattr setattr hasattr " +
    "Exception ValueError TypeError ZeroDivisionError IndexError KeyError NameError AttributeError RuntimeError StopIteration self").split(" "));
  // 1 คอมเมนต์ · 2 สตริง (มี prefix f/r/b ได้ · สามอัญประกาศ · ยังไม่ปิดก็ระบายถึงท้ายบรรทัด) · 3 ตัวเลข · 4 decorator · 5 ชื่อ (รวมภาษาไทย) · 6 ตัวดำเนินการ
  const TOKEN = /(#[^\n]*)|((?:[rRbBuUfF]{1,2})?(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?))|(\b(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*\.?\d*(?:[eE][+-]?\d+)?j?)|\.\d+(?:[eE][+-]?\d+)?j?)|(@[A-Za-z_][\w.]*)|([A-Za-z_฀-๿][\w฀-๿]*)|(:=|[-+*/%=<>!&|^~]+)/g;
  function highlightPy(src) {
    let out = "", last = 0, m, prevWord = "";
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(src))) {
      if (m[0] === "") { TOKEN.lastIndex++; continue; }
      out += esc(src.slice(last, m.index));
      let cls = "";
      if (m[1]) cls = "hl-com";
      else if (m[2]) cls = "hl-str";
      else if (m[3]) cls = "hl-num";
      else if (m[4]) cls = "hl-dec";
      else if (m[5]) {
        const w = m[5];
        if (prevWord === "def") cls = "hl-def";
        else if (prevWord === "class") cls = "hl-cls";
        else if (PY_KW.has(w)) cls = "hl-kw";
        else if (PY_CONST.has(w)) cls = "hl-const";
        else if (PY_BUILTIN.has(w)) cls = "hl-bi";
      } else if (m[6]) cls = "hl-op";
      prevWord = m[5] || "";
      out += cls ? '<span class="' + cls + '">' + esc(m[0]) + "</span>" : esc(m[0]);
      last = TOKEN.lastIndex;
    }
    return out + esc(src.slice(last)) + "\n";   // \n ท้ายสุด: บรรทัดว่างบรรทัดสุดท้ายสูงเท่า textarea
  }

  window.cqHighlightPy = highlightPy;
})();
