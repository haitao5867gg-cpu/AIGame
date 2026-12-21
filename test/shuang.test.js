'use strict';

// 爽剧模式（末世 + 系统）：纯函数（面板、导演、记账入账、公开视图）+ 模拟模型下的整条回合链路。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const env = require('../src/env.js');
const llm = require('../src/llm.js');
const game = require('../src/game.js');
const engine = require('../src/engine.js');
const prompts = require('../src/prompts.js');
const store = require('../src/store.js');
const shuang = require('../src/shuang.js');

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aigame-shuang-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

function makeGame(t) {
  const tmp = tmpDir(t);
  const keys = { LLM_MOCK: '1', DATA_DIR: tmp, LLM_API_KEY: 'sk-SH', NARRATIVE_STYLE: 'v3', IMAGE_PROVIDER: 'off' };
  const saved = {};
  for (const k of Object.keys(keys)) { saved[k] = process.env[k]; process.env[k] = keys[k]; }
  t.after(() => { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
  const cfg = env.getConfig();
  const dataDir = env.resolveDataDir(cfg);
  const calls = [];
  const orig = llm.createClient;
  llm.createClient = function (...args) {
    const c = orig.apply(this, args);
    const realComplete = c.complete;
    const realStream = c.completeStream;
    c.complete = (o) => { calls.push({ kind: 'complete', o }); return realComplete.call(c, o); };
    c.completeStream = (o, d) => { calls.push({ kind: 'stream', o }); return realStream.call(c, o, d); };
    return c;
  };
  const g = game.createGame(cfg, dataDir);
  llm.createClient = orig;
  return { g, dataDir, calls, cfg };
}

function fresh(raw) {
  return shuang.initShuang(raw || {
    system: { name: '末日仓储系统', persona: '冷冰冰', core: '收纳越多越强', currency: '生存点' },
    enemies: [{ name: '周倩', role: '前女友', grudge: '把你推出门外', tier: 1 }, { name: '秦岳', role: '幕后', grudge: '清空全城', tier: 3 }],
    doom: { name: '全球冰封', timeline: [{ day: 9, event: '断电' }, { day: 7, event: '寒潮降临' }] },
    first_task: { title: '第一桶金', goal: '囤货', reward: '体质 +3' },
    skills: [{ name: '初级格斗', grade: 'f', desc: '出手更快' }],
  }, { opener: 'cold' });
}

// ---- 纯函数 ----
test('初始面板：属性各 10、战力从 100 起、清算名单和时间表消毒排序', () => {
  const sh = fresh();
  assert.equal(sh.v, 1);
  assert.deepEqual(sh.attrs, { 力量: 10, 敏捷: 10, 体质: 10, 精神: 10 });
  assert.equal(sh.skills[0].grade, 'F');
  assert.equal(shuang.powerOf(sh), 100 + 2 * 10); // 开局技能 F 级 +20
  const e1 = shuang.applyLedger(shuang.initShuang({}, {}), {}, { turn: 1 }); // 什么都没发生的一集，经验和战力也有动静
  assert.ok(e1.gains.exp > 0 && e1.gains.expNow === e1.gains.exp && e1.gains.expNeed === 100);
  assert.equal(e1.shuang.expTotal, e1.gains.exp);
  // 满格之后多给的经验不算入账；升级时累计经验不清零，战力涨幅不被抵掉
  const fullSh = JSON.parse(JSON.stringify(e1.shuang)); fullSh.exp = 100;
  const capped = shuang.applyLedger(fullSh, {}, { turn: 2 });
  assert.equal(capped.gains.exp, 0);
  const up = shuang.applyLedger(fullSh, { level_up: true }, { turn: 2 });
  assert.ok(up.gains.power.to - up.gains.power.from >= 50 + 4 * 3 * 5);
  assert.ok(e1.gains.power.to > e1.gains.power.from);
  assert.equal(shuang.powerOf(shuang.initShuang({}, {})), 100);
  assert.deepEqual(sh.doom.timeline.map((x) => x.day), [7, 9]);
  assert.equal(sh.enemies.length, 2);
  assert.equal(sh.enemies[0].status, 'open');
  assert.equal(sh.tasks[0].title, '第一桶金');
  assert.equal(sh.choices.length, 3); // 模型没给开场选项时兜底
  assert.ok(sh.choices[2].text.includes('第一桶金'));
  assert.deepEqual(shuang.initShuang({ first_choices: [{ tone: '狠', text: '踹门' }] }, {}).choices, [{ tone: '狠', text: '踹门' }]);
  // 模型什么都没给也能开局
  const bare = shuang.initShuang(null, {});
  assert.ok(bare.system.name && bare.system.currency);
  assert.equal(bare.opener, 'custom');
});

test('记账入账：面板数值以正文为准，只涨不跌，战力跟着涨', () => {
  const sh = fresh();
  const r = shuang.applyLedger(sh, {
    beat: 'faceslap', thrill: 2, crowd: '哥，刚才是我嘴贱', hook: '周倩找上门',
    panel: { level: 2, exp: 30, attrs: { 力量: 15, 敏捷: 9, 体质: 12, 精神: 10 }, points: 80 },
    tasks_done: ['第一桶金'], tasks_add: [{ title: '立威', goal: '让他们闭嘴', reward: '敏捷 +3' }],
    enemy_hits: [{ name: '周倩', how: '打脸', note: '当众改口' }],
    stock: [{ name: '粮食', qty: '约 5 吨' }],
    base: { name: '顶楼安全屋', level_up: true, facilities_add: ['防爆门'] },
    choices: [{ tone: '狠', text: '开门让她滚' }, { tone: '阴', text: '装不在家' }, { tone: '稳', text: '继续扫货' }],
  }, { turn: 1 });
  const s2 = r.shuang;
  assert.equal(s2.level, 2);
  assert.equal(s2.exp, 30);
  assert.deepEqual(s2.attrs, { 力量: 15, 敏捷: 13, 体质: 13, 精神: 13 }); // 不许跌；升一级每项至少 +3
  assert.equal(s2.points, 80);
  assert.deepEqual(r.gains.attrs, { 力量: 5, 敏捷: 3, 体质: 3, 精神: 3 });
  assert.deepEqual(r.gains.levelUp, { from: 1, to: 2 });
  assert.equal(r.gains.tasksDone[0].title, '第一桶金');
  assert.equal(s2.tasks.length, 1);
  assert.equal(s2.tasks[0].title, '立威');
  assert.equal(s2.enemies[0].status, 'hit');
  assert.equal(s2.enemies[0].hits, 1);
  assert.equal(s2.base.level, 2);
  assert.deepEqual(s2.base.facilities, ['防爆门']);
  assert.equal(s2.choices.length, 3);
  assert.equal(s2.moments.length, 1);
  assert.equal(r.gains.beatName, '打脸');
  assert.ok(r.gains.power.to > r.gains.power.from);
  assert.equal(r.gains.power.to, shuang.powerOf(s2));
  // 原对象不被改
  assert.equal(sh.level, 1);
  assert.equal(sh.tasks[0].title, '第一桶金');
});

test('记账入账：离谱数值被约束，空记账也不坏', () => {
  const sh = fresh();
  const r = shuang.applyLedger(sh, { panel: { level: 50, attrs: { 力量: 99999 }, points: -5 }, beat: 'nope', thrill: 9 }, { turn: 3 });
  assert.equal(r.shuang.level, 3); // 一集最多升 2 级
  assert.ok(r.shuang.attrs['力量'] <= 10 + 20);
  assert.equal(r.shuang.points, 0);
  assert.equal(r.gains.beat, '');
  assert.equal(r.gains.thrill, 3); // 连升两级算大爽点
  assert.ok(shuang.applyLedger(sh, { beat: 'nope', thrill: 9 }, { turn: 3 }).gains.thrill <= 1); // 没有合法爽点类型时最多 1
  const e = shuang.applyLedger(sh, undefined, { turn: 1 });
  assert.equal(e.shuang.level, 1);
  assert.ok(e.gains.exp > 0); // 正文没写经验时由引擎给
  assert.equal(e.shuang.director.since, 1);
  // 清算：状态到 done 就不再回退
  const k = shuang.applyLedger(sh, { enemy_hits: [{ name: '周倩', how: '清算', note: '跪了' }], beat: 'revenge', thrill: 3 }, { turn: 4 });
  assert.equal(k.shuang.enemies[0].status, 'done');
  assert.equal(shuang.applyLedger(sh, { enemy_hits: [{ name: '周倩', how: '清算' }], beat: 'revenge', thrill: 1 }, { turn: 4 }).gains.thrill, 3);
  const k2 = shuang.applyLedger(k.shuang, { enemy_hits: [{ name: '周倩', how: '打脸' }] }, { turn: 5 });
  assert.equal(k2.shuang.enemies[0].status, 'done');
  assert.equal(k.shuang.director.bigSince, 0);
});

test('读者想歇着：导演不往面前塞交锋，爽点换成对比', () => {
  for (const a of ['今天什么都不干，就在安全屋里吃火锅、看外面的人挨冻', '不打了，找个地方躲起来等风头过去', '回家睡觉', '陪她散步聊聊天']) assert.equal(shuang.isQuietAction(a), true, a);
  for (const a of ['下楼把赵磊按在玻璃渣里', '去批发市场扫货', '打开商城买把枪', '']) assert.equal(shuang.isQuietAction(a), false, a);
  const sh = fresh();
  sh.director.enemySince = 6; sh.director.since = 3; sh.director.bigSince = 6;
  sh.director.slights = [{ who: '周倩', what: '当众笑你穷', turn: 1 }];
  const loud = shuang.directorBrief({ shuang: sh, turn: 8, clock: { day: 1 } }, { nextTurn: 9, action: '去找周倩算账' });
  assert.ok(loud.must && loud.beats.some((x) => x.includes('清算名单已经 6 集')) && loud.beats.some((x) => x.includes('还没还回去的账')));
  const q = shuang.directorBrief({ shuang: sh, turn: 8, clock: { day: 1 } }, { nextTurn: 9, action: '今天什么都不干，吃火锅看外面的人挨冻' });
  assert.equal(q.must, '');
  assert.ok(q.beats.some((x) => x.includes('想歇着') && x.includes('不出门的打脸')));
  assert.ok(!q.beats.some((x) => x.includes('清算名单已经') || x.includes('还没还回去的账') || x.includes('没有大爽点')));
  assert.ok(q.beats[0].includes('读者的行动永远先写'));
});

test('后期：名单快清完时引新对头、名单满了挪走已清算的、路线走完后系统进阶', () => {
  const sh = fresh();
  sh.enemies[0].status = 'done';
  const b = shuang.directorBrief({ shuang: sh, turn: 9, clock: { day: 1 } }, { nextTurn: 10, action: '出门' });
  assert.ok(b.beats.some((x) => x.includes('清算名单快清完了')));
  assert.ok(!shuang.directorBrief({ shuang: fresh(), turn: 9, clock: { day: 1 } }, { nextTurn: 10 }).beats.some((x) => x.includes('清算名单快清完了')));
  // 名单满 10 个，再来新的就挪走一个已清算的
  for (let i = 0; i < 8; i++) sh.enemies.push({ name: '路人' + i, role: '', grudge: '', tier: 2, status: 'open', hits: 0, note: '', turn: 1 });
  const a = shuang.applyLedger(sh, { enemy_add: [{ name: '黑龙', role: '帮主', grudge: '放话要吞并你', tier: 3 }] }, { turn: 10 });
  assert.equal(a.shuang.enemies.length, 10);
  assert.ok(a.shuang.enemies.some((e) => e.name === '黑龙') && !a.shuang.enemies.some((e) => e.name === '周倩'));
  // 路线走完之后
  const hi = fresh(); hi.level = 15; hi.exp = shuang.expNeed(15);
  // 进阶隔几级才收一次
  const tooSoon = fresh(); tooSoon.level = 13; tooSoon.unlocks = [{ level: 12, name: '领域', desc: '', turn: 20 }];
  assert.equal(shuang.applyLedger(tooSoon, { unlock_add: { name: '又一个', desc: '' } }, { turn: 30 }).shuang.unlocks.length, 1);
  hi.unlocks = [{ level: 3, name: '商城', desc: '', turn: 3 }, { level: 12, name: '领域', desc: '', turn: 20 }];
  const d = shuang.directorBrief({ shuang: hi, turn: 30, clock: { day: 1 } }, { nextTurn: 31 });
  assert.ok(d.beats.some((x) => x.includes('成长路线已经走完了') && x.includes('Lv.16')));
  const u = shuang.applyLedger(hi, { level_up: true, unlock_add: { name: '时间静止', desc: '十秒内万物不动' } }, { turn: 31 });
  assert.equal(u.shuang.unlocks.length, 3);
  assert.deepEqual(u.gains.unlocks.map((x) => x.name), ['时间静止']);
  // 路线没走完时不收
  assert.equal(shuang.applyLedger(fresh(), { unlock_add: { name: '乱加', desc: '' } }, { turn: 2 }).shuang.unlocks.some((x) => x.name === '乱加'), false);
});

test('后期：每三集指定一种用得最少的爽点；被打脸够次数的人要求彻底了结', () => {
  const sh = fresh();
  sh.director.beatCounts = { faceslap: 9, crush: 7, loot: 2, contrast: 1 };
  sh.director.recent = ['faceslap', 'crush'];
  const b = shuang.directorBrief({ shuang: sh, turn: 6, clock: { day: 1 } }, { nextTurn: 7, action: '出门' });
  const line = b.beats.find((x) => x.includes('换个花样'));
  assert.ok(line && line.includes('「先知」')); // 一次都没用过的里面排最前的
  assert.ok(!shuang.directorBrief({ shuang: sh, turn: 7, clock: { day: 1 } }, { nextTurn: 8, action: '出门' }).beats.some((x) => x.includes('换个花样')));
  // 记账累计爽点次数
  const a = shuang.applyLedger(sh, { beat: 'loot', thrill: 2 }, { turn: 7 });
  assert.equal(a.shuang.director.beatCounts.loot, 3);
  // 了结
  sh.enemies[0].hits = 2; sh.enemies[0].status = 'hit';
  const c = shuang.directorBrief({ shuang: sh, turn: 7, clock: { day: 1 } }, { nextTurn: 8, action: '出门' });
  assert.ok(c.beats.some((x) => x.includes('【周倩】已经被主角收拾过 2 次') && x.includes('彻底了结')));
  const q = shuang.directorBrief({ shuang: sh, turn: 7, clock: { day: 1 } }, { nextTurn: 8, action: '回家睡觉' });
  assert.ok(!q.beats.some((x) => x.includes('彻底了结')));
  sh.enemies[0].hits = 5;
  assert.ok(shuang.directorBrief({ shuang: sh, turn: 7, clock: { day: 1 } }, { nextTurn: 8, action: '出门' }).ending.includes('【周倩】这笔账拖太久了'));
});

test('后期奖励：每八集发一个称号，逢五的等级技能跳品级', () => {
  const sh = fresh();
  assert.ok(shuang.directorBrief({ shuang: sh, turn: 12, clock: { day: 1 } }, { nextTurn: 13, action: '出门' }).beats.some((x) => x.includes('授予主角一个称号')));
  assert.ok(!shuang.directorBrief({ shuang: sh, turn: 13, clock: { day: 1 } }, { nextTurn: 14, action: '出门' }).beats.some((x) => x.includes('授予主角一个称号')));
  const s4 = fresh(); s4.level = 4; s4.exp = shuang.expNeed(4);
  assert.ok(shuang.directorBrief({ shuang: s4, turn: 9, clock: { day: 1 } }, { nextTurn: 10, action: '出门' }).beats.some((x) => x.includes('Lv.5 是个大台阶')));
});

test('灾变时间表跟着章节走：新的一章让下一个节点提前降临，记为已发生', () => {
  const sh = fresh(); // 节点：第 7 天、第 9 天
  const st = { shuang: sh, turn: 8, clock: { day: 2 } };
  const b = shuang.directorBrief(st, { nextTurn: 9, chapterTurn: 1, chapterIndex: 2, action: '出门' });
  assert.equal(b.doomForced, true);
  assert.ok(b.doom.includes('「寒潮降临」就在这一集降临') && b.doom.includes('提前了'));
  assert.equal(shuang.directorBrief(st, { nextTurn: 9, chapterTurn: 3, chapterIndex: 2, action: '出门' }).doomForced, false);
  assert.equal(shuang.directorBrief(st, { nextTurn: 9, chapterTurn: 1, chapterIndex: 2, action: '回家睡觉' }).doomForced, false);
  const a = shuang.applyLedger(sh, {}, { turn: 9, day: 2, doomForced: true });
  assert.equal(a.shuang.doom.done, 1);
  const pub = shuang.publicShuang({ shuang: a.shuang, clock: { day: 2 } });
  assert.deepEqual(pub.doom.timeline.map((x) => x.past), [true, false]);
  // 第 3 章开头再推一个；都发生完就不再推
  const b3 = shuang.directorBrief({ shuang: a.shuang, turn: 16, clock: { day: 3 } }, { nextTurn: 17, chapterTurn: 1, chapterIndex: 3, action: '出门' });
  assert.ok(b3.doomForced && b3.doom.includes('「断电」'));
  const a3 = shuang.applyLedger(a.shuang, {}, { turn: 17, day: 3, doomForced: true });
  assert.equal(a3.shuang.doom.done, 2);
  assert.equal(shuang.directorBrief({ shuang: a3.shuang, turn: 24, clock: { day: 3 } }, { nextTurn: 25, chapterTurn: 1, chapterIndex: 4, action: '出门' }).doomForced, false);
  // 到了日子的照常算
  assert.equal(shuang.doomDone(sh, 8), 1);
});

test('插图省着画：大场面和单数集才画', () => {
  const sc = { draw: true, place: 'x' };
  assert.equal(shuang.sceneForTurn(sc, { thrill: 2 }, 3).draw, true);
  assert.equal(shuang.sceneForTurn(sc, { thrill: 2 }, 4).draw, false);
  assert.equal(shuang.sceneForTurn(sc, { thrill: 3 }, 4).draw, true);
  assert.equal(shuang.sceneForTurn(sc, { thrill: 1, level_up: true }, 4).draw, true);
  assert.equal(shuang.sceneForTurn(sc, { enemy_hits: [{ name: 'a', how: '清算' }] }, 4).draw, true);
  assert.equal(shuang.sceneForTurn({ draw: false }, { thrill: 3 }, 3).draw, false);
  assert.equal(sc.draw, true); // 不改入参
  assert.equal(shuang.sceneForTurn(sc, { panel: { level: 3 } }, 4, { level: 2 }).draw, true); // 面板报的升级也算
  assert.equal(shuang.sceneForTurn(sc, { panel: { level: 2 } }, 4, { level: 2 }).draw, false);
  assert.equal(shuang.sceneForTurn(sc, {}, 4, { timeSkip: true }).draw, true);
  assert.equal(shuang.sceneForTurn(null, {}, 2), null);
});

test('换章时跳到下一个灾变节点（已改为上面的做法）', () => {
  const sh = fresh();
  const b = shuang.directorBrief({ shuang: sh, turn: 7, clock: { day: 2 } }, { nextTurn: 8, chapterTurn: 1, action: '出门' });
  assert.ok(!b.beats.some((x) => x.includes('把时间跳到')));
});

test('结尾的现场下一集照着接；发育的集点名安排见证者', () => {
  const sh = fresh();
  const a = shuang.applyLedger(sh, { stage: { where: '城北冷库后巷', who: ['老陈', '苏瑶', ''], doing: '刚把十吨冻肉收进仓库' } }, { turn: 3 });
  assert.deepEqual(a.shuang.director.stage.who, ['老陈', '苏瑶']);
  const b = shuang.directorBrief({ shuang: a.shuang, turn: 3, clock: { day: 1 } }, { nextTurn: 4, action: '回家' });
  assert.ok(b.stageNote.includes('主角在城北冷库后巷') && b.stageNote.includes('在场的有老陈、苏瑶'));
  assert.equal(shuang.applyLedger(sh, {}, { turn: 3 }).shuang.director.stage, null);
  assert.equal(JSON.stringify(shuang.publicShuang({ shuang: a.shuang, clock: { day: 1 } })).includes('城北冷库后巷'), false);
  // 见证者
  assert.equal(shuang.isBuildAction('先把安全屋加固，再清点仓库'), true);
  assert.equal(shuang.isBuildAction('下楼把赵磊按在玻璃渣里'), false);
  a.shuang.allies.push({ name: '林小满', role: '护士', turn: 2 });
  const w = shuang.directorBrief({ shuang: a.shuang, turn: 3, clock: { day: 1 } }, { nextTurn: 4, action: '把安全屋升级到二级' });
  assert.ok(w.beats.some((x) => x.includes('这一集读者在发育') && x.includes('【林小满】')));
  assert.ok(!b.beats.some((x) => x.includes('这一集读者在发育')));
});

test('上一集的尾巴：记账挑出来，下一集提醒圆上，只留一集', () => {
  const sh = fresh();
  const a = shuang.applyLedger(sh, { loose_ends: ['货拿走了，钱还没说怎么结', '', '三辆货车是谁的没交代', '多的不要'] }, { turn: 1 });
  assert.deepEqual(a.shuang.director.loose, ['货拿走了，钱还没说怎么结', '三辆货车是谁的没交代']);
  const brief = shuang.directorBrief({ shuang: a.shuang, turn: 1, clock: { day: 1 } }, { nextTurn: 2 });
  assert.ok(brief.looseNote.includes('钱还没说怎么结'));
  const b = shuang.applyLedger(a.shuang, {}, { turn: 2 });
  assert.deepEqual(b.shuang.director.loose, []);
  assert.equal(shuang.directorBrief({ shuang: b.shuang, turn: 2, clock: { day: 1 } }, { nextTurn: 3 }).looseNote, '');
});

test('没还的账：记下来，下一集提醒；对方吃了瘪就销账', () => {
  const sh = fresh();
  const a = shuang.applyLedger(sh, { slights: [{ who: '周倩', what: '当众笑你穷' }] }, { turn: 1 });
  assert.equal(a.shuang.director.slights.length, 1);
  const brief = shuang.directorBrief({ shuang: a.shuang, turn: 1, clock: { day: 1 } }, { nextTurn: 2 });
  assert.ok(brief.beats.some((x) => x.includes('周倩') && x.includes('憋屈不能过两集')));
  const b = shuang.applyLedger(a.shuang, { enemy_hits: [{ name: '周倩', how: '打脸' }], beat: 'faceslap', thrill: 2 }, { turn: 2 });
  assert.equal(b.shuang.director.slights.length, 0);
});

test('导演节拍：玩家行动优先、开局显威、经验满了升级、爽点不重复、灾变倒计时、结尾钩子', () => {
  const sh = fresh();
  const state = { shuang: sh, turn: 0, clock: { day: 6 } };
  const b1 = shuang.directorBrief(state, { nextTurn: 1 });
  assert.ok(b1.beats[0].includes('读者的行动永远先写'));
  assert.ok(b1.beats.some((x) => x.includes('第一集')));
  assert.ok(b1.doom.includes('第 7 天') && b1.doom.includes('还有 1 天'));
  assert.ok(b1.ending.includes('钩子'));
  assert.ok(b1.panel.includes('Lv.1') && b1.panel.includes('力量 10'));
  assert.ok(b1.enemies.includes('周倩'));
  assert.ok(b1.tropes.includes('扫货'));
  // 经验满
  const full = JSON.parse(JSON.stringify(sh));
  full.exp = shuang.expNeed(1);
  full.director.recent = ['faceslap', 'crush'];
  const b2 = shuang.directorBrief({ shuang: full, turn: 4, clock: { day: 7 } }, { nextTurn: 5 });
  assert.ok(b2.beats.some((x) => x.includes('升到 Lv.2')));
  assert.ok(b2.doom.includes('就在今天'));
  const menu = b2.beats.find((x) => x.includes('这一集的爽点'));
  assert.ok(menu.includes('最近用过的是：打脸、碾压'));
  assert.ok(!/· 「打脸」|· 「碾压」/.test(menu));
  // 没有任务时提醒发任务
  const noTask = JSON.parse(JSON.stringify(sh));
  noTask.tasks = [];
  assert.ok(shuang.directorBrief({ shuang: noTask, turn: 1, clock: { day: 1 } }, { nextTurn: 2 }).beats.some((x) => x.includes('没有系统任务')));
  // 久没大爽点
  const dry = JSON.parse(JSON.stringify(sh));
  dry.director.bigSince = 4;
  assert.ok(shuang.directorBrief({ shuang: dry, turn: 8, clock: { day: 2 } }, { nextTurn: 9 }).beats.some((x) => x.includes('没有大爽点')));
  assert.ok(!shuang.directorBrief({ shuang: dry, turn: 6, clock: { day: 2 } }, { nextTurn: 7 }).beats.some((x) => x.includes('没有大爽点'))); // 每三集催一次
});

test('公开视图：有面板，没有导演账本；还没到的灾变只露最近一个', () => {
  const sh = fresh();
  sh.director.slights = [{ who: '周倩', what: 'x', turn: 1 }];
  const pub = engine.toPublicState({ id: 'w1', turn: 0, life: 1, character: { attrs: {} }, clock: { day: 1, period: '清晨' }, shuang: sh, outline: { chapters: [] } });
  assert.equal(pub.shuang.v, 1);
  assert.equal(pub.shuang.director, undefined);
  assert.equal(pub.shuang.power, shuang.powerOf(sh));
  assert.equal(pub.shuang.expNeed, 100);
  assert.deepEqual([1, 2, 3, 4, 5].map(shuang.expNeed), [100, 130, 170, 220, 280]);
  assert.deepEqual(pub.shuang.doom.timeline, [{ day: 7, event: '寒潮降临', past: false }]);
  assert.equal(JSON.stringify(pub).includes('slights'), false);
  // 普通世界不带 shuang
  const plain = engine.toPublicState({ id: 'w2', turn: 0, life: 1, character: { attrs: {} } });
  assert.equal('shuang' in plain, false);
});

test('提示词：写手任务书带面板、清算名单、节拍和钩子；记账带 sys 规则；普通世界不受影响', () => {
  const state = {
    turn: 2, life: 1, genre: 'game', clock: { day: 1, period: '清晨' }, location: '天誉小区',
    character: { name: '陆沉', attrs: {}, items: [] }, npcAttitude: {}, threads: [], facts: [],
    bible: { title: '全球冰封', rules: ['系统只有宿主看得见'], npcs: [{ name: '周倩', voice: '软刀子' }], start: { situation: '开场' } },
    shuang: fresh(),
  };
  const msgs = prompts.buildWriterMessages(state, { action: '开门让她滚', history: { text: '前情' }, chapterTurn: 3 });
  assert.ok(msgs[0].content.includes('爽') && msgs[0].content.includes('【叮！'));
  assert.ok(!msgs[0].content.includes('连载小说《')); // 没走普通 v3 的 system
  const user = msgs[1].content;
  for (const k of ['读者这回合的行动：开门让她滚', '第 3 集', '清算名单', '周倩', '末日仓储系统', '这一集的节拍', '收在哪里', 'Lv.1']) assert.ok(user.includes(k), k);
  const ledger = prompts.buildLedgerMessages(state, { action: 'x', prose: '正文' });
  assert.ok(ledger[0].content.includes('"sys"') && ledger[0].content.includes('"panel"') && ledger[0].content.includes('choices'));
  assert.ok(ledger[1].content.includes('系统面板与清算名单'));
  const outline = prompts.buildOutlineMessages(state, {});
  assert.ok(outline[0].content.includes('爽剧模式的大纲') && outline[1].content.includes('灾变'));
  // 普通世界
  const plain = Object.assign({}, state);
  delete plain.shuang;
  assert.ok(prompts.buildWriterMessages(plain, { action: 'x', history: { text: '' } })[0].content.includes('连载小说《'));
  assert.equal(prompts.buildLedgerMessages(plain, { action: 'x', prose: 'y' })[0].content.includes('"sys"'), false);
});

test('开局预设：前端和后端一致，每个都有名场面素材', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'shuang.js'), 'utf8');
  const sandbox = { window: {}, document: {}, localStorage: { getItem() { return null; }, setItem() {} } };
  vm.runInNewContext(src + '\n;this.__S = Shuang;', sandbox);
  const front = sandbox.__S.OPENERS;
  assert.equal(front[front.length - 1].id, 'custom');
  const ids = front.filter((o) => o.id !== 'custom').map((o) => o.id);
  assert.deepEqual(Array.from(ids), shuang.OPENERS.map((o) => o.id));
  for (const o of shuang.OPENERS) {
    const f = front.find((x) => x.id === o.id);
    assert.equal(f.title, o.title);
    assert.equal(f.tag, o.tag);
    assert.equal(f.blurb, o.blurb);
    assert.ok(o.seed.length > 30 && o.tropes.length >= 5);
  }
  assert.equal(shuang.openerById('nope'), null);
  assert.ok(shuang.tropesOf({ opener: 'custom' }).length >= 5);
});

