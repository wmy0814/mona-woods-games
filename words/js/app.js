/* Mona Woods · 单词学练 —— app.js
   纯本地模式：账号与进度全部存本机 localStorage（按「班级|姓名」隔离），
   不调用任何云端服务、不产生积分消耗。换设备进度不跟随（各自设备各自存）。 */
'use strict';

/* ================= 配置 ================= */
var MASTER_STREAK = 3;     // 连对3次判定掌握

/* 托管平台要求所有同域请求都带 sharecode，否则 403。
   从当前地址读取；取不到时用兜底值（完整链接分享出去的码）。 */
var SC = (location.search.match(/sharecode=([A-Za-z0-9-]+)/) || [0, 'EMDMNRSRPG'])[1];
function res(u) { return u + '&sharecode=' + SC; }  // 入参需已带 ?v=

/* ================= 工具 ================= */
function $(sel) { return document.querySelector(sel); }
function h(tag, attrs, html) {
  var el = document.createElement(tag);
  if (attrs) for (var k in attrs) el.setAttribute(k, attrs[k]);
  if (html != null) el.innerHTML = html;
  return el;
}
function esc(s) { return String(s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
function shuffle(arr) { var a = arr.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
function sample(arr, n, exclude) {
  var pool = arr.filter(function(x){ return exclude.indexOf(x) < 0; });
  return shuffle(pool).slice(0, n);
}
function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
function speak(text) {
  /* 发音兜底链：系统 TTS 优先；900ms 内没真正开口（微信内置浏览器常见）自动切有道发音音频流 */
  var done = false;
  function fallback() {
    if (done) return;
    done = true;
    try {
      var a = new Audio('https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(text) + '&type=2');
      var p = a.play();
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }
  try {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) { fallback(); return; }
    window.speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US'; u.rate = 0.85;
    u.onstart = function () { done = true; };
    u.onerror = fallback;
    window.speechSynthesis.speak(u);
    setTimeout(fallback, 900);
  } catch (e) { fallback(); }
}
function today() { return new Date().toISOString().slice(0, 10); }

/* ================= 数据层（纯本地 localStorage） ================= */

function emptyProg() { return { stats: {}, wrong: [], sess: [] }; }

var Store = {
  sessionKey: 'mw_session',
  getSession: function () {
    try { return JSON.parse(localStorage.getItem(this.sessionKey)); } catch (e) { return null; }
  },
  setSession: function (s) { s ? localStorage.setItem(this.sessionKey, JSON.stringify(s)) : localStorage.removeItem(this.sessionKey); },
  progKey: function (id) { return 'mw_progress_' + id; },
  getProg: function (id) {
    try { return JSON.parse(localStorage.getItem(this.progKey(id))) || emptyProg(); }
    catch (e) { return emptyProg(); }
  },
  setProg: function (id, p) {
    p.updatedAt = Date.now();
    localStorage.setItem(this.progKey(id), JSON.stringify(p));
  },
  /* 白名单：随应用分发的在册账户（由 Mona 统一开通维护，随数据文件更新） */
  whitelist: null,   // 启动时从 data/students.json 加载
  /* 登录：白名单制——只认 Mona 预先开通的账户，名单外一律进不去 */
  login: function (cls, name, pwd6, cb) {
    var list = this.whitelist || [];
    var acc = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].cls === cls && list[i].name === name) { acc = list[i]; break; }
    }
    if (!acc) { cb('没有找到这个账户。账户由 Mona 老师统一开通，登录不上请先联系老师～', null); return; }
    sha16Async(acc.name + pwd6).then(function (hash) {
      if (acc.pwd !== hash) { cb('姓名和手机号对不上，检查一下再试，或联系 Mona 老师～', null); return; }
      cb(null, { id: acc.id, name: acc.name, cls: acc.cls });
    }).catch(function () { cb('本机存储不可用，请换浏览器试试', null); });
  }
};

/* ================= 词库加载 ================= */
var BOOKS = {};   // bookId -> {id, name, stages:[{id,name,units:[...]}]}
function unitWords(unit) { return unit.words || []; }
function unitSents(unit) { return unit.sents || []; }
function allWordsOfBook(b) {
  var out = [];
  b.stages.forEach(function (st) { st.units.forEach(function (u) { u.words.forEach(function (w) { out.push(w); }); }); });
  return out;
}
function allSentsOfBook(b) {
  var out = [];
  b.stages.forEach(function (st) { st.units.forEach(function (u) { (u.sents || []).forEach(function (s) { out.push(s); }); }); });
  return out;
}

/* ================= 进度统计 ================= */
function statOf(k) {
  var p = Store.getProg(curStudent().id);
  return p.stats[k] || { n: 0, c: 0, streak: 0, mastered: false, wrong: 0 };
}
function recordAnswer(k, ok, mode) {
  var sid = curStudent().id;
  var p = Store.getProg(sid);
  var st = p.stats[k] || { n: 0, c: 0, streak: 0, mastered: false, wrong: 0 };
  st.n++;
  if (ok) { st.c++; st.streak++; if (st.streak >= MASTER_STREAK) st.mastered = true; }
  else { st.streak = 0; st.mastered = false; st.wrong++; if (!p.wrong.some(function (x) { return x.k === k; })) p.wrong.push({ k: k, mode: mode, ts: Date.now() }); }
  p.stats[k] = st;
  Store.setProg(sid, p);
}
function recordSession(mode, total, correct) {
  var sid = curStudent().id;
  var p = Store.getProg(sid);
  p.sess.push({ ts: Date.now(), mode: mode, total: total, correct: correct });
  if (p.sess.length > 200) p.sess = p.sess.slice(-200);
  Store.setProg(sid, p);
}
function unitStats(unit) {
  var words = unitWords(unit);
  if (!words.length) return { total: 0, mastered: 0, pct: 0 };
  var m = 0;
  words.forEach(function (w) { if (statOf(w.k).mastered) m++; });
  return { total: words.length, mastered: m, pct: Math.round(m / words.length * 100) };
}
function stageStats(stage) {
  var total = 0, m = 0;
  stage.units.forEach(function (u) { var s = unitStats(u); total += s.total; m += s.mastered; });
  return { total: total, mastered: m, pct: total ? Math.round(m / total * 100) : 0 };
}

/* ================= 路由/视图 ================= */
var VIEW = null;   // 当前视图 {name, ...}
var curData = { nce1: null, pep: null };
var curBook = 'nce1';
var session = null; // {id,name,cls} 学生

function curStudent() { return session; }

function loadBooks(cb) {
  // 白名单与词库一起加载
  fetch(res('data/students.json?v=20261227a')).then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) { Store.whitelist = (d && d.students) || []; })
    .catch(function () { Store.whitelist = []; });
  var jobs = [
    { id: 'nce1', url: 'data/nce1.json?v=20261227a', name: '新概念一册' },
    { id: 'pep', url: 'data/pep.json?v=20261227a', name: 'PEP 人教版 3-6 年级' }
  ];
  var left = jobs.length;
  jobs.forEach(function (j) {
    fetch(res(j.url)).then(function (r) { if (!r.ok) throw new Error(j.id); return r.json(); })
      .then(function (d) {
        BOOKS[j.id] = { id: j.id, name: j.name, stages: d.stages };
        left--; if (left === 0) cb();
      })
      .catch(function () { left--; if (left === 0) cb(); });
  });
}

