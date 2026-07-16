/* Money is Water — whole-market capital-flow map.
   Collapsible force-directed hierarchy: starts as a single liquidity core; click a
   node to bloom its children, click again to collapse. Nodes repel + collide (never
   overlap) and float. Particle direction is bound to flow sign (inflow green
   parent→child / outflow red child→parent). Bilingual (EN default). */
(function () {
  "use strict";

  // ---------------- i18n ----------------
  var I18N = {
    en: { brand_sub: "whole-market capital currents", pulse: "Market Pulse", leader: "Top Sector",
      laggard: "Weak Sector", stable: "Stablecoin Pool", fg: "Fear & Greed", dom: "BTC Dominance",
      inflow_top: "Capital Inflow · Top", outflow_top: "Capital Outflow · Top",
      legend_in: "inflow", legend_out: "outflow", legend_dark: "institutional dark flow",
      hint: "Click a node to expand / collapse · drag to fling · scroll to zoom",
      zoom: "zoom", updated: "updated", core: "Liquidity", asset_class: "asset class",
      net_in: "net inflow", net_out: "net outflow", assets: "assets", loading: "loading…",
      flow_in: "inflow ", flow_out: "outflow ", inst: "institutional flow", dark: "dark pool", short: "short" },
    zh: { brand_sub: "全市场资金流向", pulse: "全市场脉搏", leader: "领涨板块",
      laggard: "领跌板块", stable: "稳定币水位", fg: "恐惧贪婪", dom: "BTC 主导度",
      inflow_top: "资金流入 · 全市场 Top", outflow_top: "资金流出 · 全市场 Top",
      legend_in: "资金流入", legend_out: "资金流出", legend_dark: "机构暗流",
      hint: "点击节点展开 / 收拢 · 拖拽漂浮 · 滚轮缩放",
      zoom: "缩放", updated: "更新", core: "流动性", asset_class: "资产大类",
      net_in: "净流入", net_out: "净流出", assets: "个资产", loading: "加载中…",
      flow_in: "资金流入 ", flow_out: "资金流出 ", inst: "机构暗流", dark: "暗池", short: "做空" }
  };
  var LANG = "en";
  function t(k) { return (I18N[LANG] && I18N[LANG][k]) || I18N.en[k] || k; }
  function nm(o) { return (LANG === "zh" && o && o.label_cn) ? o.label_cn : (o ? o.label : ""); }
  function clsName(n) { return (LANG === "zh" && n.cls_cn) ? n.cls_cn : n.cls; }
  function grpName(n) { return (LANG === "zh" && n.grp_cn) ? n.grp_cn : n.grp; }
  function applyLang() {
    document.documentElement.lang = LANG;
    [].forEach.call(document.querySelectorAll("[data-i18n]"), function (el) { el.textContent = t(el.getAttribute("data-i18n")); });
    if (DATA) renderHUD(DATA);
  }

  var WINDOW = "1h", DATA = null, lastOk = 0, T = 0;
  var EXPANDED = {}, POS = {}, NODEMAP = {}, TREE = null;
  var autoFit = true, bloomed = false, grabbed = null;

  var cv = document.getElementById("flow"), ctx = cv.getContext("2d");
  var W = 0, H = 0, DPR = Math.min(2, window.devicePixelRatio || 1);
  var view = { scale: 1, x: 0, y: 0 }, target = { scale: 1, x: 0, y: 0 };

  var DRAW = [30, 22, 15, 9];        // node radius by depth
  var COLL = [66, 60, 54, 40];       // collision radius (spacing incl. labels)
  var LINK = [0, 236, 156, 104];     // spring rest length parent→child

  function sprite(rgb) {
    var s = 64, c = document.createElement("canvas"); c.width = c.height = s;
    var g = c.getContext("2d"), rg = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    rg.addColorStop(0, "rgba(" + rgb + ",1)"); rg.addColorStop(.25, "rgba(" + rgb + ",.55)");
    rg.addColorStop(.6, "rgba(" + rgb + ",.12)"); rg.addColorStop(1, "rgba(" + rgb + ",0)");
    g.fillStyle = rg; g.fillRect(0, 0, s, s); return c;
  }
  var SP_IN = sprite("62,230,160"), SP_OUT = sprite("255,93,108"), SP_CORE = sprite("240,255,250");

  function resize() { W = window.innerWidth; H = window.innerHeight; cv.width = W * DPR; cv.height = H * DPR; ctx.setTransform(DPR, 0, 0, DPR, 0, 0); }
  window.addEventListener("resize", resize); resize();
  function sx(wx) { return W / 2 + (wx - view.x) * view.scale; }
  function sy(wy) { return H / 2 + (wy - view.y) * view.scale; }
  function worldAt(mx, my) { return { x: (mx - W / 2) / view.scale + view.x, y: (my - H / 2) / view.scale + view.y }; }
  function sgn(v) { return v > 0 ? 1 : v < 0 ? -1 : 0; }

  // ---------------- tree ----------------
  function buildTree(data) {
    NODEMAP = {};
    TREE = { id: "root", label: "Liquidity", label_cn: "流动性", hue: 195, depth: 0, flow: 0, dir: 0, mag: 1,
      children: [], x: 0, y: 0, vx: 0, vy: 0, fixed: true, seed: 0 };
    NODEMAP.root = TREE;
    (data.classes || []).forEach(function (c) {
      var cn = mknode(c, 1, TREE); TREE.children.push(cn);
      (c.children || []).forEach(function (s) {
        var sn = mknode(s, 2, cn); cn.children.push(sn);
        (s.children || []).forEach(function (g) { sn.children.push(mknode(g, 3, sn)); });
      });
    });
  }
  function mknode(d, depth, parent) {
    var n = { id: d.id, label: d.label, label_cn: d.label_cn, hue: d.hue != null ? d.hue : parent.hue, depth: depth,
      flow: d.flow, dir: sgn(d.flow), mag: d.mag || 0, disp: d.disp, chg: d.chg, net: d.net, dark: d.dark, short: d.short,
      cls: depth === 1 ? d.label : parent.cls, cls_cn: depth === 1 ? d.label_cn : parent.cls_cn,
      grp: depth === 3 ? parent.label : null, grp_cn: depth === 3 ? parent.label_cn : null,
      parent: parent, children: [], seed: Math.random() * 6.283 };
    NODEMAP[n.id] = n;
    var p = POS[n.id];
    if (p) { n.x = p.x; n.y = p.y; n.vx = p.vx; n.vy = p.vy; }
    else { var a = Math.random() * 6.283, r = depth === 1 ? 44 : 26; n.x = (parent.x || 0) + Math.cos(a) * r; n.y = (parent.y || 0) + Math.sin(a) * r; n.vx = n.vy = 0; }
    return n;
  }
  function visible() { var out = []; (function rec(n) { out.push(n); if (EXPANDED[n.id]) n.children.forEach(rec); })(TREE); return out; }
  function savePos() { for (var id in NODEMAP) { var n = NODEMAP[id]; POS[id] = { x: n.x, y: n.y, vx: n.vx, vy: n.vy }; } }
  function movable(n) { return !n.fixed && n !== grabbed; }

  // ---------------- physics ----------------
  function physics(V) {
    for (var i = 0; i < V.length; i++) { var n = V[i]; if (n.fixed || n === grabbed) continue;
      n.vx += (0 - n.x) * 0.0010; n.vy += (0 - n.y) * 0.0010;
      n.vx += Math.cos(T * 0.7 + n.seed) * 0.035; n.vy += Math.sin(T * 0.62 + n.seed) * 0.035; }
    for (i = 0; i < V.length; i++) for (var j = i + 1; j < V.length; j++) {
      var a = V[i], b = V[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) || .01, ux = dx / d, uy = dy / d;
      var f = Math.min(8, 2600 / (d * d));
      if (movable(a)) { a.vx -= ux * f; a.vy -= uy * f; } if (movable(b)) { b.vx += ux * f; b.vy += uy * f; }
      var min = COLL[a.depth] + COLL[b.depth];
      if (d < min) { var push = (min - d) / 2; if (movable(a)) { a.x -= ux * push; a.y -= uy * push; } if (movable(b)) { b.x += ux * push; b.y += uy * push; } }
    }
    V.forEach(function (n) { if (n.depth === 0) return; var p = n.parent, dx = n.x - p.x, dy = n.y - p.y, d = Math.hypot(dx, dy) || 1;
      var f = (d - LINK[n.depth]) * 0.045, ux = dx / d, uy = dy / d;
      if (movable(n)) { n.vx -= ux * f; n.vy -= uy * f; } if (movable(p)) { p.vx += ux * f; p.vy += uy * f; } });
    V.forEach(function (n) { if (n.fixed) { n.x = 0; n.y = 0; n.vx = n.vy = 0; return; } if (n === grabbed) return;
      n.vx *= 0.82; n.vy *= 0.82; var s = Math.hypot(n.vx, n.vy); if (s > 9) { n.vx *= 9 / s; n.vy *= 9 / s; } n.x += n.vx; n.y += n.vy; });
  }

  // fit visible set into the free area BETWEEN the side panels (no dead space / no overlap with HUD)
  function fitView(V) {
    var PADL = 196, PADR = 292, PADT = 94, PADB = 66;
    var aw = Math.max(220, W - PADL - PADR), ah = Math.max(220, H - PADT - PADB);
    var acx = (PADL + (W - PADR)) / 2, acy = (PADT + (H - PADB)) / 2;
    if (V.length < 2) { target.scale = 1.25; target.x = -(acx - W / 2) / 1.25; target.y = -(acy - H / 2) / 1.25; return; }
    var a = 1e9, b = -1e9, c = 1e9, e = -1e9;
    V.forEach(function (n) { a = Math.min(a, n.x - COLL[n.depth]); b = Math.max(b, n.x + COLL[n.depth]); c = Math.min(c, n.y - COLL[n.depth]); e = Math.max(e, n.y + COLL[n.depth]); });
    var s = Math.min(aw / (b - a), ah / (e - c)) * 0.94; s = Math.max(0.3, Math.min(1.7, s));
    target.scale = s; target.x = (a + b) / 2 - (acx - W / 2) / s; target.y = (c + e) / 2 - (acy - H / 2) / s;
  }

  // ---------------- particles ----------------
  var P = [], MAX = 1100;
  function spawn(V) {
    for (var i = 0; i < V.length && P.length < MAX; i++) { var n = V[i]; if (n.depth === 0 || n.dir === 0) continue;
      var rate = n.depth === 1 ? (0.5 + 0.5 * n.mag) : n.depth === 2 ? (0.2 + n.mag * 0.8) : (n.mag * 0.7);
      if (Math.random() < rate * 0.5) { var whale = Math.random() < .045;
        P.push({ id: n.id, t: 0, sp: .008 + Math.random() * .013, sz: whale ? 8 + Math.random() * 6 : 2.5 + Math.random() * 4, whale: whale }); } }
  }

  function frame() {
    T += 0.016;
    if (!TREE) { requestAnimationFrame(frame); return; }
    var V = visible();
    physics(V);
    if (autoFit) fitView(V);
    view.scale += (target.scale - view.scale) * 0.08; view.x += (target.x - view.x) * 0.08; view.y += (target.y - view.y) * 0.08;
    $("mZoom").textContent = view.scale.toFixed(1) + "×";

    ctx.globalCompositeOperation = "source-over"; ctx.fillStyle = "rgba(4,6,12,0.26)"; ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = "lighter";
    V.forEach(function (n) { if (n.depth === 0) return; var p = n.parent;
      ctx.beginPath(); ctx.moveTo(sx(p.x), sy(p.y)); ctx.lineTo(sx(n.x), sy(n.y));
      ctx.strokeStyle = n.dir > 0 ? "rgba(62,230,160,.06)" : n.dir < 0 ? "rgba(255,93,108,.06)" : "rgba(120,150,200,.05)";
      ctx.lineWidth = Math.max(.5, n.depth === 1 ? 2.6 : n.depth === 2 ? 1.5 : .9); ctx.stroke(); });

    for (var k = P.length - 1; k >= 0; k--) { var pt = P[k], n = NODEMAP[pt.id];
      if (!n || !EXPANDED[n.parent.id] || !isVis(n)) { P.splice(k, 1); continue; }
      pt.t += pt.sp; if (pt.t >= 1) { P.splice(k, 1); continue; }
      var p = n.parent, from = n.dir > 0 ? p : n, to = n.dir > 0 ? n : p;
      var px = sx(from.x + (to.x - from.x) * pt.t), py = sy(from.y + (to.y - from.y) * pt.t);
      var al = Math.sin(Math.PI * pt.t), sp = n.dir > 0 ? SP_IN : SP_OUT, s = pt.sz * (pt.whale ? 2.5 : 2.1);
      ctx.globalAlpha = .82 * al; ctx.drawImage(sp, px - s, py - s, s * 2, s * 2);
      if (pt.whale) { ctx.globalAlpha = al; ctx.drawImage(SP_CORE, px - pt.sz, py - pt.sz, pt.sz * 2, pt.sz * 2); } }
    ctx.globalAlpha = 1; spawn(V);

    for (var i = 0; i < V.length; i++) { var nd = V[i], px = sx(nd.x), py = sy(nd.y);
      var rr = DRAW[nd.depth] * view.scale * (1 + .4 * (nd.mag || 0)) * (1 + .05 * Math.sin(T * 2 + nd.seed));
      ctx.globalCompositeOperation = "lighter";
      var hg = ctx.createRadialGradient(px, py, 0, px, py, rr * 2.7);
      hg.addColorStop(0, "hsla(" + nd.hue + ",85%,62%," + (.26 + .32 * (nd.mag || 0)) + ")"); hg.addColorStop(1, "hsla(0,0%,0%,0)");
      ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(px, py, rr * 2.7, 0, 7); ctx.fill();
      ctx.globalCompositeOperation = "source-over";
      var cg = ctx.createRadialGradient(px - rr * .3, py - rr * .3, rr * .2, px, py, rr);
      cg.addColorStop(0, nd.depth === 0 ? "hsla(190,70%,55%,1)" : "hsla(" + nd.hue + ",58%,33%,1)"); cg.addColorStop(1, "hsla(220,34%,8%,1)");
      ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(px, py, rr, 0, 7); ctx.fill();
      if (nd.dark != null && nd.dark >= 45) { ctx.setLineDash([3, 3]); ctx.lineWidth = 2; ctx.strokeStyle = "rgba(180,130,255,.9)"; ctx.beginPath(); ctx.arc(px, py, rr + 4, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
      ctx.lineWidth = nd.depth <= 1 ? 2 : 1.4;
      ctx.strokeStyle = nd.dir > 0 ? "rgba(62,230,160,.85)" : nd.dir < 0 ? "rgba(255,93,108,.85)" : "hsla(" + nd.hue + ",70%,60%,.6)";
      ctx.beginPath(); ctx.arc(px, py, rr, 0, 7); ctx.stroke();
      if (nd.children.length && !EXPANDED[nd.id]) { ctx.fillStyle = "rgba(255,255,255,.5)"; ctx.font = "700 " + Math.max(9, rr * .5) + "px -apple-system"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("+", px + rr * .72, py - rr * .72); }
      if (labelOn(nd)) { var fs = nd.depth === 0 ? 15 : nd.depth === 1 ? 14 : nd.depth === 2 ? 12.5 : 11;
        ctx.fillStyle = "#eef5fc"; ctx.font = "700 " + fs + "px -apple-system,sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        if (nd.depth <= 1) ctx.fillText(nm(nd), px, py);
        else { ctx.fillText(nm(nd), px, py - rr - 9);
          if (nd.disp) { ctx.fillStyle = nd.dir > 0 ? "#7cffcf" : nd.dir < 0 ? "#ff8a95" : "#9fb4cc"; ctx.font = "600 10px ui-monospace,monospace"; ctx.fillText(nd.disp, px, py - rr - 9 + fs + 1); } } }
    }
    requestAnimationFrame(frame);
  }
  function isVis(n) { for (var m = n; m; m = m.parent) { if (m.depth === 0) return true; if (!EXPANDED[m.parent.id]) return false; } return true; }
  function labelOn(n) { return n.depth <= 2 || (n.depth === 3 && view.scale > 0.7); }
  requestAnimationFrame(frame);

  function toggle(n) {
    if (!n.children.length) return;
    if (EXPANDED[n.id]) { (function col(m) { m.children.forEach(function (c) { EXPANDED[c.id] = false; col(c); }); })(n); EXPANDED[n.id] = false; }
    else { EXPANDED[n.id] = true; n.children.forEach(function (c) { if (!POS[c.id]) { var a = Math.random() * 6.283; c.x = n.x + Math.cos(a) * 28; c.y = n.y + Math.sin(a) * 28; c.vx = c.vy = 0; } }); }
    autoFit = true;
  }

  // ---------------- formatting + HUD ----------------
  function usd(n) { if (n == null || !isFinite(n)) return "—"; var a = Math.abs(n), s = n < 0 ? "-" : "";
    if (a >= 1e12) return s + "$" + (a / 1e12).toFixed(2) + "T"; if (a >= 1e9) return s + "$" + (a / 1e9).toFixed(1) + "B";
    if (a >= 1e6) return s + "$" + (a / 1e6).toFixed(1) + "M"; if (a >= 1e3) return s + "$" + (a / 1e3).toFixed(0) + "K"; return s + "$" + a.toFixed(0); }
  function $(id) { return document.getElementById(id); }

  function boardRows(list) {
    if (!list || !list.length) return '<div style="color:var(--dim);font-size:11px;padding:6px">' + t("loading") + '</div>';
    var mx = Math.max.apply(null, list.map(function (r) { return r.mag || 0; }).concat([.01]));
    return list.map(function (r) { var cls = r.flow >= 0 ? "in" : "out", w = Math.min(100, (r.mag || 0) / mx * 100);
      var name = (LANG === "zh" && r.label_cn) ? r.label_cn : r.label, tag = (LANG === "zh" && r.cls_cn) ? r.cls_cn : r.cls;
      return '<div class="row ' + cls + '"><span class="bar" style="width:' + w + '%"></span><span class="cls-tag">' + (tag || "") +
        '</span><span class="sym">' + name + '</span><span class="amt mono">' + (r.disp || "") + '</span></div>'; }).join("");
  }

  var HUES = { "US Stocks": "var(--eq)", "Crypto": "var(--cx)", "Forex": "var(--fx)", "Metals": "var(--cm)" };
  var HUEC = { "US Stocks": "#4a9eff", "Crypto": "#ffb648", "Forex": "#37e0c8", "Metals": "#ffd24a" };
  function renderHUD(d) {
    var o = d.overview || {}, m = d.macro || {};
    $("oUp").textContent = "▲" + (o.up != null ? o.up : "—"); $("oDown").textContent = "▼" + (o.down != null ? o.down : "—");
    $("oTop").textContent = o.top_sector ? nm(o.top_sector) + " " + o.top_sector.disp : "—";
    $("oBot").textContent = o.bot_sector ? nm(o.bot_sector) + " " + o.bot_sector.disp : "—";
    $("mStable").textContent = usd(m.stablecoin);
    $("mDom").textContent = m.btc_dominance != null ? m.btc_dominance.toFixed(1) + "%" : "—";
    var fg = m.feargreed;
    if (fg != null) { $("fgArc").setAttribute("stroke-dashoffset", 103.7 * (1 - fg / 100));
      var col = fg < 25 ? "#ff5d6c" : fg < 45 ? "#d29922" : fg < 55 ? "#e3c000" : fg < 75 ? "#3ee6a0" : "#00e0a0";
      $("fgArc").setAttribute("stroke", col); $("fgTxt").textContent = Math.round(fg);
      $("fgLabel").textContent = LANG === "zh" ? (m.feargreed_label_cn || "—") : (m.feargreed_label || "—"); $("fgLabel").style.color = col; }
    $("classes").innerHTML = (d.classes || []).map(function (c) {
      var col = c.flow >= 0 ? "var(--in)" : "var(--out)", n = (c.children || []).length;
      return '<div class="cls" data-id="' + c.id + '" style="border-color:' + (HUES[c.label] || "var(--border)") + '33">' +
        '<div class="h"><span class="dot" style="background:' + (HUEC[c.label] || "#888") + '"></span><span class="nm">' + nm(c) +
        '</span><span class="val" style="color:' + col + '">' + (c.disp || "") + '</span></div><span class="meta">' + n + ' ' + t("assets") + ' · ' + (c.flow >= 0 ? t("net_in") : t("net_out")) + '</span></div>';
    }).join("");
    [].forEach.call(document.querySelectorAll(".cls"), function (el) { el.addEventListener("click", function () { EXPANDED.root = true; EXPANDED[el.getAttribute("data-id")] = true; autoFit = true; }); });
    $("inflow").innerHTML = boardRows((d.leaderboard || {}).inflow);
    $("outflow").innerHTML = boardRows((d.leaderboard || {}).outflow);
    $("mTime").textContent = new Date().toLocaleTimeString(LANG === "zh" ? "zh-CN" : "en-US", { hour12: false });
  }

  // ---------------- pick / hover ----------------
  function nodeAt(mx, my) { var V = visible(), best = null, bd = 1e9;
    for (var i = 0; i < V.length; i++) { var n = V[i], d = Math.hypot(sx(n.x) - mx, sy(n.y) - my); if (d < DRAW[n.depth] * view.scale + 9 && d < bd) { bd = d; best = n; } } return best; }
  function hover(mx, my) { var n = nodeAt(mx, my); if (!n || n.depth === 0) return hideTip();
    var tp = $("tip"); tp.style.display = "block"; tp.style.left = Math.min(W - 250, mx + 16) + "px"; tp.style.top = (my + 14) + "px";
    var sub = n.depth === 1 ? t("asset_class") : (clsName(n) + (n.grp ? " · " + grpName(n) : ""));
    var html = '<div class="tt">' + nm(n) + '</div><div class="tr">' + sub + '</div><div class="tr" style="color:' + (n.dir > 0 ? "#7cffcf" : "#ff8a95") + '">' +
      (n.dir > 0 ? t("flow_in") : t("flow_out")) + (n.disp || "") + '</div>';
    if (n.depth === 3 && (n.dark != null || n.short != null)) html += '<div class="tr" style="color:#b98cff;margin-top:2px">' + t("inst") + ' · ' + t("dark") + ' ' + (n.dark != null ? n.dark.toFixed(0) + "%" : "—") + ' · ' + t("short") + ' ' + (n.short != null ? n.short.toFixed(0) + "%" : "—") + '</div>';
    tp.innerHTML = html;
  }
  function hideTip() { $("tip").style.display = "none"; }

  // ---------------- interactions ----------------
  cv.addEventListener("wheel", function (e) { e.preventDefault(); autoFit = false;
    var w = worldAt(e.clientX, e.clientY); view.scale = target.scale = Math.max(0.28, Math.min(6, target.scale * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
    target.x = view.x = w.x - (e.clientX - W / 2) / view.scale; target.y = view.y = w.y - (e.clientY - H / 2) / view.scale; }, { passive: false });
  var down = null;
  cv.addEventListener("mousedown", function (e) { var n = nodeAt(e.clientX, e.clientY);
    down = { x: e.clientX, y: e.clientY, moved: 0, node: n, pan: !n || n.depth === 0 }; if (n && n.depth > 0) grabbed = n; cv.classList.add("drag"); });
  window.addEventListener("mousemove", function (e) {
    if (down) { var dx = e.clientX - down.x, dy = e.clientY - down.y; down.x = e.clientX; down.y = e.clientY; down.moved += Math.abs(dx) + Math.abs(dy);
      if (grabbed) { var w = worldAt(e.clientX, e.clientY); grabbed.x = w.x; grabbed.y = w.y; grabbed.vx = grabbed.vy = 0; autoFit = false; }
      else if (down.pan) { autoFit = false; target.x = view.x -= dx / view.scale; target.y = view.y -= dy / view.scale; } hideTip();
    } else hover(e.clientX, e.clientY); });
  window.addEventListener("mouseup", function () { if (down) { if (down.moved < 5 && down.node) toggle(down.node); grabbed = null; down = null; cv.classList.remove("drag"); } });
  cv.addEventListener("dblclick", function () { autoFit = true; });
  $("zin").addEventListener("click", function () { autoFit = false; target.scale = Math.min(6, target.scale * 1.3); });
  $("zout").addEventListener("click", function () { autoFit = false; target.scale = Math.max(0.28, target.scale / 1.3); });
  $("win").addEventListener("click", function (e) { var b = e.target.closest("button"); if (!b) return;
    WINDOW = b.getAttribute("data-w"); [].forEach.call(this.querySelectorAll("button"), function (x) { x.classList.toggle("on", x === b); }); load(); });
  $("lang").addEventListener("click", function (e) { var b = e.target.closest("button"); if (!b) return;
    LANG = b.getAttribute("data-l"); [].forEach.call(this.querySelectorAll("button"), function (x) { x.classList.toggle("on", x === b); }); applyLang(); });

  // ---------------- data ----------------
  function load() {
    fetch("/api/market?window=" + WINDOW).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.classes) { if (TREE) savePos(); DATA = j; lastOk = Date.now(); $("dot").className = ""; buildTree(j); renderHUD(j);
        if (!bloomed) { bloomed = true; var ho = location.hash.match(/open=([^&]+)/);
          if (ho) { EXPANDED.root = true; ho[1].split(",").forEach(function (id) { EXPANDED[decodeURIComponent(id)] = true; }); autoFit = true; }
          else setTimeout(function () { EXPANDED.root = true; autoFit = true; }, 850); } }
    }).catch(function () {}).finally(function () { if (Date.now() - lastOk > 60000) $("dot").className = "bad"; });
  }
  var _hl = location.hash.match(/lang=(en|zh)/); if (_hl) { LANG = _hl[1]; [].forEach.call(document.querySelectorAll("#lang button"), function (x) { x.classList.toggle("on", x.getAttribute("data-l") === LANG); }); }
  applyLang();
  load(); setInterval(load, 20000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) load(); });
})();