test('建世界输出修补：漏了 apex 补默认，bible 摊平在顶层收回去，shuang 写进 bible 里提出来', () => {
  const sit = '上一世你被推出门外冻死。再睁眼，回到七天前。【叮！系统绑定成功】';
  const a = { bible: { title: 't', start: { situation: sit } }, shuang: {} };
  assert.equal(shuang.repairWorldOutput(a), true);
  assert.ok(a.apex.condition.attrs);
  const b = { title: 't', npcs: [], start: { situation: sit }, apex: { title: 'x' } };
  assert.equal(shuang.repairWorldOutput(b), true);
  assert.equal(b.bible.title, 't');
  assert.equal(b.apex.title, 'x');
  const c = { bible: { start: { situation: sit }, shuang: { system: { name: 's' } }, hero: { name: '陆沉' } } };
  assert.equal(shuang.repairWorldOutput(c), true);
  assert.equal(c.shuang.system.name, 's');
  assert.equal(c.bible.shuang, undefined);
  assert.equal(c.hero.name, '陆沉');
  assert.equal(shuang.repairWorldOutput({ shuang: {} }), false);
  assert.equal(shuang.repairWorldOutput(null), false);
});

test('JSON 解析：字符串里的裸换行和多余逗号能修好', () => {
  assert.deepEqual(prompts.parseJson('{"a":"第一行\n【叮！】","b":[1,2,],}'), { a: '第一行\n【叮！】', b: [1, 2] });
  assert.deepEqual(prompts.parseJson('{"a":"带\\"引号\\"的"}'), { a: '带"引号"的' });
  assert.equal(prompts.parseJson('{"a":'), null);
});