function go(view) {
  // 浅合并：新视图总是显式覆盖 name，同时继承 book/stageId/unitId 等上下文，
  // 避免练习/结果页丢上下文；login 视图则完全重置
  VIEW = (view.name === 'login') ? view : Object.assign({}, VIEW || {}, view);
  render(); window.scrollTo(0, 0);
}
function back() { history.back(); }

/* ---------- 登录 ---------- */
function viewLogin() {
  var app = $('#app');
  var state = { cls: 'NCE101' };
  app.innerHTML =
    '<div class="login-hero">' +
      '<img class="login-logo" src="assets/logo.png?v=20261227a&sharecode=' + SC + '" alt="Mona Woods · Flow &amp; Grow">' +
    '</div>' +
    '<div class="card">' +
      '<div class="seg" id="clsSeg">' +
        [['NCE101', 'NCE101'], ['NCE102', 'NCE102'], ['NCE201', 'NCE201'], ['STAFF', '我的']].map(function (p) {
          return '<button class="' + (p[0] === state.cls ? 'on' : '') + '" data-c="' + p[0] + '">' + p[1] + '</button>';
        }).join('') +
      '</div>' +
      '<div style="font-size:13px;color:var(--ink-60);margin:10px 2px 4px">第一步：输入姓名</div>' +
      '<div class="pwd-row"><input id="name" type="text" placeholder="学生的姓名" autocomplete="off"></div>' +
      '<div style="font-size:13px;color:var(--ink-60);margin:10px 2px 4px">第二步：输入家长手机号</div>' +
      '<div class="pwd-row"><input id="pwd" type="tel" maxlength="11" inputmode="numeric" placeholder="家长手机号"></div>' +
      '<div class="err" id="err"></div>' +
      '<button class="btn" id="go">进入学习</button>' +
      '<div style="margin-top:10px;font-size:12px;color:var(--ink-60);text-align:center">仅限 Mona 老师开通的账户登录 · 进度保存在本设备上</div>' +
    '</div>';
  $('#clsSeg').onclick = function (e) {
    var b = e.target.closest('button'); if (!b) return;
    state.cls = b.dataset.c; draw();
  };
  function draw() {
    app.querySelectorAll('#clsSeg button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.c === state.cls);
    });
  }
  $('#go').onclick = function () {
    var name = $('#name').value.trim();
    var raw = $('#pwd').value.replace(/\s/g, '');
    var pwd6 = raw.slice(-6);
    $('#err').textContent = '';
    if (!name || name.length < 2) { $('#err').textContent = '请输入姓名（至少 2 个字）'; return; }
    if (!/^\d{6,11}$/.test(pwd6)) { $('#err').textContent = '请输入正确的手机号哦'; return; }
    var btn = $('#go'); btn.disabled = true; btn.textContent = '登录中…';
    Store.login(state.cls, name, pwd6, function (err, s) {
      btn.disabled = false; btn.textContent = '进入学习';
      if (err) { $('#err').textContent = err; return; }
      session = s;
      Store.setSession(session);
      localStorage.setItem(Store.progKey(session.id), localStorage.getItem(Store.progKey(session.id)) || JSON.stringify(emptyProg()));
      go({ name: 'home' });
    });
  };
  $('#pwd').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('#go').click(); });
}

