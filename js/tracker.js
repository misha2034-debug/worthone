/* =========================================================
   tracker.js — מעקב חודשי, גרף צמיחה והורדת סיכום (תמונה / PDF)
   משותף לעברית ולאנגלית: השפה נקבעת לפי <html lang>.
   הכל רץ בדפדפן בלבד. ההיסטוריה נשמרת ב-localStorage ולא נשלחת לשום שרת.
   מקבל את המצב העדכני מהמחשבון (tool.js) דרך האירוע "wo:update".
   ========================================================= */
(function () {
  const panel = document.getElementById("tracker");
  if (!panel) return;

  const LANG = document.documentElement.lang === "en" ? "en" : "he";
  const RTL = LANG === "he";
  const LOCALE = RTL ? "he-IL" : "en-US";
  const KEY = "worthone_history_" + LANG;

  /* ---------- טקסטים בשתי השפות ---------- */
  const T = {
    he: {
      save: "שמירת החודש",
      update: "עדכון החודש",
      saved: "✓ נשמר",
      needData: "הזינו סכומים במחשבון למעלה, ואז שמרו את החודש.",
      empty: "עדיין אין היסטוריה. שמרו את החודש הנוכחי, וזו תהיה נקודת ההתחלה שלכם.",
      one: (m) => `נקודת ההתחלה נשמרה (${m}). חזרו בחודש הבא, עדכנו את הסכומים ושמרו שוב, וכאן יופיע גרף הצמיחה שלכם.`,
      stale: (m) => `העדכון האחרון היה ב${m}. עדכנו את הסכומים במחשבון ושמרו את החודש כדי להמשיך את הגרף.`,
      statPrev: "שינוי מהחודש הקודם",
      statAll: (m) => `שינוי מאז ${m}`,
      statAvg: "ממוצע לחודש",
      history: "היסטוריה",
      del: "מחיקה",
      confirmDel: (m) => `למחוק את תמונת המצב של ${m}?`,
      clearAll: "מחיקת כל ההיסטוריה",
      confirmClear: "למחוק את כל ההיסטוריה? אי אפשר לבטל את הפעולה.",
      chartAria: "גרף ההון העצמי לאורך זמן",
      // סיכום להורדה
      title: "ההון העצמי שלי",
      assets: "נכסים",
      growth: "צמיחה לאורך זמן",
      since: (m) => `מאז ${m}`,
      footer: "נוצר במחשבון של WorthOne · worthone.vercel.app",
      busy: "מכין…",
      noExport: "הזינו סכומים במחשבון כדי ליצור סיכום.",
    },
    en: {
      save: "Save this month",
      update: "Update this month",
      saved: "✓ Saved",
      needData: "Enter amounts in the calculator above, then save the month.",
      empty: "No history yet. Save the current month and it becomes your starting point.",
      one: (m) => `Starting point saved (${m}). Come back next month, update your amounts and save again, and your growth chart will appear here.`,
      stale: (m) => `Your last update was in ${m}. Update the amounts in the calculator and save this month to continue the chart.`,
      statPrev: "Change from last month",
      statAll: (m) => `Change since ${m}`,
      statAvg: "Monthly average",
      history: "History",
      del: "Delete",
      confirmDel: (m) => `Delete the snapshot for ${m}?`,
      clearAll: "Delete all history",
      confirmClear: "Delete all history? This can't be undone.",
      chartAria: "Net worth over time chart",
      title: "My net worth",
      assets: "assets",
      growth: "Growth over time",
      since: (m) => `since ${m}`,
      footer: "Made with the WorthOne calculator · worthone.vercel.app",
      busy: "Preparing…",
      noExport: "Enter amounts in the calculator to create a summary.",
    },
  }[LANG];

  /* ---------- עזרים ---------- */
  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, "0");
  const now = new Date();
  const NOW_M = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const mIndex = (m) => { const [y, mo] = m.split("-").map(Number); return y * 12 + (mo - 1); };
  const mDate = (m) => { const [y, mo] = m.split("-").map(Number); return new Date(y, mo - 1, 1); };
  const mLong = (m) => mDate(m).toLocaleDateString(LOCALE, { month: "long", year: "numeric" });
  const mShort = (m) => mDate(m).toLocaleDateString(LOCALE, { month: "short", year: "2-digit" });

  const money = (n) => (n < 0 ? "-" : "") + "₪" + Math.abs(Math.round(n)).toLocaleString("en-US");
  const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + "₪" + Math.abs(Math.round(n)).toLocaleString("en-US");
  const compactFmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
  const compact = (n) => (n < 0 ? "-" : "") + "₪" + compactFmt.format(Math.abs(n));
  const pct = (diff, base) => (base ? ((diff / Math.abs(base)) * 100).toFixed(1) + "%" : "");
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const tone = (n) => (n > 0 ? "up" : n < 0 ? "down" : "flat");

  /* ---------- שמירה וטעינה ---------- */
  function load() {
    try {
      const a = JSON.parse(localStorage.getItem(KEY) || "[]");
      if (!Array.isArray(a)) return [];
      return a.filter((s) => s && /^\d{4}-\d{2}$/.test(s.m) && isFinite(s.total));
    } catch (e) { return []; }
  }
  function store() { try { localStorage.setItem(KEY, JSON.stringify(history)); } catch (e) {} }

  let history = load().sort((a, b) => mIndex(a.m) - mIndex(b.m));
  let state = window.woState || { total: 0, items: [] };

  /* ---------- בחירת חודש: 36 החודשים האחרונים ---------- */
  const sel = $("snap-month");
  const saveBtn = $("save-snapshot");
  function fillMonths() {
    const keep = sel.value || NOW_M;
    const saved = new Set(history.map((s) => s.m));
    let html = "";
    for (let i = 0; i < 36; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const m = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
      html += `<option value="${m}">${mLong(m)}${saved.has(m) ? " ✓" : ""}</option>`;
    }
    sel.innerHTML = html;
    sel.value = keep;
    syncSaveLabel();
  }
  function syncSaveLabel() {
    if (saveBtn.dataset.flash) return;
    saveBtn.textContent = history.some((s) => s.m === sel.value) ? T.update : T.save;
  }

  /* ---------- הודעה קצרה (תזכורת / שגיאה) ---------- */
  const nudge = $("tracker-nudge");
  function setNudge(text, kind) {
    nudge.hidden = !text;
    nudge.textContent = text || "";
    nudge.className = "tracker-nudge" + (kind ? " " + kind : "");
  }
  function defaultNudge() {
    const last = history[history.length - 1];
    if (last && mIndex(last.m) < mIndex(NOW_M)) setNudge(T.stale(mLong(last.m)));
    else setNudge("");
  }

  /* ---------- שמירת תמונת מצב ---------- */
  function saveSnapshot() {
    if (!state.items.length && !state.total) { setNudge(T.needData, "warn"); return; }
    const m = sel.value;
    const snap = {
      m,
      total: Math.round(state.total * 100) / 100,
      items: state.items.map((i) => ({ n: i.name, v: i.value })),
      t: Date.now(),
    };
    history = history.filter((s) => s.m !== m).concat(snap).sort((a, b) => mIndex(a.m) - mIndex(b.m));
    store();
    saveBtn.dataset.flash = "1";
    saveBtn.textContent = T.saved;
    saveBtn.classList.add("is-saved");
    setTimeout(() => { delete saveBtn.dataset.flash; saveBtn.classList.remove("is-saved"); syncSaveLabel(); }, 1600);
    renderAll(true);
  }

  /* ---------- כרטיסי נתונים (עם מספרים רצים) ---------- */
  function renderStats() {
    const box = $("tracker-stats");
    if (history.length < 2) {
      box.innerHTML = `<p class="tracker-empty">${history.length ? T.one(mLong(history[0].m)) : T.empty}</p>`;
      return;
    }
    const first = history[0], last = history[history.length - 1], prev = history[history.length - 2];
    const dPrev = last.total - prev.total;
    const dAll = last.total - first.total;
    const months = Math.max(1, mIndex(last.m) - mIndex(first.m));
    const avg = dAll / months;
    const tiles = [
      { label: T.statPrev, v: dPrev, sub: pct(dPrev, prev.total) },
      { label: T.statAll(mLong(first.m)), v: dAll, sub: pct(dAll, first.total) },
      { label: T.statAvg, v: avg, sub: "" },
    ];
    box.innerHTML = tiles.map((t) => `
      <div class="t-stat ${tone(t.v)}">
        <div class="t-stat-label">${t.label}</div>
        <div class="t-stat-val" data-v="${t.v}">${signed(0)}</div>
        ${t.sub ? `<div class="t-stat-sub">${t.v > 0 ? "▲" : t.v < 0 ? "▼" : ""} ${t.sub}</div>` : ""}
      </div>`).join("");
    box.querySelectorAll(".t-stat-val").forEach((el) => {
      const v = Number(el.dataset.v);
      if (window.woCountUp) window.woCountUp(el, v, signed); else el.textContent = signed(v);
    });
  }

  /* ---------- גרף הצמיחה (SVG שמותאם לרוחב בפועל) ---------- */
  function renderChart(animate) {
    const box = $("history-chart");
    // גרף מוצג רק משתי תמונות מצב ומעלה (עם נקודה אחת אין קו להראות)
    if (history.length < 2) { box.innerHTML = ""; box.hidden = true; return; }
    box.hidden = false;
    const W = Math.max(280, Math.round(box.clientWidth || 600));
    const H = W < 520 ? 210 : 250;
    const x0 = 58, x1 = W - 22, y0 = 22, y1 = H - 34;

    const vals = history.map((s) => s.total);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const span = hi - lo;
    const padV = span ? span * 0.12 : Math.max(Math.abs(hi) * 0.1, 1000);
    lo -= padV; hi += padV;
    // מעגלים את קצוות הציר למספרים "עגולים" (למשל ₪200K, ₪225K, ₪250K)
    const raw = (hi - lo) / 3, p10 = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p10;
    const tick = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p10;
    lo = Math.floor(lo / tick) * tick; hi = Math.ceil(hi / tick) * tick;
    const nTicks = Math.round((hi - lo) / tick);
    const iMin = mIndex(history[0].m), iMax = mIndex(history[history.length - 1].m);
    const X = (m) => (iMax === iMin ? (x0 + x1) / 2 : x0 + ((mIndex(m) - iMin) / (iMax - iMin)) * (x1 - x0));
    const Y = (v) => y1 - ((v - lo) / (hi - lo)) * (y1 - y0);
    const pts = history.map((s) => ({ x: X(s.m), y: Y(s.total), s }));

    // קווי רשת + תוויות ציר Y
    let grid = "";
    for (let k = 0; k <= nTicks; k++) {
      const v = lo + tick * k, y = Y(v);
      grid += `<line x1="${x0}" x2="${x1}" y1="${y}" y2="${y}" class="hc-grid"/>` +
              `<text x="${x0 - 10}" y="${y + 4}" class="hc-ylab" text-anchor="end">${compact(v)}</text>`;
    }
    // תוויות ציר X (מדלגים אם יש הרבה נקודות)
    const stepX = Math.ceil(pts.length / (W < 520 ? 4 : 7));
    const xl = pts.map((p, i) => (i % stepX === 0 || i === pts.length - 1)
      ? `<text x="${p.x}" y="${H - 10}" class="hc-xlab" text-anchor="middle">${mShort(p.s.m)}</text>` : "").join("");

    const line = pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const area = pts.length > 1 ? `${line} L${pts[pts.length - 1].x.toFixed(1)},${y1} L${pts[0].x.toFixed(1)},${y1} Z` : "";
    const dots = pts.map((p, i) => `<circle cx="${p.x}" cy="${p.y}" r="${i === pts.length - 1 ? 5.5 : 4}" class="hc-dot${i === pts.length - 1 ? " last" : ""}"/>`).join("");

    box.innerHTML = `
      <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${T.chartAria}" class="${animate ? "hc-anim" : ""}">
        <defs>
          <linearGradient id="hcArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#5B8CFF" stop-opacity="0.32"/><stop offset="1" stop-color="#5B8CFF" stop-opacity="0"/>
          </linearGradient>
          <linearGradient id="hcLine" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stop-color="#5B8CFF"/><stop offset="1" stop-color="#3DDBC7"/>
          </linearGradient>
        </defs>
        ${grid}
        ${area ? `<path d="${area}" fill="url(#hcArea)" class="hc-area"/>` : ""}
        ${pts.length > 1 ? `<path d="${line}" pathLength="1" class="hc-line" stroke="url(#hcLine)"/>` : ""}
        <line class="hc-guide" x1="0" x2="0" y1="${y0}" y2="${y1}" visibility="hidden"/>
        ${dots}
        ${xl}
      </svg>
      <div class="hc-tip" hidden></div>`;

    // תיבת מידע בריחוף/מגע: הנקודה הקרובה ביותר לסמן
    const svg = box.querySelector("svg"), tip = box.querySelector(".hc-tip"), guide = box.querySelector(".hc-guide");
    const show = (e) => {
      const r = svg.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * W;
      let best = pts[0];
      pts.forEach((p) => { if (Math.abs(p.x - px) < Math.abs(best.x - px)) best = p; });
      const i = pts.indexOf(best);
      const d = i ? best.s.total - pts[i - 1].s.total : null;
      tip.innerHTML = `<b>${mLong(best.s.m)}</b><span class="hc-tip-v">${money(best.s.total)}</span>` +
        (d !== null ? `<span class="hc-tip-d ${tone(d)}">${signed(d)}</span>` : "");
      tip.hidden = false;
      const left = Math.min(Math.max(best.x, 70), W - 70);
      tip.style.left = left + "px";
      tip.style.top = Math.max(best.y - 12, 0) + "px";
      guide.setAttribute("x1", best.x); guide.setAttribute("x2", best.x);
      guide.setAttribute("visibility", "visible");
    };
    svg.addEventListener("pointermove", show);
    svg.addEventListener("pointerdown", show);
    svg.addEventListener("pointerleave", () => { tip.hidden = true; guide.setAttribute("visibility", "hidden"); });
  }

  /* ---------- רשימת ההיסטוריה ---------- */
  function renderList() {
    const box = $("history-list");
    if (!history.length) { box.innerHTML = ""; return; }
    const rows = history.map((s, i) => {
      const d = i ? s.total - history[i - 1].total : null;
      return `<div class="h-row">
        <span class="h-month">${mLong(s.m)}</span>
        <span class="h-total">${money(s.total)}</span>
        <span class="h-delta ${d === null ? "flat" : tone(d)}">${d === null ? "—" : signed(d)}</span>
        <button type="button" class="h-del" data-m="${s.m}" title="${T.del}" aria-label="${T.del} ${mLong(s.m)}">×</button>
      </div>`;
    }).reverse().join("");
    box.innerHTML = `<h3 class="h-title">${T.history}</h3>${rows}
      <button type="button" class="btn-reset h-clear">${T.clearAll}</button>`;
    box.querySelectorAll(".h-del").forEach((b) => b.addEventListener("click", () => {
      if (!confirm(T.confirmDel(mLong(b.dataset.m)))) return;
      history = history.filter((s) => s.m !== b.dataset.m);
      store(); renderAll(false);
    }));
    box.querySelector(".h-clear").addEventListener("click", () => {
      if (!confirm(T.confirmClear)) return;
      history = []; store(); renderAll(false);
    });
  }

  function renderAll(animate) {
    fillMonths();
    defaultNudge();
    renderStats();
    renderChart(animate);
    renderList();
  }

  /* =========================================================
     סיכום להורדה: ציור כרטיס על Canvas → PNG, או הדפסה כ-PDF
     ========================================================= */
  const C = { bg: "#090B10", ink: "#F2F4F8", text: "#B9C0CC", muted: "#7C8494", line: "rgba(255,255,255,0.08)",
              accent: "#5B8CFF", accent2: "#3DDBC7", good: "#4ADE80", bad: "#F87171" };
  const SANS = "Rubik, Heebo, 'Segoe UI', Arial, sans-serif";
  const MONO = "'IBM Plex Mono', Consolas, monospace";

  // כתיבת טקסט עם כיוון נכון (עברית מימין לשמאל, מספרים תמיד משמאל לימין)
  function txt(ctx, s, x, y, font, color, align, dir) {
    ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align;
    ctx.direction = dir || (RTL ? "rtl" : "ltr");
    ctx.fillText(s, x, y);
  }
  // קיצור טקסט ארוך מדי עם "…"
  function fit(ctx, s, font, max) {
    ctx.font = font;
    if (ctx.measureText(s).width <= max) return s;
    while (s.length > 1 && ctx.measureText(s + "…").width > max) s = s.slice(0, -1);
    return s + "…";
  }
  function rrect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  async function renderSummary() {
    const items = state.items.slice().sort((a, b) => b.value - a.value);
    const posTotal = items.reduce((s, i) => s + i.value, 0);
    try {
      await Promise.all([
        document.fonts.load(`600 64px Rubik`), document.fonts.load(`400 30px Rubik`),
        document.fonts.load(`500 26px "IBM Plex Mono"`),
      ]);
    } catch (e) { /* ממשיכים עם גופן חלופי */ }

    const W = 1080, P = 84;
    const hasHist = history.length >= 2;
    const rowH = 64;
    // פריסה: מחשבים מראש את מיקום כל חלק, ומזה את גובה התמונה
    const yBrand = 128, yLabel = 290, yTotal = 410, R = 150, cy = yTotal + 250;
    const yLegend = cy + R + 110, yAfterLegend = yLegend + items.length * rowH - 20;
    const yHist = yAfterLegend + 20, yFooter = (hasHist ? yHist + 72 + 270 + 120 : yAfterLegend + 90);
    const H = yFooter + 80;
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d");
    const startX = RTL ? W - P : P, endX = RTL ? P : W - P;
    const startAl = RTL ? "right" : "left", endAl = RTL ? "left" : "right";

    // רקע: כהה עם זוהר עדין ורשת דקה, כמו באתר
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
    let g = ctx.createRadialGradient(W * 0.5, 0, 0, W * 0.5, 0, W * 0.85);
    g.addColorStop(0, "rgba(91,140,255,0.20)"); g.addColorStop(1, "rgba(91,140,255,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    g = ctx.createRadialGradient(W, H, 0, W, H, W * 0.7);
    g.addColorStop(0, "rgba(61,219,199,0.09)"); g.addColorStop(1, "rgba(61,219,199,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(255,255,255,0.025)"; ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 54) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); ctx.stroke(); }
    for (let y = 0; y < H; y += 54) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke(); }
    rrect(ctx, 28, 28, W - 56, H - 56, 36); ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.stroke();

    // לוגו (סימן + WorthOne) בצד ההתחלה, תאריך בצד השני
    let y = yBrand;
    ctx.font = `600 40px ${SANS}`; ctx.direction = "ltr";
    const wW = ctx.measureText("Worth").width, oW = ctx.measureText("One").width;
    const brandW = 44 + 16 + wW + oW;
    const bx = RTL ? W - P - brandW : P;
    const grad = ctx.createLinearGradient(bx, y - 40, bx + 44, y + 4);
    grad.addColorStop(0, C.accent); grad.addColorStop(1, C.accent2);
    rrect(ctx, bx + 5, y - 37, 34, 34, 9); ctx.strokeStyle = grad; ctx.lineWidth = 10; ctx.stroke();
    txt(ctx, "Worth", bx + 60, y, `600 40px ${SANS}`, C.ink, "left", "ltr");
    txt(ctx, "One", bx + 60 + wW, y, `600 40px ${SANS}`, C.accent, "left", "ltr");
    const today = now.toLocaleDateString(LOCALE, { day: "numeric", month: "long", year: "numeric" });
    txt(ctx, today, endX, y - 4, `400 28px ${SANS}`, C.muted, endAl);

    // הכותרת והסכום הגדול
    y = yLabel;
    txt(ctx, T.title, W / 2, y, `500 32px ${SANS}`, C.text, "center");
    y = yTotal;
    const totalStr = money(state.total);
    ctx.font = `600 112px ${SANS}`;
    const tw = ctx.measureText(totalStr).width;
    g = ctx.createLinearGradient(W / 2 - tw / 2, 0, W / 2 + tw / 2, 0);
    g.addColorStop(0, C.accent); g.addColorStop(1, C.accent2);
    txt(ctx, totalStr, W / 2, y, `600 112px ${SANS}`, g, "center", "ltr");

    // גרף טבעת
    ctx.lineWidth = 56; ctx.lineCap = "butt";
    ctx.beginPath(); ctx.arc(W / 2, cy, R, 0, Math.PI * 2); ctx.strokeStyle = "rgba(255,255,255,0.05)"; ctx.stroke();
    let a = -Math.PI / 2;
    const gap = items.length > 1 ? 0.014 : 0;
    items.forEach((it) => {
      const sweep = (it.value / posTotal) * Math.PI * 2;
      ctx.beginPath(); ctx.arc(W / 2, cy, R, a + gap, a + sweep - gap);
      ctx.strokeStyle = it.color; ctx.stroke();
      a += sweep;
    });
    txt(ctx, String(items.length), W / 2, cy + 8, `600 64px ${SANS}`, C.ink, "center", "ltr");
    txt(ctx, T.assets, W / 2, cy + 48, `400 24px ${SANS}`, C.muted, "center");

    // מקרא: שם הנכס בצד ההתחלה, סכום ואחוז בצד השני
    y = yLegend;
    items.forEach((it, i) => {
      const ry = y + i * rowH;
      if (i) { ctx.fillStyle = C.line; ctx.fillRect(P, ry - rowH + 18, W - 2 * P, 2); }
      ctx.fillStyle = it.color; rrect(ctx, RTL ? startX - 18 : startX, ry - 22, 18, 18, 5); ctx.fill();
      const val = `${money(it.value)} · ${((it.value / posTotal) * 100).toFixed(1)}%`;
      ctx.font = `500 26px ${MONO}`;
      const vw = ctx.measureText(val).width;
      const nameFont = `400 30px ${SANS}`;
      const name = fit(ctx, it.name, nameFont, W - 2 * P - vw - 70);
      txt(ctx, name, RTL ? startX - 34 : startX + 34, ry - 4, nameFont, C.text, startAl);
      txt(ctx, val, endX, ry - 5, `500 26px ${MONO}`, C.ink, endAl, "ltr");
    });
    y = yHist;

    // גרף צמיחה (אם יש לפחות שתי תמונות מצב)
    if (hasHist) {
      ctx.fillStyle = C.line; ctx.fillRect(P, y, W - 2 * P, 2);
      y += 72;
      txt(ctx, T.growth, startX, y, `500 32px ${SANS}`, C.ink, startAl);
      const first = history[0], last = history[history.length - 1];
      const d = last.total - first.total;
      const dStr = `${signed(d)} ${pct(d, first.total) ? "(" + pct(d, first.total) + ")" : ""}`.trim();
      txt(ctx, dStr, endX, y, `500 28px ${MONO}`, d >= 0 ? C.good : C.bad, endAl, "ltr");
      txt(ctx, T.since(mLong(first.m)), endX, y + 36, `400 22px ${SANS}`, C.muted, endAl);
      const top = y + 70, bot = y + 270, l = P + 10, r = W - P - 10;
      const vals = history.map((s) => s.total);
      let lo = Math.min(...vals), hi = Math.max(...vals);
      const sp = hi - lo || Math.max(Math.abs(hi) * 0.1, 1000);
      lo -= sp * 0.12; hi += sp * 0.12;
      const i0 = mIndex(first.m), i1 = mIndex(last.m);
      const pts = history.map((s) => [l + ((mIndex(s.m) - i0) / (i1 - i0)) * (r - l), bot - ((s.total - lo) / (hi - lo)) * (bot - top)]);
      g = ctx.createLinearGradient(0, top, 0, bot);
      g.addColorStop(0, "rgba(91,140,255,0.30)"); g.addColorStop(1, "rgba(91,140,255,0)");
      ctx.beginPath(); pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.lineTo(pts[pts.length - 1][0], bot); ctx.lineTo(pts[0][0], bot); ctx.closePath();
      ctx.fillStyle = g; ctx.fill();
      g = ctx.createLinearGradient(l, 0, r, 0); g.addColorStop(0, C.accent); g.addColorStop(1, C.accent2);
      ctx.beginPath(); pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.strokeStyle = g; ctx.lineWidth = 5; ctx.lineJoin = "round"; ctx.lineCap = "round"; ctx.stroke();
      pts.forEach(([px, py], i) => {
        const lastPt = i === pts.length - 1;
        ctx.beginPath(); ctx.arc(px, py, lastPt ? 10 : 6, 0, Math.PI * 2);
        ctx.fillStyle = lastPt ? C.accent2 : C.bg; ctx.fill();
        if (!lastPt) { ctx.lineWidth = 3; ctx.strokeStyle = C.accent; ctx.stroke(); }
      });
      txt(ctx, mShort(first.m), l, bot + 44, `400 22px ${SANS}`, C.muted, "left");
      txt(ctx, mShort(last.m), r, bot + 44, `400 22px ${SANS}`, C.muted, "right");
      y = bot + 60;
    }

    // שורת סיום
    txt(ctx, T.footer, W / 2, yFooter, `400 22px ${SANS}`, C.muted, "center");
    return cv;
  }

  const pngBtn = $("export-png"), pdfBtn = $("export-pdf");
  async function withBusy(btn, fn) {
    if (!state.items.length) { alert(T.noExport); return; }
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = T.busy;
    try { await fn(); } finally { btn.textContent = label; btn.disabled = !state.items.length; }
  }

  // הורדה כתמונה. בטלפון: חלון השיתוף של המכשיר (שמירה לגלריה, וואטסאפ...)
  async function exportPng() {
    const cv = await renderSummary();
    const blob = await new Promise((res) => cv.toBlob(res, "image/png"));
    const name = `WorthOne-${NOW_M}.png`;
    const file = new File([blob], name, { type: "image/png" });
    const touch = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: "WorthOne" }); return; }
      catch (e) { if (e && e.name === "AbortError") return; }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // שמירה כ-PDF: מציגים רק את כרטיס הסיכום ופותחים את חלון ההדפסה ("שמירה כ-PDF")
  async function exportPdf() {
    const cv = await renderSummary();
    let sheet = document.getElementById("wo-print-sheet");
    if (!sheet) { sheet = document.createElement("div"); sheet.id = "wo-print-sheet"; document.body.appendChild(sheet); }
    sheet.innerHTML = `<img alt="${esc(T.title)}">`;
    const img = sheet.querySelector("img");
    img.src = cv.toDataURL("image/png");
    try { await img.decode(); } catch (e) {}
    const oldTitle = document.title;
    document.title = `WorthOne-${NOW_M}`; // שם הקובץ המוצע
    document.body.classList.add("wo-printing");
    const done = () => {
      document.body.classList.remove("wo-printing");
      document.title = oldTitle;
      window.removeEventListener("afterprint", done);
    };
    window.addEventListener("afterprint", done);
    window.print();
  }

  /* ---------- חיבור הכל ---------- */
  window.addEventListener("wo:update", (e) => {
    state = e.detail;
    const off = !state.items.length;
    if (pngBtn) pngBtn.disabled = off;
    if (pdfBtn) pdfBtn.disabled = off;
  });
  sel.addEventListener("change", syncSaveLabel);
  saveBtn.addEventListener("click", saveSnapshot);
  if (pngBtn) pngBtn.addEventListener("click", () => withBusy(pngBtn, exportPng));
  if (pdfBtn) pdfBtn.addEventListener("click", () => withBusy(pdfBtn, exportPdf));

  let rt;
  window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => renderChart(false), 150); });

  document.addEventListener("DOMContentLoaded", () => renderAll(true));
})();