test('记账入账的边角：null 不当 0、升级不带旧经验、没给选项就清空', () => {
  const sh = fresh();
  sh.points = 300;
  sh.exp = 100;
  sh.choices = [{ tone: '狠', text: '旧选项' }];
  const r = shuang.applyLedger(sh, { panel: { level: 2, exp: 100, points: null, attrs: { 力量: '', 敏捷: '14' } } }, { turn: 2 });
  assert.equal(r.shuang.points, 300);
  assert.equal(r.shuang.level, 2);
  assert.equal(r.shuang.exp, 0);
  assert.equal(r.shuang.attrs['力量'], 13);
  assert.equal(r.shuang.attrs['敏捷'], 14);
  assert.deepEqual(r.shuang.choices, []);
  // 升级后正文写了新一级的经验：照正文
  const r2 = shuang.applyLedger(sh, { panel: { level: 2, exp: 30 } }, { turn: 2 });
  assert.equal(r2.shuang.exp, 30);
});

test('任务：标题差几个字也能结算，太久没动的自动作废', () => {
  const sh = fresh();
  const a = shuang.applyLedger(sh, { tasks_done: ['完成第一桶金任务'] }, { turn: 1 });
  assert.equal(a.gains.tasksDone.length, 1);
  assert.equal(a.shuang.tasks.length, 0);
  const b = shuang.applyLedger(sh, { tasks_add: [{ title: '立威', goal: 'x', reward: 'y' }] }, { turn: 3 });
  assert.equal(b.shuang.tasks.length, 2);
  // 同一集发布又完成
  const same = shuang.applyLedger(sh, { tasks_add: [{ title: '清场', goal: 'x', reward: '力量 +2' }], tasks_done: ['清场'] }, { turn: 2 });
  assert.deepEqual(same.gains.tasksDone.map((x) => x.title), ['清场']);
  assert.equal(same.gains.tasksNew.length, 0);
  assert.deepEqual(same.shuang.tasks.map((x) => x.title), ['第一桶金']);
  // 完成一个任务、又发了同名的新任务：新任务要留下
  const again = shuang.applyLedger(sh, { tasks_done: ['第一桶金'], tasks_add: [{ title: '第一桶金', goal: '再来一次', reward: '力量 +5' }] }, { turn: 2 });
  assert.equal(again.gains.tasksDone.length, 1);
  assert.deepEqual(again.shuang.tasks.map((x) => x.goal), ['再来一次']);
  const c = shuang.applyLedger(b.shuang, {}, { turn: 7 });
  assert.deepEqual(c.shuang.tasks.map((x) => x.title), ['立威']); // 第 0 集发的「第一桶金」过期
});