/* 登录口令校验：students.json 的 pwd = sha256(SALT+name+pwd6) 前 16 位（WebCrypto 异步） */
function sha16Async(msg) {
  // students.json 生成时: sha256(SALT + name + pwd6).hexdigest()[:16]
  var SALT = 'mona-woods-2026';
  var data = new TextEncoder().encode(SALT + msg);
  return crypto.subtle.digest('SHA-256', data).then(function (buf) {
    return Array.from(new Uint8Array(buf)).slice(0, 8).map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  });
}

/* ---------- 首页 ---------- */
function topbarHTML() {
  var s = session;
  return '<div class="topbar"><div class="brand"><img class="brand-logo" src="assets/logo.png?v=20261227a&sharecode=' + SC + '" alt="Mona Woods"><div><div class="brand-name">Mona Woods</div><div class="brand-sub">单词学练 · Flow &amp; Grow</div></div></div>' +
    '<div class="user-chip" id="logoutBtn"><span class="avatar">' + esc((s.name || '?')[0]) + '</span><span>' + esc(s.name) + (s.cls === 'STAFF' ? '' : ' · ' + s.cls) + '</span></div></div>';
}

function tabbarHTML(active) {
  var tabs = [
    ['home', '🏠', '课本'],
    ['progress', '📊', '我的进度'],
    ['wrong', '📕', '错题本']
  ];
  return '<div class="tabbar">' + tabs.map(function (t) {
    return '<button data-v="' + t[0] + '" class="' + (t[0] === active ? 'on' : '') + '"><span class="ico">' + t[1] + '</span>' + t[2] + '</button>';
  }).join('') + '</div>';
}

function viewHome() {
  var app = $('#app');
  var b = BOOKS[curBook];
  var books = ['nce1', 'pep'].filter(function (k) { return BOOKS[k]; });
  var html = topbarHTML() + '<div class="book-tabs">' +
    ['nce1', 'pep'].map(function (k) {
      var has = !!BOOKS[k];
      return '<button data-b="' + k + '" class="' + (k === curBook ? 'on' : '') + '">' + (has ? BOOKS[k].name : 'PEP（整理中）') + '</button>';
    }).join('') + '</div>';
  if (!b) {
    html += '<div class="card empty">这本教材的词库还在整理中，先用新概念一册练起来～</div>';
  } else {
    html += b.stages.map(function (st) {
      var s = stageStats(st);
      return '<div class="stage-card" data-st="' + st.id + '">' +
        '<div><h3>' + esc(st.name) + '</h3><div class="meta">' + st.units.length + ' 课 · ' + s.total + ' 词</div></div>' +
        '<div class="ring">' + s.pct + '%</div>' +
        '</div>';
    }).join('');
  }
  app.innerHTML = html + tabbarHTML('home');
  app.querySelectorAll('.book-tabs button').forEach(function (btn) {
    btn.onclick = function () { if (BOOKS[btn.dataset.b]) { curBook = btn.dataset.b; render(); } };
  });
  app.querySelectorAll('.stage-card').forEach(function (c) {
    c.onclick = function () { go({ name: 'stage', book: curBook, stageId: +c.dataset.st }); };
  });
  bindCommon(app);
}

function viewStage() {
  var app = $('#app');
  var b = BOOKS[VIEW.book];
  var st = b.stages.find(function (x) { return x.id === VIEW.stageId; });
  var html = topbarHTML() + '<span class="back-link" id="back">← 返回</span><h2 class="page-title">' + esc(st.name) + '</h2>';
  html += st.units.map(function (u) {
    var s = unitStats(u);
    return '<div class="unit-row" data-u="' + u.id + '">' +
      '<div><div class="t">Lesson ' + esc(u.title) + '</div><div class="m">' + s.total + ' 词 · 已掌握 ' + s.mastered + '</div></div>' +
      '<div class="pct">' + s.pct + '%</div>' + '</div>';
  }).join('');
  app.innerHTML = html + tabbarHTML('home');
  $('#back').onclick = function () { go({ name: 'home' }); };
  app.querySelectorAll('.unit-row').forEach(function (r) {
    r.onclick = function () { go({ name: 'unit', book: VIEW.book, stageId: VIEW.stageId, unitId: r.dataset.u }); };
  });
  bindCommon(app);
}

