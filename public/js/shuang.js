'use strict';
// ---- 爽剧模式（末世 + 系统）的前端：系统状态条、系统面板、本集结算卡、三个选项、系统提示样式 ----
// 只在公开状态带 shuang 的世界里起作用；别的世界一律不显示、不改任何行为。
// 所有内容都用 createElement + textContent 构建（el），不拼 innerHTML。
var Shuang = (function () {
  var ATTR_ORDER = ['力量', '敏捷', '体质', '精神'];
  // 开局预设：id / title / tag / blurb 和后端 src/shuang.js 的 OPENERS 一致（有测试守着）；custom 是自己写。
  var OPENERS = [
    { id: 'cold', glyph: '寒', title: '极寒重生', tag: '囤货 · 安全屋', blurb: '上一世你被最信的人推出门外冻死。一睁眼，回到全球冰封前七天，脑中多了一个仓库。' },
    { id: 'zombie', glyph: '尸', title: '尸潮进化', tag: '杀戮 · 加点', blurb: '丧尸爆发那天，只有你眼前跳出了面板：击杀即经验，属性自己加。' },
    { id: 'ark', glyph: '舟', title: '钢铁方舟', tag: '基地车 · 改装', blurb: '所有人抢着进避难所，你却选了一辆破车——它能吞掉废铁，长成移动堡垒。' },
    { id: 'lord', glyph: '主', title: '末世领主', tag: '庇护所 · 招募', blurb: '你继承了一座烂尾的庇护所和一个领主系统：建设、招人、收编强者。' },
    { id: 'choice', glyph: '选', title: '神级选择', tag: '选择 · 奖励', blurb: '末日降临后，每逢关口，系统都会给你几个选项——选得越狠，奖励越离谱。' },
    { id: 'custom', glyph: '我', title: '自己写开局', tag: '末世 + 系统', blurb: '一句话写下你的末日和你的系统，比如「全球高温，我有一台什么都能买的售货机」。' },
  ];
  var TONE_CLASS = { '狠': 'tone-hard', '阴': 'tone-sly', '稳': 'tone-safe' };
  var STATUS_TEXT = { open: '未清算', hit: '已打脸', done: '已清算' };
  var lastPower = null;      // 上次显示的战力，用来做数字滚动
  var lastWorld = null;
  var reduceMotion = false;
  try { reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (_) {}

  // ---- 系统提示音：只在玩家开了「氛围声音」时响；用 WebAudio 现合成，不带音频文件 ----
  var actx = null;
  var lastDingAt = 0;
  function soundOn() {
    try { return !!(typeof myPrefs !== 'undefined' && myPrefs && myPrefs.atmosphere && myPrefs.atmosphere.enabled); } catch (_) { return false; }
  }
  // 必须在点击里创建 / 恢复（手机浏览器的限制）：选项按钮和发送按钮点下去时调用。
  function primeSound() {
    if (!soundOn()) return;
    try {
      if (!actx) {
        var C = window.AudioContext || window.webkitAudioContext;
        if (!C) return;
        actx = new C();
      }
      if (actx.state === 'suspended' && actx.resume) actx.resume();
    } catch (_) { actx = null; }
  }
  function tone(freq, at, dur, vol, type) {
    var osc = actx.createOscillator();
    var gain = actx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(vol, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(gain);
    gain.connect(actx.destination);
    osc.start(at);
    osc.stop(at + dur + 0.02);
  }
  // kind: sys = 系统提示「叮」；level = 升级；kill = 清算
  function ding(kind) {
    if (!actx || !soundOn() || actx.state !== 'running') return;
    var now = Date.now();
    if (kind === 'sys' && now - lastDingAt < 900) return;
    lastDingAt = now;
    try {
      var t = actx.currentTime + 0.01;
      if (kind === 'level') {
        [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) { tone(f, t + i * 0.09, 0.5, 0.07, 'triangle'); });
      } else if (kind === 'kill') {
        tone(196, t, 0.5, 0.1, 'sawtooth');
        tone(98, t + 0.02, 0.7, 0.1, 'sine');
      } else {
        tone(1318.5, t, 0.35, 0.05);
        tone(1975.5, t + 0.07, 0.5, 0.04);
      }
    } catch (_) { /* 声音出错不影响别的 */ }
  }

  function on(state) {
    return !!(state && state.shuang && state.shuang.v === 1);
  }

  function fmt(n) {
    var v = Math.round(Number(n) || 0);
    return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  // 数字滚动：从 from 滚到 to，约 0.9 秒；减少动态效果时直接显示结果。
  function countUp(node, from, to, prefix) {
    var pre = prefix || '';
    if (reduceMotion || from === to || typeof requestAnimationFrame !== 'function') { node.textContent = pre + fmt(to); return; }
    var start = null;
    var dur = 900;
    function step(ts) {
      if (start === null) start = ts;
      var k = Math.min(1, (ts - start) / dur);
      var e = 1 - Math.pow(1 - k, 3);
      node.textContent = pre + fmt(from + (to - from) * e);
      if (k < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  // ---- 顶部系统状态条 ----
  function renderHud(state, opts) {
    var hud = $('sys-hud');
    if (!hud) return;
    if (!on(state)) { hud.hidden = true; hud.textContent = ''; lastPower = null; lastWorld = null; return; }
    var sh = state.shuang;
    if (lastWorld !== state.id) { lastWorld = state.id; lastPower = null; }
    hud.hidden = false;
    hud.textContent = '';
    var name = el('button', 'sys-hud-name', sh.system.name);
    name.type = 'button';
    name.setAttribute('aria-label', '打开系统面板');
    name.addEventListener('click', openPanel);
    hud.appendChild(name);

    var lv = el('span', 'sys-hud-lv', 'Lv.' + sh.level);
    hud.appendChild(lv);
    var bar = el('span', 'sys-hud-exp');
    bar.setAttribute('title', '经验 ' + sh.exp + ' / ' + sh.expNeed);
    var fill = el('i', '');
    var pct = sh.expNeed > 0 ? Math.max(0, Math.min(100, Math.round(sh.exp / sh.expNeed * 100))) : 0;
    fill.style.width = pct + '%';
    bar.appendChild(fill);
    if (pct >= 100) bar.classList.add('full');
    hud.appendChild(bar);

    var pw = el('span', 'sys-hud-power');
    pw.appendChild(el('span', 'sys-hud-label', '战力'));
    var num = el('b', 'sys-hud-num', fmt(sh.power));
    pw.appendChild(num);
    hud.appendChild(pw);
    var animate = !!(opts && opts.animate) && lastPower !== null && sh.power !== lastPower;
    if (animate) {
      countUp(num, lastPower, sh.power);
      var d = sh.power - lastPower;
      if (d > 0) {
        var up = el('span', 'sys-hud-up', '▲' + fmt(d));
        pw.appendChild(up);
        hud.classList.remove('sys-flash');
        void hud.offsetWidth;
        hud.classList.add('sys-flash');
      }
    }
    lastPower = sh.power;

    var pts = el('span', 'sys-hud-points', sh.system.currency + ' ' + fmt(sh.points));
    hud.appendChild(pts);
    if (sh.tasks && sh.tasks.length) {
      var task = el('button', 'sys-hud-task', '任务：' + sh.tasks[sh.tasks.length - 1].title);
      task.type = 'button';
      task.addEventListener('click', openPanel);
      hud.appendChild(task);
    }
  }

  function openPanel() {
    try { localStorage.setItem('panelTab', 'sys'); } catch (_) {}
    if (typeof activatePanelTab === 'function') activatePanelTab('sys');
    var panel = $('panel');
    if (panel) {
      panel.dataset.open = 'true';
      if (typeof syncBodyScrollLock === 'function') syncBodyScrollLock();
      if (panel.scrollIntoView && window.innerWidth > 900) panel.scrollIntoView({ block: 'nearest' });
    }
  }

  // ---- 系统面板（角色面板里的「系统」页） ----
  function section(title, sub) {
    var box = el('div', 'sys-sec');
    var h = el('div', 'sys-sec-title', title);
    if (sub) h.appendChild(el('span', 'sys-sec-sub', sub));
    box.appendChild(h);
    return box;
  }

  function gradeBadge(g) {
    var b = el('span', 'sys-grade grade-' + String(g || 'F').toLowerCase(), g || 'F');
    return b;
  }

  function jumpTo(turn) {
    if (typeof pages === 'undefined' || !Array.isArray(pages)) return;
    for (var i = 0; i < pages.length; i++) {
      if (pages[i] && pages[i].kind === 'turn' && Number(pages[i].turn) === Number(turn)) {
        if (typeof showPage === 'function') showPage(i);
        var panel = $('panel');
        if (panel && window.innerWidth <= 900) { panel.dataset.open = 'false'; if (typeof syncBodyScrollLock === 'function') syncBodyScrollLock(); }
        return;
      }
    }
    if (typeof toast === 'function') toast('这一集太早，已经翻不到了');
  }

  // 清算名单里的头像：用这个人的 NPC 头像（没画好就用首字）；清算掉的打一个红叉（样式里做）。
  function fillAvatar(box, name) {
    box.textContent = '';
    var info = (typeof imageState !== 'undefined' && imageState && imageState.npcs) ? imageState.npcs[name] : null;
    if (typeof makeImageVisual === 'function') box.appendChild(makeImageVisual(name, info, 'sys-avatar-img', true));
    else box.appendChild(el('span', 'sys-avatar-img img-fallback', String(name || '?').charAt(0)));
  }
  // 头像画好了（图片轮询）只换头像，不重画面板。
  function refreshAvatars() {
    if (typeof document === 'undefined' || !document.querySelectorAll) return;
    var nodes = document.querySelectorAll('.sys-enemy-avatar');
    for (var i = 0; i < nodes.length; i++) fillAvatar(nodes[i], nodes[i].getAttribute('data-enemy'));
  }

  function renderPane(state) {
    var pane = el('div', 'sys-pane');
    if (!on(state)) return pane;
    var sh = state.shuang;

    // 头：系统名、口号、战力大数字、等级与经验。
    var head = el('div', 'sys-head');
    head.appendChild(el('div', 'sys-head-name', '【' + sh.system.name + '】'));
    head.appendChild(el('div', 'sys-head-core', sh.system.core));
    var big = el('div', 'sys-power');
    big.appendChild(el('span', 'sys-power-label', '战力'));
    big.appendChild(el('b', 'sys-power-num', fmt(sh.power)));
    head.appendChild(big);
    var lvRow = el('div', 'sys-lv-row');
    lvRow.appendChild(el('span', 'sys-lv', 'Lv.' + sh.level));
    var bar = el('span', 'sys-exp');
    var fill = el('i', '');
    var pct = sh.expNeed > 0 ? Math.max(0, Math.min(100, Math.round(sh.exp / sh.expNeed * 100))) : 0;
    fill.style.width = pct + '%';
    bar.appendChild(fill);
    lvRow.appendChild(bar);
    lvRow.appendChild(el('span', 'sys-exp-text', pct >= 100 ? '经验已满，下一集升级' : sh.exp + ' / ' + sh.expNeed));
    head.appendChild(lvRow);
    if (sh.rank) head.appendChild(el('div', 'sys-rank', '幸存者战力榜　第 ' + fmt(sh.rank) + ' 名'));
    head.appendChild(el('div', 'sys-points', sh.system.currency + '　' + fmt(sh.points)));
    if (sh.titles && sh.titles.length) {
      var tl = el('div', 'sys-titles');
      sh.titles.forEach(function (t) { tl.appendChild(el('span', 'sys-title-chip', t)); });
      head.appendChild(tl);
    }
    pane.appendChild(head);

    // 属性：和普通成年人（10）比是几倍。
    var attrsSec = section('属性', '普通成年人各 ' + (sh.attrBase || 10));
    var maxAttr = 1;
    ATTR_ORDER.forEach(function (a) { maxAttr = Math.max(maxAttr, Number(sh.attrs[a]) || 0); });
    var last = sh.last && sh.last.attrs ? sh.last.attrs : {};
    ATTR_ORDER.forEach(function (a) {
      var v = Number(sh.attrs[a]) || 0;
      var row = el('div', 'sys-attr');
      row.appendChild(el('span', 'sys-attr-name', a));
      var b = el('span', 'sys-attr-bar');
      var f = el('i', '');
      f.style.width = Math.max(6, Math.round(v / Math.max(maxAttr, 20) * 100)) + '%';
      b.appendChild(f);
      row.appendChild(b);
      row.appendChild(el('span', 'sys-attr-val', String(v)));
      var times = v / (sh.attrBase || 10);
      row.appendChild(el('span', 'sys-attr-x', times >= 1.05 ? '常人 ' + (Math.round(times * 10) / 10) + ' 倍' : '常人水平'));
      if (last[a] > 0) row.appendChild(el('span', 'sys-attr-up', '+' + last[a]));
      attrsSec.appendChild(row);
    });
    pane.appendChild(attrsSec);

    // 系统成长路线：已解锁的点亮，没解锁的写着还差几级。
    if (sh.unlocks && sh.unlocks.length) {
      var upSec = section('系统成长路线', '');
      sh.unlocks.forEach(function (u) {
        var row = el('div', 'sys-unlock' + (u.unlocked ? ' on' : ''));
        row.appendChild(el('span', 'sys-unlock-lv', 'Lv.' + u.level));
        var body = el('div', 'sys-unlock-body');
        body.appendChild(el('div', 'sys-unlock-name', u.name));
        if (u.desc) body.appendChild(el('div', 'sys-unlock-desc', u.desc));
        row.appendChild(body);
        row.appendChild(el('span', 'sys-unlock-state', u.unlocked ? '已解锁' : '还差 ' + Math.max(1, u.level - sh.level) + ' 级'));
        upSec.appendChild(row);
      });
      pane.appendChild(upSec);
    }

    // 任务。
    var taskSec = section('系统任务', sh.tasks.length ? '' : '暂无，系统很快会发新的');
    sh.tasks.forEach(function (t) {
      var card = el('div', 'sys-task');
      card.appendChild(el('div', 'sys-task-title', t.title));
      if (t.goal) card.appendChild(el('div', 'sys-task-goal', t.goal));
      if (t.reward) card.appendChild(el('div', 'sys-task-reward', '奖励：' + t.reward));
      taskSec.appendChild(card);
    });
    pane.appendChild(taskSec);

    // 清算名单。
    if (sh.enemies && sh.enemies.length) {
      var doneCount = sh.enemies.filter(function (e) { return e.status === 'done'; }).length;
      var enSec = section('清算名单', '已清算 ' + doneCount + ' / ' + sh.enemies.length);
      sh.enemies.forEach(function (e) {
        var row = el('div', 'sys-enemy status-' + e.status);
        var top = el('div', 'sys-enemy-top');
        var av = el('span', 'sys-enemy-avatar');
        av.setAttribute('data-enemy', e.name);
        fillAvatar(av, e.name);
        top.appendChild(av);
        top.appendChild(el('span', 'sys-enemy-name', e.name));
        if (e.role) top.appendChild(el('span', 'sys-enemy-role', e.role));
        var st = STATUS_TEXT[e.status] || '未清算';
        if (e.status === 'hit' && e.hits > 1) st += ' ×' + e.hits;
        top.appendChild(el('span', 'sys-enemy-status', st));
        row.appendChild(top);
        if (e.grudge) row.appendChild(el('div', 'sys-enemy-grudge', e.grudge));
        if (e.note) {
          var note = el('button', 'sys-enemy-note', '↳ ' + e.note + (e.turn ? '（第 ' + e.turn + ' 集）' : ''));
          note.type = 'button';
          if (e.turn) note.addEventListener('click', function () { jumpTo(e.turn); });
          row.appendChild(note);
        }
        enSec.appendChild(row);
      });
      pane.appendChild(enSec);
    }

    // 技能。
    var skSec = section('技能', sh.skills.length ? '' : '还没有');
    sh.skills.forEach(function (s) {
      var row = el('div', 'sys-skill');
      row.appendChild(gradeBadge(s.grade));
      var body = el('div', 'sys-skill-body');
      body.appendChild(el('div', 'sys-skill-name', s.name));
      if (s.desc) body.appendChild(el('div', 'sys-skill-desc', s.desc));
      row.appendChild(body);
      skSec.appendChild(row);
    });
    pane.appendChild(skSec);

    // 据点与物资。
    var base = sh.base || {};
    if (base.name || (base.facilities && base.facilities.length) || (sh.stock && sh.stock.length)) {
      var baseSec = section('据点', (base.name || '落脚点') + ' · Lv.' + (base.level || 1));
      if (base.facilities && base.facilities.length) {
        var fl = el('div', 'sys-chips');
        base.facilities.forEach(function (f) { fl.appendChild(el('span', 'sys-chip', f)); });
        baseSec.appendChild(fl);
      }
      if (sh.stock && sh.stock.length) {
        var grid = el('div', 'sys-stock');
        sh.stock.forEach(function (x) {
          var cell = el('div', 'sys-stock-item');
          cell.appendChild(el('span', 'sys-stock-name', x.name));
          cell.appendChild(el('b', 'sys-stock-qty', x.qty));
          grid.appendChild(cell);
        });
        baseSec.appendChild(grid);
      }
      pane.appendChild(baseSec);
    }

    // 同伴。
    if (sh.allies && sh.allies.length) {
      var alSec = section('同伴', sh.allies.length + ' 人');
      var al = el('div', 'sys-chips');
      sh.allies.forEach(function (a) { al.appendChild(el('span', 'sys-chip ally', a.name + (a.role ? ' · ' + a.role : ''))); });
      alSec.appendChild(al);
      pane.appendChild(alSec);
    }

    // 末日时间表。
    var tl2 = sh.doom && Array.isArray(sh.doom.timeline) ? sh.doom.timeline : [];
    if (tl2.length) {
      var day = state.clock && state.clock.day ? state.clock.day : 1;
      var dmSec = section(sh.doom.name || '末日', '今天是第 ' + day + ' 天');
      tl2.forEach(function (t) {
        var row = el('div', 'sys-doom' + (t.past ? ' past' : ' next'));
        row.appendChild(el('span', 'sys-doom-day', '第 ' + t.day + ' 天'));
        row.appendChild(el('span', 'sys-doom-event', t.event));
        if (!t.past) row.appendChild(el('span', 'sys-doom-left', '还有 ' + Math.max(0, t.day - day) + ' 天'));
        dmSec.appendChild(row);
      });
      pane.appendChild(dmSec);
    }

    // 高光时刻。
    if (sh.moments && sh.moments.length) {
      var moSec = section('高光时刻', sh.moments.length + ' 次');
      // 只列最近 12 次，再早的在选集里翻。
      sh.moments.slice(-12).reverse().forEach(function (m) {
        var b = el('button', 'sys-moment');
        b.type = 'button';
        b.appendChild(el('span', 'sys-moment-beat', (m.beatName || '爽点') + (m.thrill >= 3 ? ' ★' : '')));
        b.appendChild(el('span', 'sys-moment-crowd', m.title || (m.crowd ? '「' + m.crowd + '」' : '第 ' + m.turn + ' 集')));
        b.appendChild(el('span', 'sys-moment-turn', '第 ' + m.turn + ' 集 ›'));
        b.addEventListener('click', function () { jumpTo(m.turn); });
        moSec.appendChild(b);
      });
      pane.appendChild(moSec);
    }
    return pane;
  }

  // ---- 正文里的系统提示：以【开头的段落做成发光的系统框 ----
  // live = 正在流式写这一集：新冒出一条系统提示就「叮」一声。
  function decorate(wrap, live) {
    if (!wrap || !wrap.querySelectorAll) return;
    var nodes = wrap.querySelectorAll('p.narration');
    var count = 0;
    for (var i = 0; i < nodes.length; i++) {
      var t = (nodes[i].textContent || '').replace(/^\s+/, '');
      var isSys = t.charAt(0) === '【';
      if (nodes[i].classList) {
        nodes[i].classList.toggle('sys-msg', isSys);
        nodes[i].classList.toggle('sys-ding', isSys && /^【叮/.test(t));
      }
      if (isSys) count++;
    }
    if (live) {
      if (count > (wrap._sysCount || 0)) ding('sys');
      wrap._sysCount = count;
    }
  }

  // ---- 本集结算卡 ----
  function line(box, label, text, cls) {
    var row = el('div', 'settle-row' + (cls ? ' ' + cls : ''));
    row.appendChild(el('span', 'settle-label', label));
    row.appendChild(el('span', 'settle-text', text));
    box.appendChild(row);
    return row;
  }

  // gains = 回合结果 / 日志记录里的 shuang；opts.animate 只有刚写完的这一集才滚数字。
  function settleCard(gains, opts) {
    if (!gains || typeof gains !== 'object') return null;
    var g = gains;
    var card = el('div', 'settle-card' + (g.thrill >= 3 ? ' big' : ''));
    var head = el('div', 'settle-head');
    head.appendChild(el('span', 'settle-title', '本集结算'));
    if (g.epTitle) head.appendChild(el('span', 'settle-ep', '第 ' + g.turn + ' 集 · ' + g.epTitle));
    if (g.beatName) {
      var stamp = el('span', 'settle-stamp', g.beatName);
      head.appendChild(stamp);
    }
    if (g.thrill > 0) head.appendChild(el('span', 'settle-stars', new Array(Math.min(3, g.thrill) + 1).join('★')));
    card.appendChild(head);

    if (g.power && typeof g.power.to === 'number') {
      var pw = el('div', 'settle-power');
      pw.appendChild(el('span', 'settle-power-label', '战力'));
      var d = g.power.to - g.power.from;
      if (d !== 0) pw.appendChild(el('span', 'settle-power-from', fmt(g.power.from) + ' →'));
      var num = el('b', 'settle-power-num', fmt(g.power.to));
      pw.appendChild(num);
      if (d > 0) pw.appendChild(el('span', 'settle-power-up', '▲' + fmt(d)));
      card.appendChild(pw);
      if (opts && opts.animate && d !== 0) countUp(num, g.power.from, g.power.to);
    }
    if (g.levelUp) line(card, '升级', 'Lv.' + g.levelUp.from + ' → Lv.' + g.levelUp.to, 'gold');
    (g.unlocks || []).forEach(function (u) { line(card, '新功能', '「' + u.name + '」' + (u.desc ? '——' + u.desc : ''), 'gold'); });
    if (g.rank && g.rank.to < g.rank.from) line(card, '战力榜', '第 ' + fmt(g.rank.from) + ' 名 → 第 ' + fmt(g.rank.to) + ' 名', 'up');
    if (!g.levelUp && g.exp > 0 && g.expNeed) line(card, '经验', '+' + fmt(g.exp) + '　（' + fmt(g.expNow) + ' / ' + fmt(g.expNeed) + (g.expNow >= g.expNeed ? '，下一集升级' : '') + '）');
    var attrs = g.attrs || {};
    var parts = [];
    ATTR_ORDER.forEach(function (a) { if (attrs[a] > 0) parts.push(a + ' +' + attrs[a]); });
    if (parts.length) line(card, '属性', parts.join('　'), 'up');
    (g.skills || []).forEach(function (s) { line(card, '新技能', '[' + s.grade + '] ' + s.name + (s.desc ? '——' + s.desc : ''), 'gold'); });
    (g.skillsUp || []).forEach(function (s) { line(card, '技能升品', s.name + '　' + s.from + ' → ' + s.to, 'gold'); });
    (g.tasksDone || []).forEach(function (t) { line(card, '任务完成', t.title + (t.reward ? '（' + t.reward + '）' : ''), 'up'); });
    (g.enemies || []).forEach(function (e) { line(card, e.done ? '清算' : (e.how || '打脸'), e.name + (e.note ? '——' + e.note : ''), e.done ? 'kill' : 'hit'); });
    if (g.allies && g.allies.length) line(card, '新同伴', g.allies.map(function (a) { return a.name + (a.role ? '（' + a.role + '）' : ''); }).join('、'), 'up');
    if (g.stock && g.stock.length) line(card, '物资', g.stock.map(function (x) { return x.name + ' ' + x.qty; }).join('、'));
    if (g.facilities && g.facilities.length) line(card, '据点', (g.baseLevel ? '升到 Lv.' + g.baseLevel + '　' : '') + g.facilities.join('、'), 'up');
    else if (g.baseLevel) line(card, '据点', '升到 Lv.' + g.baseLevel, 'up');
    if (typeof g.points === 'number' && g.points !== 0) line(card, '点数', (g.points > 0 ? '+' : '') + fmt(g.points), g.points > 0 ? 'up' : '');
    if (g.title) line(card, '称号', '「' + g.title + '」', 'gold');
    (g.tasksNew || []).forEach(function (t) { line(card, '新任务', t.title + (t.reward ? '　奖励：' + t.reward : ''), 'task'); });
    if (g.crowd) card.appendChild(el('div', 'settle-crowd', '「' + g.crowd + '」'));
    return card;
  }

  // ---- 章末战报：换章时插在新章标题前面 ----
  function chapterCard(ch) {
    if (!ch || !ch.report) return null;
    var r = ch.report;
    var card = el('div', 'settle-card chapter-report');
    var head = el('div', 'settle-head');
    head.appendChild(el('span', 'settle-title', '第 ' + ch.index + ' 章战报'));
    if (ch.title) head.appendChild(el('span', 'settle-ep', ch.title));
    card.appendChild(head);
    var pw = el('div', 'settle-power');
    pw.appendChild(el('span', 'settle-power-label', '战力'));
    pw.appendChild(el('span', 'settle-power-from', fmt(r.powerFrom) + ' →'));
    pw.appendChild(el('b', 'settle-power-num', fmt(r.powerTo)));
    if (r.powerFrom > 0 && r.powerTo > r.powerFrom) pw.appendChild(el('span', 'settle-power-up', '×' + (Math.round(r.powerTo / r.powerFrom * 10) / 10)));
    card.appendChild(pw);
    if (r.levelTo > r.levelFrom) line(card, '等级', 'Lv.' + r.levelFrom + ' → Lv.' + r.levelTo, 'gold');
    if (r.cleared && r.cleared.length) line(card, '已清算', r.cleared.join('、'), 'kill');
    if (r.slapped && r.slapped.length) line(card, '打过脸', r.slapped.join('、'), 'hit');
    if (r.moments) line(card, '名场面', r.moments + ' 次' + (r.best && r.best.title ? '　最佳：第 ' + r.best.turn + ' 集「' + r.best.title + '」' : ''), 'gold');
    if (ch.summary) card.appendChild(el('div', 'chapter-report-sum', ch.summary));
    return card;
  }

  // ---- 三个选项（狠 / 阴 / 稳） ----
  function renderChoices(state) {
    var box = $('sys-choices');
    if (!box) return;
    box.textContent = '';
    var list = on(state) && Array.isArray(state.shuang.choices) ? state.shuang.choices : [];
    var dead = state && (state.awaitingRebirth || (state.character && state.character.alive === false));
    if (!list.length || dead) { box.hidden = true; return; }
    box.hidden = false;
    list.forEach(function (c) {
      var b = el('button', 'sys-choice ' + (TONE_CLASS[c.tone] || 'tone-safe'));
      b.type = 'button';
      b.appendChild(el('span', 'sys-choice-tone', c.tone));
      b.appendChild(el('span', 'sys-choice-text', c.text));
      b.addEventListener('click', function () {
        if (typeof busy !== 'undefined' && busy) return;
        primeSound();
        var input = $('action-input');
        if (!input) return;
        input.value = c.text;
        if (typeof sendAction === 'function') sendAction();
      });
      box.appendChild(b);
    });
  }

  // ---- 大事横幅：升级、清算、大爽点时在屏幕中间闪一下 ----
  function celebrate(gains) {
    if (!gains || typeof document === 'undefined' || !document.body) return;
    var lines = [];
    if (gains.levelUp) lines.push({ k: 'LEVEL UP', v: 'Lv.' + gains.levelUp.from + ' → Lv.' + gains.levelUp.to, cls: 'gold' });
    (gains.unlocks || []).forEach(function (u) { lines.push({ k: '系统解锁', v: u.name, cls: 'gold' }); });
    (gains.enemies || []).forEach(function (e) { if (e.done) lines.push({ k: '清算', v: e.name, cls: 'kill' }); });
    if (!lines.length && gains.thrill >= 3 && gains.beatName) lines.push({ k: '名场面', v: gains.beatName, cls: 'gold' });
    if (!lines.length) return;
    ding(lines[0].cls === 'kill' ? 'kill' : 'level');
    var old = document.querySelector('.sys-banner');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var box = el('div', 'sys-banner');
    box.setAttribute('aria-hidden', 'true');
    lines.slice(0, 2).forEach(function (l) {
      var row = el('div', 'sys-banner-row ' + l.cls);
      row.appendChild(el('span', 'sys-banner-k', l.k));
      row.appendChild(el('span', 'sys-banner-v', l.v));
      box.appendChild(row);
    });
    document.body.appendChild(box);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, reduceMotion ? 1600 : 2400);
  }

  // 界面上的「回合」在爽剧模式里叫「集」。
  function relabel(state) {
    var is = on(state);
    var prev = $('foot-prev');
    var next = $('foot-next');
    if (prev) prev.textContent = is ? '◀\uFE0E 上一集' : '◀\uFE0E 上一回合';
    if (next) next.textContent = is ? '下一集 ▶\uFE0E' : '下一回合 ▶\uFE0E';
    var input = $('action-input');
    if (input) {
      if (is) { if (!input.getAttribute('data-ph')) input.setAttribute('data-ph', input.getAttribute('placeholder') || ''); input.setAttribute('placeholder', '点上面的选项，或者自己写：你要做什么？'); }
      else if (input.getAttribute('data-ph')) { input.setAttribute('placeholder', input.getAttribute('data-ph')); input.removeAttribute('data-ph'); }
    }
  }

  function setChoicesBusy(b) {
    var box = $('sys-choices');
    if (!box) return;
    var btns = box.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) btns[i].disabled = !!b;
  }

  return {
    OPENERS: OPENERS,
    on: on, renderHud: renderHud, renderPane: renderPane, decorate: decorate,
    settleCard: settleCard, renderChoices: renderChoices, setChoicesBusy: setChoicesBusy,
    refreshAvatars: refreshAvatars, chapterCard: chapterCard,
    openPanel: openPanel, fmt: fmt, celebrate: celebrate, relabel: relabel, primeSound: primeSound,
  };
})();