test('导演：清算名单好几集没动就把下一个送上门（先弱后强），同一种爽点连用两集就点名换', () => {
  const sh = fresh();
  sh.director.enemySince = 2;
  const b = shuang.directorBrief({ shuang: sh, turn: 3, clock: { day: 1 } }, { nextTurn: 4 });
  assert.ok(b.ending.includes('【周倩】') && b.ending.includes('钩子优先让他出场'));
  assert.ok(!b.ending.includes('秦岳')); // 第 3 层的先不动
  sh.director.enemySince = 5;
  sh.director.recent = ['crush', 'crush'];
  const c = shuang.directorBrief({ shuang: sh, turn: 6, clock: { day: 1 } }, { nextTurn: 7 });
  assert.ok(c.beats.some((x) => x.includes('清算名单已经 5 集') && x.includes('【周倩】')));
  assert.ok(c.beats.some((x) => x.includes('最近两集的主爽点都是「碾压」')));
  // 第 1、2 层都清完了才轮到第 3 层
  sh.enemies[0].status = 'done';
  const d = shuang.directorBrief({ shuang: sh, turn: 6, clock: { day: 1 } }, { nextTurn: 7 });
  assert.ok(d.beats.some((x) => x.includes('【秦岳】')));
});

test('系统成长路线和战力榜：到级解锁、名次只升不降', () => {
  const sh = shuang.initShuang({ unlocks: [{ level: 5, name: '抽奖', desc: '抽技能' }, { level: 2, name: '商城', desc: '买东西' }] }, {});
  assert.deepEqual(sh.unlocks.map((u) => u.level), [2, 5]);
  assert.equal(shuang.initShuang({}, {}).unlocks.length, 4); // 模型没给用默认路线
  const a = shuang.applyLedger(sh, { panel: { level: 2 } }, { turn: 3 });
  assert.deepEqual(a.gains.unlocks.map((u) => u.name), ['商城']);
  assert.equal(a.shuang.unlocks[0].turn, 3);
  assert.equal(shuang.applyLedger(a.shuang, {}, { turn: 4 }).gains.unlocks.length, 0); // 只报一次
  assert.ok(a.gains.rank.to < a.gains.rank.from);
  // 战力和名次只升不降：同伴离开、物资用光都不往回掉
  const withAlly = shuang.applyLedger(a.shuang, { allies_add: [{ name: '林小满', role: '护士' }], stock: [{ name: '粮食', qty: '5 吨' }] }, { turn: 4 });
  const lost = shuang.applyLedger(withAlly.shuang, { allies_remove: ['林小满'], stock: [{ name: '粮食', qty: '0' }] }, { turn: 5 });
  assert.equal(lost.shuang.allies.length, 0);
  assert.equal(shuang.powerOf(lost.shuang), shuang.powerOf(withAlly.shuang));
  assert.equal(lost.gains.rank.to, lost.gains.rank.from);
  // 时光推进：把够得着的解锁告诉写手
  const skip = shuang.directorBrief({ shuang: a.shuang, turn: 5, clock: { day: 1 } }, { nextTurn: 6, timeSkip: { label: '一个月' } });
  assert.ok(skip.beats.some((x) => x.includes('Lv.5「抽奖」')));
  assert.equal(shuang.rankOf(100), 2000000);
  assert.ok(shuang.rankOf(1000) < 20000 && shuang.rankOf(1000) > 5000);
  assert.equal(shuang.rankOf(10000000), 1);
  const pub = shuang.publicShuang({ shuang: a.shuang, clock: { day: 1 } });
  assert.equal(pub.rank, shuang.rankOf(pub.power));
  assert.deepEqual(pub.unlocks.map((u) => u.unlocked), [true, false]);
  // 导演：下一级正好解锁功能时要郑重宣布
  const s4 = JSON.parse(JSON.stringify(a.shuang));
  s4.level = 4; s4.exp = shuang.expNeed(4);
  const b = shuang.directorBrief({ shuang: s4, turn: 5, clock: { day: 1 } }, { nextTurn: 6 });
  assert.ok(b.beats.some((x) => x.includes('解锁新功能「抽奖」')));
  assert.ok(b.panel.includes('下一个要解锁的功能：Lv.5「抽奖」') && !b.panel.includes('战力榜'));
});