function findUnit(book, stageId, unitId) {
  var b = BOOKS[book];
  var st = b.stages.find(function (x) { return x.id === stageId; });
  return st.units.find(function (x) { return x.id === unitId; });
}

function viewUnit() {
  var app = $('#app');
  var u = findUnit(VIEW.book, VIEW.stageId, VIEW.unitId);
  var s = unitStats(u);
  var html = topbarHTML() +
    '<span class="back-link" id="back">← 返回</span>' +
    '<h2 class="page-title">Lesson ' + esc(u.title) + '</h2>' +
    '<div class="prog-card"><div class="prog-line"><span>本课掌握度</span><span>' + s.mastered + '/' + s.total + '</span></div><div class="pbar"><i style="width:' + s.pct + '%"></i></div></div>' +
    '<div class="mode-grid">' +
      '<div class="mode" data-m="flash"><div class="ico">🃏</div><div class="t">学单词</div><div class="m">单词卡 · 可发音</div></div>' +
      '<div class="mode" data-m="e2z"><div class="ico">👀</div><div class="t">英译中</div><div class="m">看词选义 · 认读</div></div>' +
      '<div class="mode" data-m="z2e"><div class="ico">⌨️</div><div class="t">中译英拼写</div><div class="m">看义写词</div></div>' +
      '<div class="mode" data-m="sort"><div class="ico">🧩</div><div class="t">字母排序</div><div class="m">打乱的字母拼回来</div></div>' +
      '<div class="mode" data-m="phr"><div class="ico">💬</div><div class="t">词组句型</div><div class="m">' + (u.sents || []).length + ' 句 · 选对英文</div></div>' +
      '<div class="mode" data-m="senttype"><div class="ico">🖊️</div><div class="t">句子默写</div><div class="m">词组句型 · 逐字打出来</div></div>' +
      '<div class="mode" data-m="wrong"><div class="ico">🔥</div><div class="t">错题重练</div><div class="m">本课 + 全书错词</div></div>' +
    '</div>';
  app.innerHTML = html + tabbarHTML('home');
  $('#back').onclick = function () { go({ name: 'stage', book: VIEW.book, stageId: VIEW.stageId }); };
  app.querySelectorAll('.mode').forEach(function (m) {
    m.onclick = function () { startPractice(m.dataset.m, u); };
  });
  bindCommon(app);
}

/* ---------- 练习引擎 ---------- */
var PR = null; // 当前练习状态

function startPractice(mode, unit) {
  var b = BOOKS[VIEW.book];
  var items = [];
  if (mode === 'flash') {
    PR = { mode: mode, unit: unit, cards: shuffle(unitWords(unit)), i: 0 };
    go({ name: 'flash' }); return;
  }
  if (mode === 'wrong') {
    var p = Store.getProg(session.id);
    var ks = p.wrong.map(function (x) { return x.k; });
    var map = {};
    allWordsOfBook(b).forEach(function (w) { map[w.k] = w; });
    var ws = ks.map(function (k) { return map[k]; }).filter(Boolean);
    if (!ws.length) { alert('太棒了，当前没有错题！去练新的吧～'); return; }
    items = ws.slice(0, 20).map(function (w) { return { kind: 'e2z', w: w }; });
  } else if (mode === 'phr') {
    var phs = unitWords(unit).filter(function (w) { return w.type === 'phrase'; });
    var sents = unitSents(unit);
    phs.forEach(function (w) { items.push({ kind: 'e2z', w: w }); });
    sents.forEach(function (s) { items.push({ kind: 'sent', s: s }); });
    if (!items.length) { alert('这一课暂无词组/句型，先练单词吧～'); return; }
  } else if (mode === 'senttype') {
    var pty = unitWords(unit).filter(function (w) { return w.type === 'phrase'; });
    var sty = unitSents(unit);
    pty.forEach(function (w) { items.push({ kind: 'type', en: w.w, zh: w.zh, k: w.k }); });
    sty.forEach(function (s) { items.push({ kind: 'type', en: s.en, zh: s.zh, k: 'S_' + norm(s.en).slice(0, 24) }); });
    if (!items.length) { alert('这一课暂无词组/句型，先练单词吧～'); return; }
  } else if (mode === 'e2z') {
    unitWords(unit).forEach(function (w) { items.push({ kind: 'e2z', w: w }); });
  } else if (mode === 'z2e') {
    unitWords(unit).filter(function (w) { return w.type !== 'phrase'; }).forEach(function (w) { items.push({ kind: 'z2e', w: w }); });
  } else if (mode === 'sort') {
    unitWords(unit).filter(function (w) { return w.type !== 'phrase' && w.w.length >= 3; }).forEach(function (w) { items.push({ kind: 'sort', w: w }); });
  }
  if (!items.length) { alert('这一课暂时没有可练的内容'); return; }
  items = shuffle(items).slice(0, 15);
  PR = { mode: mode, unit: unit, items: items, i: 0, total: items.length, correct: 0, wrongKeys: [] };
  go({ name: 'practice' });
}

function renderPractice() {
  var app = $('#app');
  var it = PR.items[PR.i];
  var pct = Math.round(PR.i / PR.total * 100);
  var head = '<div class="q-head"><span style="font-size:13px;color:var(--ink-60)">' + (PR.i + 1) + '/' + PR.total + '</span>' +
    '<div class="q-bar"><i style="width:' + pct + '%"></i></div><span class="q-quit" id="quit">✕</span></div>';
  var body = '';
  if (it.kind === 'e2z') {
    var opts = sample(allWordsOfBook(BOOKS[VIEW.book]).map(function (w) { return w.zh; }), 3, [it.w.zh]).concat([it.w.zh]);
    opts = shuffle(opts);
    body = '<div class="q-word"><div class="big">' + esc(it.w.w) + '</div>' +
      (it.w.ph ? '<div class="sub">' + esc(it.w.ph) + '</div>' : '') +
      '<button class="btn small ghost" id="say" style="margin-top:12px">🔊 听发音</button></div>' +
      opts.map(function (o, i) { return '<button class="opt" data-v="' + esc(o) + '">' + esc(o) + '</button>'; }).join('');
  } else if (it.kind === 'sent') {
    var pool = allSentsOfBook(BOOKS[VIEW.book]).map(function (s) { return s.en; });
    var opts2 = sample(pool, 3, [it.s.en]).concat([it.s.en]);
    opts2 = shuffle(opts2);
    body = '<div class="q-word"><div class="big zh-big">' + esc(it.s.zh) + '</div><div class="sub">选出对应的英文</div></div>' +
      opts2.map(function (o) { return '<button class="opt" data-v="' + esc(o) + '">' + esc(o) + '</button>'; }).join('');
  } else if (it.kind === 'z2e') {
    body = '<div class="q-word"><div class="big zh-big">' + esc(it.w.zh) + '</div>' +
      (it.w.pos ? '<div class="sub">' + esc(it.w.pos) + '</div>' : '') + '</div>' +
      '<div class="type-row"><input id="inp" autocomplete="off" autocapitalize="off" placeholder="输入英文单词"><button class="btn small teal" id="ok">提交</button></div>' +
      '<div class="feedback" id="fb"></div>';
  } else if (it.kind === 'sort') {
    var letters = shuffle(it.w.w.replace(/[^A-Za-z]/g, '').split(''));
    body = '<div class="q-word"><div class="big zh-big">' + esc(it.w.zh) + '</div><div class="sub">把字母拼回单词</div></div>' +
      '<div class="letters" id="slots"></div><div class="letters" id="tiles">' +
      letters.map(function (L, i) { return '<span class="tile" data-i="' + i + '">' + esc(L.toLowerCase()) + '</span>'; }).join('') +
      '</div><div style="text-align:center"><button class="btn small ghost" id="undo">↩︎ 撤销</button></div>' +
      '<div class="feedback" id="fb"></div>';
  } else if (it.kind === 'type') {
    var gi = 0, slotsHtml = '';
    it.en.split(' ').forEach(function (wd, wi, arr) {
      slotsHtml += '<div class="s-word">';
      for (var ci = 0; ci < wd.length; ci++) { slotsHtml += '<span class="s-slot" data-i="' + gi + '"></span>'; gi++; }
      if (wi < arr.length - 1) { slotsHtml += '<span class="s-slot sp" data-i="' + gi + '"></span>'; gi++; }
      slotsHtml += '</div>';
    });
    body = '<div class="q-word" id="tapToType"><div class="big zh-big">' + esc(it.zh) + '</div><div class="sub" id="typeTip">点一下这里调出手机键盘，逐字打出英文</div></div>' +
      '<div class="s-slots" id="slots">' + slotsHtml + '</div>' +
      '<input id="ghost" class="ghost-input" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">' +
      '<div class="type-btns"><button class="btn small ghost" id="hint">提示一个字母</button><button class="btn small ghost" id="skip">跳过</button></div>' +
      '<div class="feedback" id="fb"></div>';
  }
  app.innerHTML = topbarHTML() + head + body + tabbarHTML('');
  $('#quit').onclick = function () {
    if (PR.kh) { document.removeEventListener('keydown', PR.kh); PR.kh = null; }
    go({ name: 'unit', book: VIEW.book, stageId: VIEW.stageId, unitId: PR.unit.id });
  };
  var say = $('#say'); if (say) say.onclick = function () { speak(it.w.w || it.s.en); };

  function next(okFlag) {
    if (PR.kh) { document.removeEventListener('keydown', PR.kh); PR.kh = null; }
    var k = it.kind === 'sent' ? ('S_' + norm(it.s.en).slice(0, 24)) : (it.kind === 'type' ? it.k : it.w.k);
    recordAnswer(k, okFlag, PR.mode);
    if (!okFlag) PR.wrongKeys.push(k); else PR.correct++;
    PR.i++;
    if (PR.i >= PR.total) {
      recordSession(PR.mode, PR.total, PR.correct);
      go({ name: 'result' });
    } else renderPractice();
  }

  if (it.kind === 'e2z' || it.kind === 'sent') {
    var answer = it.kind === 'sent' ? it.s.en : it.w.zh;
    speak(it.kind === 'sent' ? it.s.en : it.w.w);
    app.querySelectorAll('.opt').forEach(function (o) {
      o.onclick = function () {
        var okFlag = o.dataset.v === answer;
        app.querySelectorAll('.opt').forEach(function (x) { x.disabled = true; });
        o.classList.add(okFlag ? 'right' : 'wrong');
        if (!okFlag) app.querySelectorAll('.opt').forEach(function (x) { if (x.dataset.v === answer) x.classList.add('right'); });
        setTimeout(function () { next(okFlag); }, okFlag ? 550 : 950);
      };
    });
  } else if (it.kind === 'z2e') {
    var inp = $('#inp'); inp.focus();
    function submit() {
      var v = norm(inp.value);
      if (!v) return;
      var okFlag = v === norm(it.w.w);
      var fb = $('#fb');
      fb.textContent = okFlag ? '✓ ' + it.w.w : '✗ 正确答案：' + it.w.w;
      fb.className = 'feedback ' + (okFlag ? 'ok' : 'no');
      speak(it.w.w);
      inp.disabled = true; $('#ok').disabled = true;
      setTimeout(function () { next(okFlag); }, okFlag ? 700 : 1300);
    }
    $('#ok').onclick = submit;
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
  } else if (it.kind === 'sort') {
    var slots = [], picked = [];
    var slotsEl = $('#slots'), tilesEl = $('#tiles');
    function drawSlots() {
      slotsEl.innerHTML = it.w.w.split('').map(function (ch, i) {
        return '<span class="slot">' + (picked[i] ? esc(picked[i]) : '') + '</span>';
      }).join('');
      if (picked.length === it.w.w.length) {
        var guess = picked.join('');
        var okFlag = norm(guess) === norm(it.w.w);
        var fb = $('#fb');
        fb.textContent = okFlag ? '✓ ' + it.w.w : '✗ 正确答案：' + it.w.w;
        fb.className = 'feedback ' + (okFlag ? 'ok' : 'no');
        speak(it.w.w);
        setTimeout(function () { next(okFlag); }, okFlag ? 700 : 1300);
      }
    }
    drawSlots();
    tilesEl.querySelectorAll('.tile').forEach(function (t) {
      t.onclick = function () {
        if (picked.length >= it.w.w.length) return;
        t.classList.add('used');
        picked.push(t.textContent.toLowerCase());
        drawSlots();
      };
    });
    $('#undo').onclick = function () {
      if (!picked.length) return;
      var last = picked.pop();
      var used = tilesEl.querySelectorAll('.tile.used');
      for (var i = used.length - 1; i >= 0; i--) {
        if (used[i].textContent.toLowerCase() === last) { used[i].classList.remove('used'); break; }
      }
      var fb = $('#fb'); fb.textContent = ''; fb.className = 'feedback';
      drawSlots();
    };
  } else if (it.kind === 'type') {
    /* 句子默写：逐字符键盘引擎（同背练工作台） */
    var typed = 0, errs = 0, finished = false;
    var slotsEl = $('#slots'), fbEl = $('#fb');
    function normCh(c) { return c === '\u2019' ? "'" : c; }
    function eq(a, b) { return normCh(a).toLowerCase() === normCh(b).toLowerCase(); }
    function drawSlots2() {
      slotsEl.querySelectorAll('.s-slot').forEach(function (el) {
        var i = +el.dataset.i;
        el.classList.remove('cur', 'ok', 'err');
        if (i < typed) { el.textContent = it.en[i]; el.classList.add('ok'); }
        else { el.textContent = ''; }
        if (i === typed) el.classList.add('cur');
      });
      slotsEl.querySelectorAll('.s-word').forEach(function (wd) {
        var all = true;
        wd.querySelectorAll('.s-slot').forEach(function (el) {
          var i = +el.dataset.i;
          if (i >= typed && it.en[i] !== ' ') all = false;
        });
        wd.classList.toggle('done', all);
      });
    }
    function finishItem(skipped) {
      if (finished) return;
      finished = true;
      if (PR.kh) { document.removeEventListener('keydown', PR.kh); PR.kh = null; }
      var okFlag = !skipped && errs <= 2;
      fbEl.innerHTML = okFlag ? '✓ ' + esc(it.en) : '✗ 正确答案：' + esc(it.en);
      fbEl.className = 'feedback ' + (okFlag ? 'ok' : 'no');
      speak(it.en);
      setTimeout(function () { next(okFlag); }, okFlag ? 1100 : 2000);
    }
    function onKey(e) {
      if (finished) return;
      if (e.target === ghost) return; /* 隐形输入框的事件走 input 通道，避免双计 */
      if (e.key === 'Enter') { e.preventDefault(); finishItem(true); return; }
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      handleChar(e.key);
    }
    function handleChar(ch) {
      if (finished) return;
      if (typed >= it.en.length) return;
      if (eq(it.en[typed], ch)) {
        typed++;
        drawSlots2();
        if (typed >= it.en.length) finishItem(false);
      } else {
        errs++;
        var el = slotsEl.querySelector('.s-slot[data-i="' + typed + '"]');
        if (el) {
          el.textContent = ch; el.classList.add('err');
          setTimeout(function () {
            if (!finished && +el.dataset.i === typed) { el.textContent = ''; el.classList.remove('err'); }
          }, 320);
        }
      }
    }
    PR.kh = onKey;
    document.addEventListener('keydown', onKey);
    /* 手机：隐形输入框调出系统键盘，input 事件喂给引擎 */
    var ghost = $('#ghost');
    ghost.addEventListener('input', function () {
      var v = ghost.value;
      ghost.value = '';
      if (!v) return;
      var tip = $('#typeTip');
      if (tip) tip.textContent = '继续打，差 ' + Math.max(0, it.en.length - typed) + ' 个字符';
      for (var i = 0; i < v.length; i++) handleChar(v[i]);
    });
    ghost.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); finishItem(true); }
    });
    $('#tapToType').onclick = function () { ghost.focus(); };
    slotsEl.addEventListener('click', function () { ghost.focus(); });
    $('#hint').onclick = function () {
      if (finished || typed >= it.en.length) return;
      typed++; errs++;
      drawSlots2();
      if (typed >= it.en.length) finishItem(false);
    };
    $('#skip').onclick = function () { finishItem(true); };
    drawSlots2();
    ghost.focus(); /* 桌面端直接开打；手机端首次聚焦可能失败，点一下题目区即可 */
  }
}