// ---- 整条链路（模拟模型） ----
test('建世界：mode=shuang 用预设开局，带系统面板，不等大纲、不给出身、不设专属状态', async (t) => {
  const { g, dataDir, calls } = makeGame(t);
  const w = await g.buildWorld({ mode: 'shuang', opener: 'cold', name: '陆沉' });
  assert.equal(w.shuang.v, 1);
  assert.equal(w.shuang.opener, 'cold');
  assert.equal(w.shuang.director, undefined);
  assert.equal(w.shuang.choices.length, 3); // 一进来就有三个选项可点
  assert.ok(w.shuang.enemies.length >= 3);
  assert.deepEqual(w.stats, []);
  assert.deepEqual(w.origins, []);
  assert.equal(w.genre, 'game');
  assert.equal(w.outline, undefined);
  const worldCall = calls.find((c) => c.o.purpose === 'world');
  assert.ok(worldCall.o.messages[0].content.includes('爽剧'));
  assert.ok(worldCall.o.messages[1].content.includes('全球极寒末世'));
  assert.equal(worldCall.o.extraBody.max_tokens, 8000);
  assert.deepEqual(worldCall.o.extraBody.thinking, { type: 'disabled' });
  // 大纲在后台规划：等它写回
  await new Promise((r) => setTimeout(r, 80));
  await store.withWorldLock(w.id, async () => {});
  const st = store.loadWorld(dataDir, w.id);
  assert.ok(st.shuang.director);
  assert.ok(st.outline && st.outline.chapters.length >= 1);
  // 列表带标记
  assert.equal(g.listWorlds().find((x) => x.id === w.id).shuang, true);
  // 自定义开局必须有一句话
  await assert.rejects(() => g.buildWorld({ mode: 'shuang' }), /seed|世界观/);
  const c = await g.buildWorld({ mode: 'shuang', seed: '全球高温，我有一台售货机' });
  assert.equal(c.shuang.opener, 'custom');
});