/* ---------- 单词卡 ---------- */
function viewFlash() {
  var app = $('#app');
  var c = PR.cards[PR.i];
  app.innerHTML = topbarHTML() +
    '<div class="q-head"><span style="font-size:13px;color:var(--ink-60)">' + (PR.i + 1) + '/' + PR.cards.length + '</span>' +
    '<div class="q-bar"><i style="width:' + Math.round(PR.i / PR.cards.length * 100) + '%"></i></div>' +
    '<span class="q-quit" id="quit">✕</span></div>' +
    '<div class="flash" id="card">' +
      '<div class="idx">' + esc(c.type === 'phrase' ? '词组' : '单词') + '</div>' +
      '<div class="word">' + esc(c.w) + '</div>' +
      (c.ph ? '<div class="ph">' + esc(c.ph) + '</div>' : '') +
      '<button class="btn small ghost" id="say" style="margin-top:10px">🔊 发音</button>' +
      '<div class="zh" id="zh" style="visibility:hidden">' + esc(c.zh) + '</div>' +
      '<div class="tip">点击卡片显示释义</div>' +
    '</div>' +
    '<button class="btn teal" id="next">下一个 →</button>';
  $('#quit').onclick = function () { go({ name: 'unit', book: VIEW.book, stageId: VIEW.stageId, unitId: PR.unit.id }); };
  $('#say').onclick = function (e) { e.stopPropagation(); speak(c.w); };
  $('#card').onclick = function () {
    var zh = $('#zh');
    var show = zh.style.visibility === 'hidden';
    zh.style.visibility = show ? 'visible' : 'hidden';
  };
  $('#next').onclick = function () {
    PR.i++;
    if (PR.i >= PR.cards.length) go({ name: 'unit', book: VIEW.book, stageId: VIEW.stageId, unitId: PR.unit.id });
    else viewFlash();
  };
}