test('回合：快写、系统入账、结算进结果和日志、可撤回；普通世界不带 shuang', async (t) => {
  const { g, dataDir, calls } = makeGame(t);
  const w = await g.buildWorld({ mode: 'shuang', opener: 'cold' });
  calls.length = 0;
  const r1 = await g.takeTurn(w.id, { action: '去扫货' }, () => {}, {});
  const story = calls.find((c) => c.o.purpose === 'story');
  assert.deepEqual(story.o.extraBody.thinking, { type: 'disabled' }); // 爽剧模式默认快写
  assert.equal(calls.some((c) => c.o.purpose === 'npc_memory'), false);
  assert.ok(r1.narration.includes('【叮！'));
  assert.ok(r1.shuang && r1.shuang.power.to >= r1.shuang.power.from);
  assert.equal(r1.shuang.turn, 1);
  assert.equal(r1.state.shuang.choices.length, 3);
  assert.equal(r1.state.shuang.last.turn, 1);
  assert.equal(r1.state.character.alive, true);
  const before = r1.state.shuang.power;
  const r2 = await g.takeTurn(w.id, { action: r1.state.shuang.choices[0].text }, () => {}, {});
  assert.ok(r2.state.shuang.power >= before);
  assert.equal(r2.state.turn, 2);
  // 六项基础属性不动（强弱只看系统面板）
  assert.deepEqual(r2.state.character.attrs, w.character.attrs);
  const log = g.getWorldLog(w.id, 10);
  assert.equal(log.length, 2);
  assert.equal(log[0].shuang.turn, 1);
  const ev = store.readEvents(dataDir, w.id);
  assert.equal(ev[ev.length - 1].story.style, 'shuang');
  // 撤回：面板回到上一集
  const u = await g.undoTurn(w.id);
  assert.equal(u.turn, 1);
  assert.equal(u.shuang.power, before);
  // 普通世界（世界观不截断）
  const longSeed = '雾里的旧港' + '很长'.repeat(200);
  assert.equal((await g.buildWorld({ seed: longSeed })).seed, longSeed);
  const n = await g.buildWorld({ seed: '雾里的旧港', name: '旅人' });
  assert.equal('shuang' in n, false);
  const rn = await g.takeTurn(n.id, { action: '看看' }, () => {}, {});
  assert.equal('shuang' in rn, false);
});