/* ---------- 结果页 ---------- */
function viewResult() {
  var app = $('#app');
  var pct = Math.round(PR.correct / PR.total * 100);
  var msg = pct === 100 ? '太厉害了，全对！' : pct >= 80 ? '很不错，继续保持！' : pct >= 60 ? '不错哦，错的下次拿捏它' : '没关系，错题本已经帮你记好了';
  app.innerHTML = topbarHTML() +
    '<div class="result-hero"><div class="score">' + PR.correct + '/' + PR.total + '</div><div class="lbl">' + msg + '</div></div>' +
    '<div class="stat-row">' +
      '<div class="s"><b>' + pct + '%</b><span>正确率</span></div>' +
      '<div class="s"><b>' + PR.wrongKeys.length + '</b><span>进入错题本</span></div>' +
      '<div class="s"><b>' + (pct >= 80 ? '🔥' : '💪') + '</b><span>继续加油</span></div>' +
    '</div>' +
    '<button class="btn teal" id="again">再练一组</button>' +
    '<div style="height:12px"></div>' +
    '<button class="btn ghost" id="backUnit">返回本课</button>' + tabbarHTML('');
  $('#again').onclick = function () { startPractice(PR.mode, PR.unit); };
  $('#backUnit').onclick = function () { go({ name: 'unit', book: VIEW.book, stageId: VIEW.stageId, unitId: PR.unit.id }); };
}

/* ---------- 进度页 ---------- */
function viewProgress() {
  var app = $('#app');
  var b = BOOKS[curBook];
  var all = allWordsOfBook(b);
  var m = 0;
  all.forEach(function (w) { if (statOf(w.k).mastered) m++; });
  var p = Store.getProg(session.id);
  var sessToday = p.sess.filter(function (s) { return new Date(s.ts).toISOString().slice(0, 10) === today(); });
  var html = topbarHTML() +
    '<h2 class="page-title">我的进度 · ' + esc(b.name) + '</h2>' +
    '<div class="prog-card"><h4>总掌握度</h4><div class="prog-line"><span>已掌握 ' + m + ' / ' + all.length + ' 词</span><span>' + (all.length ? Math.round(m / all.length * 100) : 0) + '%</span></div><div class="pbar"><i style="width:' + (all.length ? Math.round(m / all.length * 100) : 0) + '%"></i></div></div>' +
    '<div class="stat-row">' +
      '<div class="s"><b>' + sessToday.length + '</b><span>今日练习组</span></div>' +
      '<div class="s"><b>' + p.wrong.length + '</b><span>错题待消灭</span></div>' +
      '<div class="s"><b>' + p.sess.length + '</b><span>累计练习组</span></div>' +
    '</div>' +
    '<div class="prog-card"><h4>各阶段掌握度</h4>' +
    b.stages.map(function (st) {
      var s = stageStats(st);
      return '<div style="margin-bottom:10px"><div class="prog-line"><span>' + esc(st.name) + '</span><span>' + s.mastered + '/' + s.total + ' · ' + s.pct + '%</span></div><div class="pbar"><i style="width:' + s.pct + '%"></i></div></div>';
    }).join('') + '</div>' +
    tabbarHTML('progress');
  app.innerHTML = html;
  bindCommon(app);
}

/* ---------- 错题本 ---------- */
function viewWrong() {
  var app = $('#app');
  var p = Store.getProg(session.id);
  var b = BOOKS[curBook];
  var map = {};
  allWordsOfBook(b).forEach(function (w) { map[w.k] = w; });
  var items = p.wrong.map(function (x) { return { x: x, w: map[x.k] }; }).filter(function (t) { return t.w; });
  var html = topbarHTML() + '<h2 class="page-title">错题本 · ' + esc(b.name) + '</h2>';
  if (!items.length) html += '<div class="empty">还没有错题，太棒了！🎉</div>';
  else {
    html += items.map(function (t) {
      var st = p.stats[t.x.k] || {};
      return '<div class="wrong-item"><div class="l"><b>' + esc(t.w.w) + '</b><span>' + esc(t.w.zh) + '</span></div><div class="r">连对 ' + (st.streak || 0) + '/3 消灭</div></div>';
    }).join('');
    html += '<div style="height:8px"></div><button class="btn coral" id="drill">🔥 错题重练（' + Math.min(20, items.length) + ' 题）</button>';
  }
  app.innerHTML = html + tabbarHTML('wrong');
  var d = $('#drill'); if (d) d.onclick = function () {
    var unit = findUnit(VIEW && VIEW.book ? VIEW.book : curBook, BOOKS[curBook].stages[0].id, BOOKS[curBook].stages[0].units[0].id);
    startPractice('wrong', unit);
  };
  bindCommon(app);
}

/* ---------- 公共绑定 ---------- */
function bindCommon(app) {
  var lg = $('#logoutBtn');
  if (lg) lg.onclick = function () {
    Store.setSession(null); session = null; go({ name: 'login' });
  };
  app.querySelectorAll('.tabbar button').forEach(function (b) {
    b.onclick = function () { go({ name: b.dataset.v }); };
  });
}

/* ---------- 渲染分发 ---------- */
function render() {
  var name = VIEW ? VIEW.name : (session ? 'home' : 'login');
  switch (name) {
    case 'login': viewLogin(); break;
    case 'home': viewHome(); break;
    case 'stage': viewStage(); break;
    case 'unit': viewUnit(); break;
    case 'flash': viewFlash(); break;
    case 'practice': renderPractice(); break;
    case 'result': viewResult(); break;
    case 'progress': viewProgress(); break;
    case 'wrong': viewWrong(); break;
    default: go(session ? { name: 'home' } : { name: 'login' });
  }
}

/* ---------- 启动 ---------- */
function boot() {
  loadBooks(function () {
    session = Store.getSession();
    // 会话校验：名单里已经没有的账户（被移除）强制重新登录
    if (session) {
      var ok = (Store.whitelist || []).some(function (s) { return s.id === session.id; });
      if (!ok) { session = null; Store.setSession(null); }
    }
    go(session ? { name: 'home' } : { name: 'login' });
  });
}
boot();