test('正文流中途断掉（不到 400 字）会悄悄重写一次，正常长度不重写', async (t) => {
  const { g, calls } = makeGame(t);
  const w = await g.buildWorld({ mode: 'shuang', opener: 'cold' });
  calls.length = 0;
  await g.takeTurn(w.id, { action: '去扫货' }, () => {}, {});
  assert.equal(calls.filter((c) => c.o.purpose === 'story').length, 1);
  // 换一个会断流的客户端
  const orig = llm.createClient;
  let n = 0;
  llm.createClient = function (...args) {
    const c = orig.apply(this, args);
    const real = c.completeStream;
    c.completeStream = async (o, d) => {
      const r = await real.call(c, o, d);
      if (o.purpose === 'story' && n++ === 0) return Object.assign({}, r, { content: '你推开门。门外站着三个人。' });
      return r;
    };
    return c;
  };
  const cfg = env.getConfig();
  const g2 = game.createGame(cfg, env.resolveDataDir(cfg));
  llm.createClient = orig;
  const r = await g2.takeTurn(w.id, { action: '再去一趟' }, () => {}, {});
  assert.equal(n, 2);
  assert.ok(r.narration.length > 400);
});

test('收章不占世界锁：写满 7 集后换章，章摘要进公开状态', async (t) => {
  const { g, dataDir } = makeGame(t);
  const w = await g.buildWorld({ mode: 'shuang', opener: 'zombie' });
  for (let i = 0; i < 7; i++) await g.takeTurn(w.id, { action: '清一层楼' }, () => {}, {});
  await new Promise((r) => setTimeout(r, 120));
  await store.withWorldLock(w.id, async () => {});
  const st = store.loadWorld(dataDir, w.id);
  assert.equal(st.chapter.index, 2);
  assert.equal(st.chapters.length, 1);
  assert.equal(st.chapters[0].toTurn, 7);
  assert.equal(st.chapter.startTurn, 8);
  const rep1 = st.chapters[0].report;
  assert.ok(rep1 && rep1.powerTo >= rep1.powerFrom && rep1.levelTo >= 1);
  assert.equal(st.shuang.chapterMark.power, rep1.powerTo);
  // 章节回顾是公开的，战报也在里面
  assert.ok((await g.getWorld(w.id)).chapters[0].report);
  assert.equal(st.turn, 7);
  assert.ok(st.shuang.level >= 2);
});
