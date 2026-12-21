'use strict';

// ---- 爽剧模式（state.shuang）：末世 + 系统 ----
//
// 2026-12 用户要求：把游戏做成「能自己控制剧情的系统流短剧」。这个模块是纯函数（不调模型、不读写文件）：
//   · 开局预设（OPENERS）和建世界 / 大纲 / 写正文 / 记账用到的提示词片段；
//   · 系统面板的数据（等级、战力、属性、技能、任务、清算名单、同伴、据点、物资、称号、高光时刻）；
//   · 隐藏的「爽点导演」：按节拍表给写正文的模型排这一集的爽点、压扬节奏和结尾钩子；
//   · 记账结果的消毒与入账（applyLedger），以及公开视图（publicShuang）。
//
// 设计底线（HANDOFF 第 6 节「玩家意图优先」）：导演只能顺着玩家这回合的行动把结果写爽，
// 不能打断玩家、不能替主角做决定；对不上的安排顺延到下一集。
// 节拍表来自对红果末世 / 系统类短剧和漫剧的调研，见 docs/SHUANG_MODE.md。措辞为本项目自写，不含任何剧的原文。

const ATTRS = Object.freeze(['力量', '敏捷', '体质', '精神']);
const ATTR_START = 10; // 普通成年人 = 10，玩家一眼能比出「我现在是常人的几倍」
const GRADES = Object.freeze(['F', 'E', 'D', 'C', 'B', 'A', 'S', 'SS', 'SSS']);
const GRADE_POWER = Object.freeze({ F: 10, E: 20, D: 40, C: 80, B: 150, A: 300, S: 600, SS: 1200, SSS: 2500 });
const SKILLS_MAX = 12;
const TASKS_MAX = 3;
const ENEMIES_MAX = 10;
const ALLIES_MAX = 10;
const STOCK_MAX = 14;
const TITLES_MAX = 6;
const MOMENTS_MAX = 40;
const FACILITIES_MAX = 10;
const LEVEL_MAX = 99;
const UNLOCKS_MAX = 12; // 系统成长路线最多这么多项（含路线走完后的系统进阶）

// 爽点类型：key 给记账用，name 给玩家看，how 给写手看。
const BEATS = Object.freeze({
  faceslap: { name: '打脸', how: '看不起主角的人当众被事实抽脸：先让他把话说满，再让结果摆在所有人眼前，他得当场改口或说不出话' },
  crush: { name: '碾压', how: '对方拿出全力，主角轻描淡写就接下、一招解决；用前后对比或数字写出差距（上次要三下，这次一下）' },
  levelup: { name: '升级', how: '系统宣布升级或突破，写清前后差别：以前做不到的事，现在随手就成，并马上用一次给人看' },
  loot: { name: '暴富', how: '收获远超预期：开箱、爆奖励、整仓整仓地收，清单带数字，别人为一口吃的拼命，主角按吨算' },
  contrast: { name: '对比', how: '外面是人间地狱，主角这边热饭热水灯火通明；让挨饿受冻的人亲眼看见、闻见这份差距' },
  foresight: { name: '先知', how: '主角早知道会发生什么，提前一步布好局；事情应验时，当初笑话主角、不听劝的人当场后悔' },
  revenge: { name: '清算', how: '害过主角的人落到主角手里：求饶、下跪、互相出卖，自食其果；怎么处置由读者这回合的行动定，写得干脆不拖泥带水' },
  reveal: { name: '亮底牌', how: '一直被当成软柿子的主角亮出真正的实力或底牌，全场一下子安静，然后是倒吸冷气和改称呼' },
  protect: { name: '护短', how: '自己人被欺负，主角出手替他撑腰、加倍讨回来；被护的人眼眶发红，旁人眼热想投靠' },
  recruit: { name: '收服', how: '有本事的人、被别处看轻的人才主动投到主角手下，原来的东家或同伴肠子悔青' },
  snatch: { name: '截胡', how: '主角抢在对头前面拿走他志在必得的东西，对头带着人扑了个空' },
  regret: { name: '追悔', how: '当初抛弃、看轻主角的人见到主角如今的样子，悔得说不出话，想回头却已经没有位置' },
});
const BEAT_KEYS = Object.freeze(Object.keys(BEATS));

const HOOKS = Object.freeze([
  '清算名单上的人找上门来（敲门、来电、堵路），还带着从前那副嘴脸',
  '一个比眼前对手强得多的人或势力注意到了主角',
  '系统弹出限时的紧急任务或倒计时，奖励写得让人眼热',
  '一份还没开的奖励（宝箱、抽奖、新功能解锁）就摆在眼前',
  '灾变的下一个阶段比主角记得的提前来了',
  '有人撞见了主角的秘密，自以为拿到了把柄',
  '门外或电台里传来求救——来的人里有主角认识的面孔',
  '对头扑空之后放出狠话，带着更多的人回来',
]);

// 开局预设。seed 交给建世界模型；自定义开局走 custom。
const OPENERS = Object.freeze([
  {
    id: 'cold',
    title: '极寒重生',
    tag: '囤货 · 安全屋',
    blurb: '上一世你被最信的人推出门外冻死。一睁眼，回到全球冰封前七天，脑中多了一个仓库。',
    seed: '全球极寒末世。主角上一世被最信任的人夺走物资、推出门外活活冻死；这一世重生回到全球冰封降临前七天，脑中多了一个能无限收纳、时间静止的系统仓库，还能把住处一步步升级成安全屋。',
    tropes: [
      '搞钱：卖房、抵押、刷爆信用卡、借遍网贷——反正七天后没人来收债；亲戚同事都笑他疯了',
      '扫货：整仓整仓清空批发市场、冷库、药店、户外店、加油站，按吨按车算；老板从当他疯子到叫他爷',
      '安全屋：防爆门、钢板封窗、发电机、地暖、净水、温室、监控和自动防御，一级一级升',
      '冰封当夜：业主群里一片哀嚎，他在屋里吃着火锅吹暖气；隔着窗就是零下几十度',
      '找上门：仇人敲门借粮、拿旧情和道德压人、硬闯——被一口回绝、被防御系统教训、彼此撕咬',
      '交易：一包泡面换一块金表；有真本事的人带着手艺来投靠',
      '外出：别人不敢出门，他出门收无主的仓库、车队和物资点，越收越强',
    ],
  },
  {
    id: 'zombie',
    title: '尸潮进化',
    tag: '杀戮 · 加点',
    blurb: '丧尸爆发那天，只有你眼前跳出了面板：击杀即经验，属性自己加。',
    seed: '丧尸病毒一夜爆发的现代都市。主角是被上司和同事踩在脚下的小职员，灾变当天只有他眼前出现了系统面板：击杀丧尸得经验和进化点，可以自由加属性、抽技能，别人还在逃命时他已经开始刷级。',
    tropes: [
      '灾变第一刻：办公室乱成一团，欺负他的上司把他推出去挡丧尸，他反手一击击杀，经验到手',
      '加点：属性翻倍后的对比——一脚踹飞防盗门、一跃上二楼；抽奖抽到稀有技能',
      '别人躲着丧尸走，他追着丧尸刷；精英怪、尸王的首杀奖励别人想都不敢想',
      '幸存者据点的小头目要他交物资、交人，被当众碾压，据点换了主人',
      '救下被队伍抛弃的人（医生、技师、退伍兵），他们成了最早的班底',
      '官方和大势力上门招揽，开价一次比一次高，当初看轻他的人在旁边看着',
    ],
  },
  {
    id: 'ark',
    title: '钢铁方舟',
    tag: '基地车 · 改装',
    blurb: '所有人抢着进避难所，你却选了一辆破车——它能吞掉废铁，长成移动堡垒。',
    seed: '天灾接连降临的末世（暴雨、极热、极寒轮番来）。主角上一世死在拥挤的避难所里；重生回到灾变前夜，他放弃抢避难所名额，选了一辆没人要的旧车——系统能让它吞噬材料不断升级，从破车长成带武器、温室和净水舱的移动堡垒。',
    tropes: [
      '所有人挤破头抢避难所名额，笑他守着一辆破车；灾变一来，避难所先成了地狱',
      '吞噬升级：废铁、报废车、工程机械、军械都能吃；车一次次变形——装甲、炮塔、温室舱、净水舱、医疗舱、无人机',
      '暴雨、极热、极寒轮番来，车里恒温、热饭、热水澡；外面的人隔着防弹玻璃看',
      '拦路抢劫的车队被一炮掀翻；想上车的仇人被留在原地吃尾气',
      '沿路收人：机修工、医生、狙击手；车上的一个位置是末世最硬的通货',
      '途经的营地拿整库物资换一次搭载或一次火力支援',
    ],
  },
  {
    id: 'lord',
    title: '末世领主',
    tag: '庇护所 · 招募',
    blurb: '你继承了一座烂尾的庇护所和一个领主系统：建设、招人、收编强者。',
    seed: '怪物横行的废土末世，幸存者聚成大大小小的据点。主角被原来的营地当成废物赶了出来，却绑定了领主系统：一座破败的庇护所归他所有，可以建造设施、发布招募、给追随者赋予职业和能力，把被别人看不起的人才一个个收到手下。',
    tropes: [
      '被旧营地当众赶出来；没几天他的庇护所立起围墙和哨塔，旧营地的人看傻了',
      '招募：被旧营地当废物的人到了他手下觉醒稀有职业；旧主上门要人，被当众打脸',
      '建设：围墙、哨塔、农田、兵营、工坊、集市，每升一级整个领地都有加成',
      '怪物攻城：别的据点被踏平，他的城墙纹丝不动；战后系统爆出大奖励',
      '旧营地断了粮来投奔，原来的首领低声下气求收留',
      '周边势力从勒索他，变成给他进贡',
    ],
  },
  {
    id: 'choice',
    title: '神级选择',
    tag: '选择 · 奖励',
    blurb: '末日降临后，每逢关口，系统都会给你几个选项——选得越狠，奖励越离谱。',
    seed: '异兽入侵、秩序崩塌的末世都市。主角是被亲戚和前女友一家看不起的穷小子，末日当天觉醒了选择系统：每逢关键时刻系统给出几个选项，每个选项都标着奖励，越是别人不敢选的奖励越离谱（神级体质、稀有技能、整库物资）。',
    tropes: [
      '每逢关口，系统给两三个选项并标明奖励：越狠、越不按常理出牌的，奖励越高；选最离谱的反而赚翻',
      '前女友一家和亲戚当众羞辱他，选项「当场翻脸」的奖励是神级体质',
      '异兽扑来，所有人都在逃，他选「迎上去」，拿到一击必杀',
      '奖励离谱：整库军火、带防御的别墅避难所、顶级天赋',
      '被他救下的强者和美人态度反转，原来的靠山被晾在一边',
      '官方给觉醒者评级，他当场把测试仪器测爆',
    ],
  },
]);

// 自定义开局用的通用名场面素材。
const GENERIC_TROPES = Object.freeze([
  '灾变降临的那一刻：所有人慌作一团，只有主角早有准备或当场开挂',
  '系统的第一次大奖励：数值翻倍，马上用一件事比出来',
  '看不起主角的人当众把话说满，下一刻被事实抽脸',
  '主角的落脚点一级级升级，外面的人隔着门看着里面的热饭热水',
  '仇人落魄后找上门求收留，主角一句话定他去留',
  '被别人看轻的人才投到主角手下，原来的东家悔青了肠子',
  '更大的势力从打压主角，变成上门拉拢',
]);

function tropesOf(sh) {
  const o = openerById(sh && sh.opener);
  return (o && Array.isArray(o.tropes) && o.tropes.length) ? o.tropes : GENERIC_TROPES;
}

function openerById(id) {
  return OPENERS.find((o) => o.id === id) || null;
}

function isObj(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function str(v, max) {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function int(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : (fallback === undefined ? 0 : fallback);
}

// 记账给的数：只认真正的数字或数字字符串；null、空串、别的类型一律当「没给」（返回 NaN）。
function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Number(v);
  return NaN;
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function normGrade(v) {
  const g = typeof v === 'string' ? v.trim().toUpperCase().replace(/级$/, '') : '';
  return GRADES.includes(g) ? g : 'F';
}

function isShuang(state) {
  return !!(state && isObj(state.shuang) && state.shuang.v === 1);
}

// ---- 建世界 ----

// 建世界模型给的 shuang 段 → 初始 state.shuang。缺什么补什么，保证面板永远有东西可看。
function initShuang(raw, opts) {
  const r = isObj(raw) ? raw : {};
  const o = opts || {};
  const sysRaw = isObj(r.system) ? r.system : {};
  const system = {
    name: str(sysRaw.name, 14) || '末日生存系统',
    persona: str(sysRaw.persona, 30) || '冷冰冰的机械音，偶尔毒舌',
    core: str(sysRaw.core, 80) || '完成任务、击败敌人获得奖励，不断变强',
    currency: str(sysRaw.currency, 6) || '生存点',
  };
  const enemies = [];
  for (const e of Array.isArray(r.enemies) ? r.enemies : []) {
    if (!isObj(e)) continue;
    const name = str(e.name, 12);
    if (!name || enemies.some((x) => x.name === name)) continue;
    enemies.push({
      name,
      role: str(e.role, 20),
      grudge: str(e.grudge, 60),
      tier: clamp(int(e.tier, 1), 1, 3),
      status: 'open', // open 未清算 | hit 已打脸 | done 已清算
      hits: 0,
      note: '',
      turn: 0,
    });
    if (enemies.length >= 6) break;
  }
  const doomRaw = isObj(r.doom) ? r.doom : {};
  const timeline = [];
  for (const t of Array.isArray(doomRaw.timeline) ? doomRaw.timeline : []) {
    if (!isObj(t)) continue;
    const event = str(t.event, 40);
    const day = int(t.day, 0);
    if (!event || day < 1) continue;
    timeline.push({ day: clamp(day, 1, 999), event });
    if (timeline.length >= 8) break;
  }
  timeline.sort((a, b) => a.day - b.day);
  const skills = [];
  for (const s of Array.isArray(r.skills) ? r.skills : []) {
    const sk = normSkill(s, 0);
    if (sk && !skills.some((x) => x.name === sk.name)) skills.push(sk);
    if (skills.length >= 2) break;
  }
  const attrs = {};
  for (const a of ATTRS) attrs[a] = ATTR_START;
  const sh = {
    v: 1,
    pack: 'apoc',
    opener: str(o.opener, 12) || 'custom',
    system,
    level: 1,
    exp: 0,
    attrs,
    points: clamp(int(r.points, 0), 0, 9999),
    skills,
    tasks: [],
    enemies,
    allies: [],
    base: { name: str(isObj(r.base) ? r.base.name : '', 14), level: 1, facilities: [] },
    stock: [],
    titles: [],
    moments: [],
    choices: [],
    doom: { name: str(doomRaw.name, 16) || '末日', timeline },
    last: null, // 上一集的结算（公开，给前端做结算卡）
    director: { since: 0, bigSince: 0, recent: [], slights: [], hooks: [] },
  };
  const firstTask = normTask(r.first_task, 0);
  if (firstTask) sh.tasks.push(firstTask);
  // 系统成长路线：到这些等级解锁新功能（面板上看得见，给玩家一个盼头）。
  sh.unlocks = normUnlocks(r.unlocks);
  // 开场的三个选项：模型没给就用第一个任务兜底，保证一进来就有得点。
  sh.choices = normChoices(r.first_choices);
  if (!sh.choices.length) {
    sh.choices = [
      { tone: '狠', text: '直接去找最近的那个仇人，当面把话说清楚' },
      { tone: '阴', text: '先装作什么都没发生，暗中摸清身边人的底' },
      { tone: '稳', text: firstTask ? ('先完成系统的第一个任务：' + firstTask.title).slice(0, 30) : '先把眼前能拿到的物资和好处都拿到手' },
    ];
  }
  return sh;
}

const DEFAULT_UNLOCKS = Object.freeze([
  { level: 3, name: '系统商城', desc: '用系统货币兑换物资、装备和图纸' },
  { level: 5, name: '技能抽奖', desc: '每升一级抽一次技能，品级随缘' },
  { level: 8, name: '据点核心', desc: '据点自动防御，可以扩建和招人' },
  { level: 12, name: '领域', desc: '范围之内，一切敌人被压制' },
]);

function normUnlocks(raw) {
  const out = [];
  for (const u of Array.isArray(raw) ? raw : []) {
    if (!isObj(u)) continue;
    const name = str(u.name, 10);
    const level = clamp(int(u.level, 0), 2, 60);
    if (!name || out.some((x) => x.level === level || x.name === name)) continue;
    out.push({ level, name, desc: str(u.desc, 30), turn: 0 });
    if (out.length >= 6) break;
  }
  const list = out.length >= 2 ? out : DEFAULT_UNLOCKS.map((u) => ({ level: u.level, name: u.name, desc: u.desc, turn: 0 }));
  return list.sort((a, b) => a.level - b.level);
}

// 幸存者战力榜上的名次：只由战力算出来（战力 100 约排两百万名，1000 约一万两千名，两万以上进前二十）。
// 纯粹是给玩家看的「名次往上蹿」，不参与任何判定。
function rankOf(power) {
  const p = Math.max(100, int(power, 100));
  return Math.max(1, Math.round(2000000 / Math.pow(p / 100, 2.2)));
}

function normChoices(raw) {
  const choices = [];
  for (const ch of Array.isArray(raw) ? raw : []) {
    if (!isObj(ch)) continue;
    const text = str(ch.text, 30);
    const tone = ['狠', '阴', '稳'].includes(ch.tone) ? ch.tone : ['狠', '阴', '稳'][choices.length % 3];
    if (text && !choices.some((x) => x.text === text)) choices.push({ tone, text });
    if (choices.length >= 3) break;
  }
  return choices;
}

function normSkill(raw, turn) {
  if (!isObj(raw)) return null;
  const name = str(raw.name, 12);
  if (!name) return null;
  return { name, grade: normGrade(raw.grade), desc: str(raw.desc, 50), turn: int(turn, 0) };
}

function normTask(raw, turn) {
  if (!isObj(raw)) return null;
  const title = str(raw.title, 16);
  if (!title) return null;
  return { title, goal: str(raw.goal, 50), reward: str(raw.reward, 40), turn: int(turn, 0) };
}

// ---- 数值 ----

// 升到下一级要的经验：前几级很快（一两集一级，先让玩家尝到甜头），越往后越慢。100、130、170、220、280、350……封顶 3000。
function expNeed(level) {
  const n = Math.max(0, int(level, 1) - 1);
  return clamp(100 + 25 * n + 5 * n * n, 100, 3000);
}

function attrSum(sh) {
  let sum = 0;
  for (const a of ATTRS) sum += Math.max(0, int(sh.attrs && sh.attrs[a], ATTR_START));
  return sum;
}

// 战力：属性、等级、技能、据点和同伴一起算，保证任何一样涨了战力都跟着涨。开局正好 100，
// 每点属性 +5、每升一级 +50，让每一集的战力数字都有看得见的一跳。
function rawPower(sh) {
  if (!isObj(sh)) return 0;
  let p = 5 * attrSum(sh) - 100 + 50 * (clamp(int(sh.level, 1), 1, LEVEL_MAX) - 1);
  for (const s of Array.isArray(sh.skills) ? sh.skills : []) p += 2 * (GRADE_POWER[normGrade(s && s.grade)] || 0);
  p += 60 * Math.max(0, int(sh.base && sh.base.level, 1) - 1);
  p += 40 * (Array.isArray(sh.allies) ? sh.allies.length : 0);
  p += 15 * (Array.isArray(sh.stock) ? sh.stock.length : 0); // 囤的物资种类也算底气
  p += 30 * (Array.isArray(sh.titles) ? sh.titles.length : 0);
  p += Math.round(0.2 * Math.max(0, int(sh.expTotal, 0))); // 累计经验也算一点，保证每一集战力都有动静
  return Math.max(0, p);
}

// 显示给玩家的战力只升不降：物资用掉、同伴离开都不会让数字往回掉（记着历史最高值 powerPeak）。
function powerOf(sh) {
  if (!isObj(sh)) return 0;
  return Math.max(int(sh.powerPeak, 0), rawPower(sh));
}

function findByName(list, name) {
  const n = str(name, 20);
  if (!n) return null;
  return list.find((x) => x.name === n) || list.find((x) => x.name.includes(n) || n.includes(x.name)) || null;
}

// 任务标题的模糊匹配：记账模型常把标题写得和面板里的差几个字。先按名字包含，再按二字组重合度（≥ 一半）。
function findTask(tasks, title) {
  const t = str(typeof title === 'string' ? title : (title && title.title), 20);
  if (!t) return null;
  const direct = tasks.find((x) => x.title === t) || tasks.find((x) => x.title.includes(t) || t.includes(x.title));
  if (direct) return direct;
  const grams = (s) => { const c = s.replace(/[^\u4e00-\u9fff0-9A-Za-z]/g, ''); const g = new Set(); for (let i = 0; i + 2 <= c.length; i++) g.add(c.slice(i, i + 2)); return g; };
  const a = grams(t);
  if (a.size < 2) return null;
  let best = null;
  let bestScore = 0;
  for (const x of tasks) {
    const b = grams(x.title);
    if (!b.size) continue;
    let hit = 0;
    for (const g of a) if (b.has(g)) hit++;
    const score = hit / Math.min(a.size, b.size);
    if (score > bestScore) { bestScore = score; best = x; }
  }
  return bestScore >= 0.5 ? best : null;
}

const TASK_STALE_TURNS = 6; // 发布超过这么多集还没动静的任务自动作废，面板上不堆旧任务
const LEVEL_GROWTH = 3;     // 每升一级，四项属性各自至少涨这么多（系统的固定成长）

// ---- 记账入账 ----
// prev = 回合前的 state.shuang；raw = 记账模型给的 sys 段；ctx = { turn, timeSkip }
// 返回 { shuang, gains }：shuang 是新的私有数据，gains 是这一集的公开结算（也存进事件记录）。
function applyLedger(prev, raw, ctx) {
  const c = ctx || {};
  const turn = int(c.turn, 0);
  const sh = JSON.parse(JSON.stringify(prev));
  const r = isObj(raw) ? raw : {};
  const before = { power: powerOf(sh), level: sh.level, attrs: Object.assign({}, sh.attrs), points: sh.points };
  const gains = { turn, attrs: {}, skills: [], skillsUp: [], tasksDone: [], tasksNew: [], enemies: [], allies: [], stock: [], facilities: [], title: '' };

  // 面板数值以正文为准：记账给出正文结束时的最新数值（panel），引擎只做合理性约束。
  // 没给 panel 的项退回到增量字段（attrs / points / level_up），都没有就不变。
  const panel = isObj(r.panel) ? r.panel : {};
  const panelAttrs = isObj(panel.attrs) ? panel.attrs : {};
  // 属性：只涨不跌（爽剧里变强不回头）；单回合总涨幅上限随当前体量放宽，时光推进再放宽。
  const cap = Math.max(16, Math.round(attrSum(sh) * 0.5)) * (c.timeSkip ? 3 : 1);
  let used = 0;
  const attrsRaw = isObj(r.attrs) ? r.attrs : {};
  for (const a of ATTRS) {
    const cur = int(sh.attrs[a], ATTR_START);
    const abs = num(panelAttrs[a]);
    const want = Number.isFinite(abs) && Math.round(abs) > cur ? Math.round(abs) - cur : int(attrsRaw[a], 0);
    const d = clamp(want, 0, cap - used);
    if (d > 0) { sh.attrs[a] = cur + d; gains.attrs[a] = d; used += d; }
  }

  // 点数（系统货币）：可花可赚，不会变负。
  const absPts = num(panel.points);
  const wantPts = Number.isFinite(absPts) && absPts >= 0 ? Math.round(absPts) - sh.points : int(r.points, 0);
  const dp = clamp(wantPts, -sh.points, 1000000);
  sh.points = clamp(sh.points + dp, 0, 99999999);
  if (dp) gains.points = dp;

  // 技能：新学 / 升品。
  for (const s of Array.isArray(r.skills_add) ? r.skills_add : []) {
    const sk = normSkill(s, turn);
    if (!sk) continue;
    const old = findByName(sh.skills, sk.name);
    if (old) {
      if (GRADES.indexOf(sk.grade) > GRADES.indexOf(old.grade)) { gains.skillsUp.push({ name: old.name, from: old.grade, to: sk.grade }); old.grade = sk.grade; if (sk.desc) old.desc = sk.desc; }
      continue;
    }
    if (sh.skills.length >= SKILLS_MAX) continue;
    sh.skills.push(sk);
    gains.skills.push({ name: sk.name, grade: sk.grade, desc: sk.desc });
  }
  for (const s of Array.isArray(r.skills_up) ? r.skills_up : []) {
    if (!isObj(s)) continue;
    const old = findByName(sh.skills, s.name);
    const g = normGrade(s.grade);
    if (old && GRADES.indexOf(g) > GRADES.indexOf(old.grade)) { gains.skillsUp.push({ name: old.name, from: old.grade, to: g }); old.grade = g; }
  }

  // 任务（同时最多 3 个）：先结算 / 作废面板上原有的，再接新的，最后结算「这一集发布又当场完成」的。
  const doneLeft = [];
  for (const t of Array.isArray(r.tasks_done) ? r.tasks_done : []) {
    const old = findTask(sh.tasks, t);
    if (!old) { doneLeft.push(t); continue; }
    sh.tasks = sh.tasks.filter((x) => x !== old);
    gains.tasksDone.push({ title: old.title, reward: old.reward });
  }
  for (const t of Array.isArray(r.tasks_drop) ? r.tasks_drop : []) {
    const old = findTask(sh.tasks, t);
    if (old) sh.tasks = sh.tasks.filter((x) => x !== old);
  }
  sh.tasks = sh.tasks.filter((x) => turn - int(x.turn, 0) < TASK_STALE_TURNS);
  const added = [];
  for (const t of Array.isArray(r.tasks_add) ? r.tasks_add : []) {
    const task = normTask(t, turn);
    if (!task || sh.tasks.some((x) => x.title === task.title)) continue;
    sh.tasks.push(task);
    added.push(task);
    if (added.length >= 2) break;
  }
  for (const t of doneLeft) {
    const fresh = findTask(added.filter((x) => sh.tasks.includes(x)), t);
    if (!fresh) continue;
    sh.tasks = sh.tasks.filter((x) => x !== fresh);
    gains.tasksDone.push({ title: fresh.title, reward: fresh.reward });
  }
  gains.tasksNew = added.filter((x) => sh.tasks.includes(x)).map((x) => ({ title: x.title, goal: x.goal, reward: x.reward }));
  while (sh.tasks.length > TASKS_MAX) sh.tasks.shift();
  // 清算名单：新仇人、还没还回去的账、这一集谁付了代价。
  for (const e of Array.isArray(r.enemy_add) ? r.enemy_add : []) {
    if (!isObj(e)) continue;
    const name = str(e.name, 12);
    if (!name || findByName(sh.enemies, name)) continue;
    if (sh.enemies.length >= ENEMIES_MAX) {
      // 名单满了：把最早清算掉的那个挪走给新对头腾位置；一个清算掉的都没有就不收。
      const gone = sh.enemies.filter((x) => x.status === 'done').sort((x, y) => int(x.turn, 0) - int(y.turn, 0))[0];
      if (!gone) continue;
      sh.enemies = sh.enemies.filter((x) => x !== gone);
    }
    sh.enemies.push({ name, role: str(e.role, 20), grudge: str(e.grudge, 60), tier: clamp(int(e.tier, 2), 1, 3), status: 'open', hits: 0, note: '', turn });
  }
  const HOW = { '打脸': 'hit', '重创': 'hit', '跪服': 'done', '清算': 'done', hit: 'hit', done: 'done' };
  for (const h of Array.isArray(r.enemy_hits) ? r.enemy_hits : []) {
    if (!isObj(h)) continue;
    const e = findByName(sh.enemies, h.name);
    const kind = HOW[str(h.how, 4)] || 'hit';
    if (!e) continue;
    e.hits = int(e.hits, 0) + 1;
    e.note = str(h.note, 24) || e.note;
    e.turn = turn;
    const wasDone = e.status === 'done';
    if (!wasDone) e.status = kind;
    gains.enemies.push({ name: e.name, how: str(h.how, 4) || (kind === 'done' ? '清算' : '打脸'), note: e.note, done: e.status === 'done', fresh: !wasDone });
  }
  const dir = isObj(sh.director) ? sh.director : { since: 0, bigSince: 0, recent: [], slights: [], hooks: [] };
  let slights = (Array.isArray(dir.slights) ? dir.slights : []).filter((s) => isObj(s) && s.who);
  // 这一集挨了打脸 / 清算的人，他欠的账就算还了。
  slights = slights.filter((s) => !gains.enemies.some((g) => g.name === s.who || g.name.includes(s.who) || s.who.includes(g.name)));
  for (const name of Array.isArray(r.slights_paid) ? r.slights_paid : []) {
    const n = str(name, 12);
    if (n) slights = slights.filter((s) => !(s.who === n || s.who.includes(n) || n.includes(s.who)));
  }
  for (const s of Array.isArray(r.slights) ? r.slights : []) {
    if (!isObj(s)) continue;
    const who = str(s.who, 12);
    const what = str(s.what, 30);
    if (!who || !what || slights.some((x) => x.who === who)) continue;
    slights.push({ who, what, turn });
  }
  slights = slights.slice(-4);

  // 同伴 / 手下。
  for (const a of Array.isArray(r.allies_add) ? r.allies_add : []) {
    if (!isObj(a)) continue;
    const name = str(a.name, 12);
    if (!name || findByName(sh.allies, name) || sh.allies.length >= ALLIES_MAX) continue;
    const ally = { name, role: str(a.role, 20), turn };
    sh.allies.push(ally);
    gains.allies.push({ name: ally.name, role: ally.role });
  }
  for (const name of Array.isArray(r.allies_remove) ? r.allies_remove : []) {
    const a = findByName(sh.allies, name);
    if (a) sh.allies = sh.allies.filter((x) => x !== a);
  }

  // 物资：按名字覆盖数量；数量写 0 / 空就是用光了。
  for (const it of Array.isArray(r.stock) ? r.stock : []) {
    if (!isObj(it)) continue;
    const name = str(it.name, 12);
    const qty = str(it.qty === undefined || it.qty === null ? '' : String(it.qty), 12);
    if (!name) continue;
    const old = sh.stock.find((x) => x.name === name);
    const gone = !qty || /^0\D*$/.test(qty);
    if (gone) { if (old) sh.stock = sh.stock.filter((x) => x !== old); continue; }
    if (old) { if (old.qty !== qty) { old.qty = qty; gains.stock.push({ name, qty }); } continue; }
    if (sh.stock.length >= STOCK_MAX) sh.stock.shift();
    sh.stock.push({ name, qty });
    gains.stock.push({ name, qty });
  }

  // 据点。
  const baseRaw = isObj(r.base) ? r.base : {};
  if (!isObj(sh.base)) sh.base = { name: '', level: 1, facilities: [] };
  const baseName = str(baseRaw.name, 14);
  if (baseName) sh.base.name = baseName;
  if (baseRaw.level_up === true && sh.base.level < 20) { sh.base.level += 1; gains.baseLevel = sh.base.level; }
  for (const f of Array.isArray(baseRaw.facilities_add) ? baseRaw.facilities_add : []) {
    const name = str(f, 12);
    if (!name || sh.base.facilities.includes(name)) continue;
    if (sh.base.facilities.length >= FACILITIES_MAX) sh.base.facilities.shift();
    sh.base.facilities.push(name);
    gains.facilities.push(name);
  }

  // 称号。
  const title = str(r.title_add, 12);
  if (title && !sh.titles.includes(title)) {
    if (sh.titles.length >= TITLES_MAX) sh.titles.shift();
    sh.titles.push(title);
    gains.title = title;
  }

  // 爽点：类型、烈度（0~3）、围观者最炸的一句、结尾钩子。
  const beat = BEAT_KEYS.includes(r.beat) ? r.beat : '';
  let thrill = clamp(int(r.thrill, beat ? 1 : 0), 0, 3);
  if (!beat) thrill = Math.min(thrill, 1);
  const crowd = str(r.crowd, 40);
  const epTitle = str(r.title, 14).replace(/^第\s*\d+\s*集[：:·\s]*/, '');
  const hook = str(r.hook, 40);

  // 等级与经验：正文里系统宣布了升级才升（记账给出新等级，或 level_up）；一集最多升 2 级，时光推进最多 5 级。
  const maxUp = c.timeSkip ? 5 : 2;
  const absLv = num(panel.level);
  let ups = Number.isFinite(absLv) && Math.round(absLv) > sh.level ? Math.round(absLv) - sh.level
    : (r.level_up === true ? 1 : clamp(int(r.level_up, 0), 0, maxUp));
  ups = clamp(ups, 0, Math.min(maxUp, LEVEL_MAX - sh.level));
  sh.exp = int(sh.exp, 0);
  const expBefore = sh.exp;
  if (ups > 0) {
    sh.level += ups;
    sh.exp = 0;
    gains.levelUp = { from: sh.level - ups, to: sh.level };
  }
  // 升级的固定成长：每升一级四项属性各自至少 +3；正文给得少就由系统补齐（结算卡会显示）。
  if (ups > 0) {
    for (const a of ATTRS) {
      const got = int(gains.attrs[a], 0);
      const need = LEVEL_GROWTH * ups;
      if (got < need) { sh.attrs[a] = int(sh.attrs[a], ATTR_START) + (need - got); gains.attrs[a] = need; }
    }
  }
  // 升到了解锁等级：系统成长路线上的功能点亮。
  gains.unlocks = [];
  // 路线走完之后的系统进阶：正文里系统新解锁的功能（记账给 unlock_add），接在路线后面。
  if (isObj(r.unlock_add) && Array.isArray(sh.unlocks) && sh.unlocks.every((u) => sh.level >= u.level)) {
    const name = str(r.unlock_add.name, 10);
    const lastLv = sh.unlocks.length ? sh.unlocks[sh.unlocks.length - 1].level : 0;
    // 系统进阶隔几级才有一次：写手集集都想解锁新功能，收得太勤就不值钱了。
    if (name && !sh.unlocks.some((u) => u.name === name) && sh.unlocks.length < UNLOCKS_MAX && sh.level >= lastLv + 3) {
      sh.unlocks.push({ level: sh.level, name, desc: str(r.unlock_add.desc, 30), turn: 0 });
    }
  }
  for (const u of Array.isArray(sh.unlocks) ? sh.unlocks : []) {
    if (!u.turn && sh.level >= u.level) { u.turn = turn || 1; gains.unlocks.push({ name: u.name, desc: u.desc, level: u.level }); }
  }
  // 清算了名单上的人、或一口气连升两级以上：一定是大爽点。
  if (gains.enemies.some((e) => e.done && e.fresh) || ups >= 2) thrill = 3;
  const gainedSomething = used > 0 || gains.skills.length > 0 || gains.stock.length > 0 || gains.allies.length > 0;
  // 升级了而记账把升级前的经验原样抄了回来（正文没写新一级的经验）：按 0 算，不把旧经验带进新的一级。
  const rawExp = num(panel.exp);
  const absExp = ups > 0 && Math.round(rawExp) === expBefore ? 0 : rawExp;
  if (Number.isFinite(absExp) && absExp >= 0 && (ups > 0 || Math.round(absExp) > sh.exp)) {
    // 正文写了经验：照正文（不超过这一级的上限；满了由导演安排下一集升级）。
    const before0 = sh.exp;
    sh.exp = clamp(Math.round(absExp), 0, expNeed(sh.level));
    gains.exp = ups > 0 ? sh.exp : sh.exp - before0;
  } else {
    // 正文没写经验：引擎按这一集发生的事给，保证两三集稳稳升一级。
    let exp = 20 + thrill * 15 + gains.tasksDone.length * 30 + gains.enemies.length * 20 + (gainedSomething ? 10 : 0);
    if (c.timeSkip) exp *= 2;
    const before1 = sh.exp;
    sh.exp = Math.min(sh.exp + exp, expNeed(sh.level));
    gains.exp = sh.exp - before1; // 记实际入账的（满格时多出来的不算）
  }

  // 累计拿到的经验（只增不减，升级不清零）：战力按它算一点，升级时不会被「经验清零」抵掉涨幅。
  sh.expTotal = Math.max(0, int(sh.expTotal, 0)) + Math.max(0, int(gains.exp, 0));

  // 高光时刻：够劲的爽点记一笔，面板里能回看、能跳回那一集。
  if (beat && thrill >= 2) {
    sh.moments.push({ turn, beat, crowd, thrill });
    sh.moments[sh.moments.length - 1].title = epTitle;
    if (sh.moments.length > MOMENTS_MAX) sh.moments = sh.moments.slice(-MOMENTS_MAX);
  }

  // 下一集的选项（三种口味）。
  const choices = normChoices(r.choices);
  sh.choices = choices; // 记账失败或没给选项时清空，不让上一集的旧选项留在界面上

  // 导演账本。
  const recent = (Array.isArray(dir.recent) ? dir.recent : []).concat(beat ? [beat] : []).slice(-4);
  const hooks = (Array.isArray(dir.hooks) ? dir.hooks : []).concat(hook ? [hook] : []).slice(-3);
  // 上一集没交代清楚的尾巴（记账顺手挑的）：只留给下一集圆一次。
  const loose = [];
  for (const x of Array.isArray(r.loose_ends) ? r.loose_ends : []) {
    const s = str(x, 40);
    if (s && !loose.includes(s)) loose.push(s);
    if (loose.length >= 2) break;
  }
  const beatCounts = Object.assign({}, isObj(dir.beatCounts) ? dir.beatCounts : {});
  if (beat) beatCounts[beat] = int(beatCounts[beat], 0) + 1;
  // 这一集结尾的现场（记账照正文抄）：下一集从这里接，防止人和东西凭空出现、主角瞬移。
  const stRaw = isObj(r.stage) ? r.stage : {};
  const stage = {
    where: str(stRaw.where, 20),
    who: (Array.isArray(stRaw.who) ? stRaw.who : []).map((x) => str(x, 12)).filter(Boolean).slice(0, 6),
    doing: str(stRaw.doing, 40),
  };
  sh.director = {
    stage: (stage.where || stage.who.length || stage.doing) ? stage : null,
    beatCounts,
    loose,
    enemySince: gains.enemies.length ? 0 : int(dir.enemySince, 0) + 1,
    lastChars: int(c.chars, 0),
    lvSince: ups > 0 ? 0 : int(dir.lvSince, 0) + 1,
    dayTurns: c.dayChanged ? 0 : int(dir.dayTurns, 0) + 1,
    since: thrill >= 2 ? 0 : int(dir.since, 0) + 1,
    bigSince: thrill >= 3 ? 0 : int(dir.bigSince, 0) + 1,
    recent,
    slights,
    hooks,
  };

  // 灾变节点：到了日子的、这一集被章节推着提前降临的，都记为已发生。
  if (isObj(sh.doom)) {
    const forced = c.doomForced === true ? 1 : 0;
    sh.doom.done = clamp(Math.max(doomDone(sh, c.day), int(sh.doom.done, 0) + forced), 0, sh.doom.timeline.length);
  }
  sh.powerPeak = powerOf(sh);
  const after = { power: sh.powerPeak, level: sh.level, points: sh.points };
  gains.beat = beat;
  gains.beatName = beat ? BEATS[beat].name : '';
  gains.thrill = thrill;
  gains.crowd = crowd;
  gains.epTitle = epTitle;
  gains.hook = hook;
  gains.expNow = sh.exp;
  gains.expNeed = expNeed(sh.level);
  gains.power = { from: before.power, to: after.power };
  gains.rank = { from: rankOf(before.power), to: rankOf(after.power) };
  sh.last = gains;
  return { shuang: sh, gains };
}

// 灾变时间表上已经发生了几个节点：到了日子的算，被章节推着「提前降临」的也算（doom.done 只增不减）。
function doomDone(sh, day) {
  const tl = sh && sh.doom && Array.isArray(sh.doom.timeline) ? sh.doom.timeline : [];
  const byDay = tl.filter((t) => t.day <= int(day, 1)).length;
  return clamp(Math.max(byDay, int(sh && sh.doom && sh.doom.done, 0)), 0, tl.length);
}

// 插图省着画：爽剧模式几乎每集记账都说「值得画」，一天四五十集就把免费出图额度用完了。
// 只在大场面（升级、了结仇人、3 星爽点）和单数集画，别的集不画。
// opts = { level: 这一集之前的等级, timeSkip }：时光推进的集引擎会强制出图，这里也算大场面。
function sceneForTurn(scene, sys, turn, opts) {
  if (!isObj(scene) || scene.draw !== true) return scene;
  const r = isObj(sys) ? sys : {};
  const o = opts || {};
  if (o.timeSkip) return scene;
  const newLv = isObj(r.panel) ? num(r.panel.level) : NaN;
  const lvUp = r.level_up === true || int(r.level_up, 0) > 0 || (Number.isFinite(newLv) && Number.isFinite(Number(o.level)) && newLv > Number(o.level));
  const big = int(r.thrill, 0) >= 3 || lvUp
    || (Array.isArray(r.enemy_hits) && r.enemy_hits.some((h) => isObj(h) && /跪服|清算/.test(String(h.how || ''))));
  if (big || int(turn, 0) % 2 === 1) return scene;
  return Object.assign({}, scene, { draw: false });
}

// ---- 章末战报 ----
// 一章收住时给玩家看的成绩单：这一章战力和等级涨了多少、清算了谁、出了几次名场面。
// 返回 { report, shuang }：report 挂在这一章的公开回顾上；shuang 带着新的章节起点记号。
function chapterReport(prev, entry) {
  const sh = JSON.parse(JSON.stringify(prev));
  const from = int(entry && entry.fromTurn, 1);
  const to = int(entry && entry.toTurn, from);
  const mark = isObj(sh.chapterMark) ? sh.chapterMark : { power: 100, level: 1 };
  const inRange = (t) => int(t, 0) >= from && int(t, 0) <= to;
  const moments = sh.moments.filter((m) => inRange(m.turn));
  const best = moments.slice().sort((a, b) => (b.thrill - a.thrill) || (b.turn - a.turn))[0] || null;
  const report = {
    powerFrom: int(mark.power, 100),
    powerTo: powerOf(sh),
    levelFrom: int(mark.level, 1),
    levelTo: sh.level,
    cleared: sh.enemies.filter((e) => e.status === 'done' && inRange(e.turn)).map((e) => e.name).slice(0, 6),
    slapped: sh.enemies.filter((e) => e.status === 'hit' && inRange(e.turn)).map((e) => e.name).slice(0, 6),
    moments: moments.length,
    best: best ? { turn: best.turn, title: best.title || '', crowd: best.crowd || '' } : null,
  };
  sh.chapterMark = { power: report.powerTo, level: sh.level, turn: to };
  return { report, shuang: sh };
}

// ---- 公开视图 ----
// 面板要的都给；导演账本（节奏计数、没还的账、用过的钩子）是作者笔记，不公开。
function publicShuang(state) {
  if (!isShuang(state)) return undefined;
  const sh = state.shuang;
  const day = state.clock && Number.isSafeInteger(state.clock.day) ? state.clock.day : 1;
  // 末日时间表：已经发生的全公开；还没发生的只露最近的一件（主角「记得」的），其余不剧透。
  const doneCount = doomDone(sh, day);
  const timeline = (sh.doom && Array.isArray(sh.doom.timeline) ? sh.doom.timeline : [])
    .filter((t, i) => i <= doneCount)
    .map((t, i) => ({ day: t.day, event: t.event, past: i < doneCount }));
  return {
    v: 1,
    pack: sh.pack,
    opener: sh.opener,
    system: { name: sh.system.name, persona: sh.system.persona, core: sh.system.core, currency: sh.system.currency },
    level: sh.level,
    exp: sh.exp,
    expNeed: expNeed(sh.level),
    power: powerOf(sh),
    rank: rankOf(powerOf(sh)),
    unlocks: (Array.isArray(sh.unlocks) ? sh.unlocks : []).map((u) => ({ level: u.level, name: u.name, desc: u.desc, unlocked: sh.level >= u.level, turn: u.turn || 0 })),
    attrs: Object.assign({}, sh.attrs),
    attrBase: ATTR_START,
    points: sh.points,
    skills: sh.skills.map((s) => ({ name: s.name, grade: s.grade, desc: s.desc, turn: s.turn })),
    tasks: sh.tasks.map((t) => ({ title: t.title, goal: t.goal, reward: t.reward, turn: t.turn })),
    enemies: sh.enemies.map((e) => ({ name: e.name, role: e.role, grudge: e.grudge, tier: e.tier, status: e.status, hits: e.hits, note: e.note, turn: e.turn })),
    allies: sh.allies.map((a) => ({ name: a.name, role: a.role, turn: a.turn })),
    base: { name: sh.base.name, level: sh.base.level, facilities: sh.base.facilities.slice() },
    stock: sh.stock.map((x) => ({ name: x.name, qty: x.qty })),
    titles: sh.titles.slice(),
    moments: sh.moments.map((m) => ({ turn: m.turn, title: m.title || '', beat: m.beat, beatName: (BEATS[m.beat] || {}).name || '', crowd: m.crowd, thrill: m.thrill })),
    choices: (Array.isArray(sh.choices) ? sh.choices : []).map((c) => ({ tone: c.tone, text: c.text })),
    doom: { name: sh.doom.name, timeline },
    last: sh.last || null,
  };
}

// ---- 提示词：建世界 ----

const WORLD_RULES = [
  '你是互动爽剧《无限世界·爽剧模式》的开局架构师。这一类故事是「末世 + 系统」：主角绑定了只有自己看得见的系统，一步步变强，把看不起他、害过他的人一个个清算。读者扮演主角，每一集自己决定主角做什么。只输出一个 JSON 对象，不要任何解释。',
  '输出 JSON：',
  '{"genre":"game",',
  ' "bible":{"title":"剧名（≤14 字，短剧式的直白剧名，带上卖点）","tone":"一句话基调","rules":["世界规则 x3~4，≤30 字"],',
  '  "places":[{"name","desc"} x3~4],"factions":[{"name","desc","stance"} x2~3],',
  '  "npcs":[{"name","role","desc","look","want","voice"} x5~7],',
  '  "start":{"place":"开场地点","period":"清晨|午后|黄昏|深夜","situation":"开场戏","items":["起始物品 x2~3"],"items_info":{"物品名":{"desc","type"}},"facts":["关键事实 x2~3，≤30 字"]},',
  '  "prologue":{"world":"…","me":"…","goal":"…","now":"…"},"eventThemes":["x6"]},',
  ' "apex":{"title":"隐藏长期目标","hint":"一句暗示","condition":{"attrs":{"声望":30}}},',
  ' "hero":{"name":"主角名","appearance":"一句外貌","look":"给画师看的外貌 ≤40 字","voice":"主角说话的腔调 ≤20 字"},',
  ' "shuang":{"system":{"name":"系统名 ≤10 字","persona":"系统说话的口吻 ≤24 字","core":"系统的核心玩法，一句话 ≤60 字","currency":"系统货币名 ≤4 字"},',
  '  "skills":[{"name":"≤8 字","grade":"F|E|D","desc":"≤30 字"}],',
  '  "first_task":{"title":"≤12 字","goal":"≤40 字","reward":"≤30 字，写具体"},',
  '  "unlocks":[{"level":3,"name":"≤8 字","desc":"≤24 字"},{"level":5,…},{"level":8,…},{"level":12,…}],',
  '  "first_choices":[{"tone":"狠","text":"≤24 字"},{"tone":"阴","text":"≤24 字"},{"tone":"稳","text":"≤24 字"}],',
  '  "base":{"name":"主角的落脚点 ≤10 字"},',
  '  "enemies":[{"name":"和 npcs 里的名字一致","role":"和主角的关系 ≤14 字","grudge":"他对主角做过什么 ≤50 字","tier":1}],',
  '  "doom":{"name":"这场末日叫什么 ≤10 字","timeline":[{"day":1,"event":"≤30 字"}]}}}',
  '要求：',
  '0. 全部用大白话：短句，直说，不用比喻和形容词堆砌，不用生僻词；像短剧的旁白和台词，一听就懂。人名用常见的现代中文名（两到三个字），地名、据点名、系统名都要朴素直白（如「天誉小区」「顶楼的家」「末日仓储系统」），不要造怪词。',
  '1. 主角开局处在被人踩的位置（被背叛、被看轻、被排挤），但读者一上来就握着别人没有的东西——系统，以及（如果是重生）对未来的记忆。主角只在开场戏之前受气，从第一集起不再吃哑巴亏。',
  '2. shuang.enemies 给 4~5 个要清算的人，必须分三层：tier 1 给 2 个，是身边的小人（势利的亲戚、抢功的同事、翻脸的邻居、劈腿的前任），两三集内就能打脸；tier 2 给 1~2 个，是有点势力的（小头目、管事的、夺走主角一切的那个人）；tier 3 只给 1 个，是幕后或最强的对头，开局够不着。每个人的 grudge 要具体、让人看了就来气（抢了什么、当众说过什么、怎么害的），一句话说清。他们全部要出现在 bible.npcs 里（名字一致），voice 写出各自的嚣张法；npcs 里另外给 2 个可以成为同伴的人：一个是被别人看轻但有真本事的（医生、技师、退伍兵这类），一个是真心对主角好、上一世或此前帮过他的人（可以是让人眼前一亮的异性）。',
  '3. shuang.system：系统只有主角看得见；persona 是它说话的口吻（如「冷冰冰的机械音，偶尔毒舌」「热情过头的客服腔」）；core 写清怎么变强，要简单到一句话能懂（如「击杀怪物得进化点，自由加点；完成任务开宝箱」「收纳的物资越多，仓库和安全屋等级越高」）。skills 给 1 个开局技能（新手礼包里的，品级 F~D，名字直白）。first_task 是系统发的第一个任务：马上能动手、一集就能完成，奖励写具体数字（如「力量 +3，生存点 +100」）。系统面板的属性固定是四项：力量、敏捷、体质、精神（普通成年人各 10），奖励里提到属性时只用这四个名字。',
  '3b. shuang.first_choices 是开场戏结束后主角可以马上做的三件事，以「你」的口吻写成可以直接执行的一句行动，贴着开场戏的结尾：「狠」= 正面硬刚、当场立威；「阴」= 扮猪吃虎、设局让对方自己跳坑；「稳」= 先发育（囤货、升级、建据点、完成第一个任务）。',
  '3c. shuang.unlocks 是系统的成长路线：主角升到 3、5、8、12 级时系统各解锁一项新功能（如 商城、抽奖、自动防御、领域），一项比一项厉害，贴合这个系统的核心玩法，名字直白，desc 一句话说清它能干什么。',
  '4. shuang.doom.timeline 给 5~7 个由近到远的灾变节点（第几天发生什么，一次比一次狠，每条一句大白话）。重生或提前知情的开局，第一个节点放在第 3~7 天（给主角留出准备的时间）；灾变当天开场的，第一个节点就是第 1 天。start.facts 里写上最近的一个节点。',
  '5. bible.start.situation 是开场戏，150~230 字，用第二人称「你」，分成几个短段（段与段之间用 \\n\\n）：第一段三四句写完主角此前的憋屈或上一世的死法，只点一两个害他的人的名字，写他们做的最扎心的那一个动作或那一句话；第二段写此刻（「再睁眼，你回到了……」或灾变刚刚开始）；然后是系统绑定——用单独成行的【叮！……】写两三条（绑定成功、新手礼包里具体有什么）；最后一两句把第一件可以马上动手的事送到主角眼前（手机响了、门被敲响、货架就在眼前）。JSON 字符串里换行一律写成 \\n。',
  '6. prologue 四段给读者看，每段都是大白话：world = 这场末日是什么样的（2~3 句）；me = 你是谁、之前有多憋屈、现在手里握着什么（2~3 句，用「你」）；goal = 你要什么（活下去、变强、让那些人付出代价，1~2 句）；now = 眼下该做的第一件事（1~2 句，和 start.situation 的结尾一致）。',
  '7. npcs[].role / desc / voice 只写能公开看见的；暗地里的打算写进 want。look 是给画师看的外貌（≤40 字，只写看得见的）。每个人的 voice 要明显不同（≤16 字），只写风格，不写「句尾加某个字」这类机械规则。',
  '8. bible.title 是短剧式的直白剧名，带上卖点（如「全球冰封：我的仓库无限大」「末日降临，我靠加点无敌」），不要文艺腔。start.period 只能是 清晨 / 午后 / 黄昏 / 深夜，和开场戏的天色一致。eventThemes 给 6 个这场末日里会发生的大事类型。玩家给了主角姓名就原样用。',
].join('\n');

function buildWorldMessages(seed, input) {
  const i = input || {};
  const user = [
    '开局设定：' + String(seed == null ? '' : seed),
    '主角姓名：' + (i.name || '（玩家没写，请起一个）') + '；形象：' + (i.appearance || '（玩家没写）'),
    i.identity ? '玩家补充（主角是谁 / 想清算谁 / 想要什么样的系统）：' + i.identity : '',
  ].filter(Boolean).join('\n');
  return [
    { role: 'system', content: WORLD_RULES },
    { role: 'user', content: user },
  ];
}

// 建世界输出的修补（原地改 parsed）：apex 缺了给一个默认的；bible 被摊平在顶层（有 start / npcs）就收回去。
// 返回 true 表示现在有可用的 bible（带开场戏）。
function repairWorldOutput(parsed) {
  if (!isObj(parsed)) return false;
  if (!isObj(parsed.bible) && isObj(parsed.start) && Array.isArray(parsed.npcs)) {
    const bible = {};
    for (const k of ['title', 'tone', 'rules', 'places', 'factions', 'npcs', 'start', 'prologue', 'eventThemes']) {
      if (parsed[k] !== undefined) bible[k] = parsed[k];
    }
    parsed.bible = bible;
  }
  if (!isObj(parsed.apex)) parsed.apex = { title: '末世之主', hint: '活到最后，站到最高处', condition: { attrs: { 声望: 30 } } };
  // shuang 段被写进了 bible 里面：提出来。
  if (!isObj(parsed.shuang) && isObj(parsed.bible) && isObj(parsed.bible.shuang)) {
    parsed.shuang = parsed.bible.shuang;
    delete parsed.bible.shuang;
  }
  if (!isObj(parsed.hero) && isObj(parsed.bible) && isObj(parsed.bible.hero)) parsed.hero = parsed.bible.hero;
  const b = parsed.bible;
  return isObj(b) && isObj(b.start) && typeof b.start.situation === 'string' && b.start.situation.trim().length > 20;
}

// ---- 提示词：隐藏大纲 ----

const OUTLINE_NOTE = [
  '【爽剧模式的大纲】这是一部「末世 + 系统」的互动爽剧，读者要的是：一步步看得见的变强，和把清算名单上的人一个个收拾掉。',
  '· 一章就是一场完整的清算或一次危机：对头先把话说满、把事做绝（铺垫），主角反手碾压，章末把账算清——每章至少一个大爽点，章末再让更强的对头或更大的危机露头。',
  '· 前 3 章按清算名单由弱到强排：第 1 章收拾身边的小人并站稳脚（落脚点、第一批物资、第一次升级），第 2 章对上有点势力的，第 3 章主角的名声传开、更大的势力找上门。',
  '· 灾变时间表是天然的倒计时：每章至少踩中一个灾变节点，主角因为早有准备而占尽便宜，不信他的人付出代价。',
  '· 主角不吃哑巴亏：对头可以嚣张、可以人多势众，但每一章里主角都是赢的那个；最低谷（volume.low）写成「局面最险」，而不是「主角被打落谷底」。',
  '· 场面要够大：争的是整仓的物资、一栋楼、一个据点、一条命，不是几包泡面、一次漏水这种邻里口角；小人物可以用小事挑衅，但主角的回击和收获必须是大的。',
  '· 时间要走得快：一章通常跨一到三天，重生类的开局在第 1 章末或第 2 章就让灾变降临——囤货和准备写最痛快的几场就够了，不要一天掰成十集。',
  '· avoid 最多 2 条，只写这一章还不能揭开的谜底（如幕后的人是谁）；不许写「不暴露能力」「不靠系统」「不一次打死谁」这类束手束脚的限制——能不能、要不要，由读者的行动定。',
].join('\n');

function tropesText(sh) {
  return tropesOf(sh).map((x) => '· ' + x).join('\n');
}

function notesText(state) {
  if (!isShuang(state)) return '';
  const sh = state.shuang;
  const lines = [
    '系统「' + sh.system.name + '」：' + sh.system.core + '（口吻：' + sh.system.persona + '；货币：' + sh.system.currency + '）',
    '清算名单：' + (sh.enemies.map((e) => e.name + '（' + (e.role || '') + '，第 ' + e.tier + ' 层' + (e.status === 'done' ? '，已清算' : (e.status === 'hit' ? '，已被打脸 ' + e.hits + ' 次' : '')) + '）：' + e.grudge).join('；') || '（暂无）'),
    '灾变「' + sh.doom.name + '」时间表：' + (sh.doom.timeline.map((t) => '第 ' + t.day + ' 天 ' + t.event).join('；') || '（未定）'),
  ];
  if (sh.allies.length) lines.push('主角的同伴：' + sh.allies.map((a) => a.name + '（' + (a.role || '') + '）').join('、'));
  lines.push('这类故事的名场面素材（按读者实际走的方向取用，不必全用）：\n' + tropesText(sh));
  return lines.join('\n');
}

// ---- 提示词：写正文 ----
// 篇幅：目标是每集 900~1200 字。实测模型总比要求多写四到八成，所以提示词里写的是 500~750 字。

const WRITER_RULES = [
  '1. 用第二人称「你」写主角。这是短剧，不是长篇：每集 500~750 字（大约 16~22 个短段落），750 字是硬上限——写到 650 字还没到钩子，立刻用两三句收住。前情里有的集写长了，不要学它们的长度。一集只写一场戏：一个地点、一次交锋或一次大收获，写完就接钩子；读者的行动里有好几件事时，挑最爽的那一件写足，其余一两句带过。短剧的节奏：头两句就进事，不铺垫天气和心情；对白多、段落短，关键的一句话单独成段。',
  '2. 读者这回合的行动，这一集就写出结果，而且要比读者想的更顺、更狠、收获更大。「超出预期」指的是这件事的结果更好，不是换一件事做：读者说先踩点、明天再动手，就写踩点（踩出意外之喜、顺手捞到一笔），不要替他当场动手；读者说放人，就放。把主角做了什么写进正文——不看读者的输入也能读懂。主角说话做事干脆，不犹豫、不说教、不自我怀疑；读者没写的重大决定不替他做。',
  '3. 每集一个主爽点（见任务书），写足三步：① 对方先把话说满、把姿态摆足；② 事实当场摆出来，快，不拖；③ 反应——在场的人怎么看、怎么改口、怎么后怕，给具体的人、具体的一句话（「他……他一只手就……」「哥，刚才是我嘴贱」），不要只写「众人震惊」。对头不能一吓就软：先让他硬撑、加码、叫人或亮出倚仗，再被彻底压下去——至少一个来回，压制的过程要写出来。',
  '4. 兑现必须在这一集之内：铺垫（对方嚣张、设局、试探、探路）最多占前三分之一，后面必须写到结果当场落地——对方栽了、东西到手了、局收网了。不许整集都在观察、套话、对峙而没有结果；悬念只留给最后两三句的钩子。读者选的是设局、扮猪吃虎这类迂回的做法，也要在这一集就让对方跳进坑里、当场现形。',
  '5. 发育的集（囤货、升级、建设、练级、开箱）也要有人看见：安排一个见证的人——邻居、路人、同伴、对头的眼线、送货的师傅——亲眼看到成果并给出反应（眼馋、不信、改口、回去报信）；新到手的能力、设施、装备当场用一次，用一件具体的事证明它有多强。不要一整集只有主角一个人和系统提示。',
  '6. 场面要大，别写成邻里口角：争的是整仓的物资、一栋楼、一个据点、一条命；小人可以拿小事挑衅，主角的回击和收获必须是大的、看得见的。',
  '7. 主角不吃哑巴亏：对头可以嚣张、可以人多，但这一集结束时占便宜的必须是主角。真要写主角受挫，只能写成结尾的钩子，下一集就还回去。',
  '8. 系统是主角独有的：系统提示单独成行，写成【叮！……】或【系统：……】，口吻按任务书里的设定。每集 2~5 条，只在要紧处出现，别连刷一长串：同类的收获合并成一条，一条里最多列三四样，挑最值钱、数量最吓人的写（【收纳完成：冻肉 3 吨、大米 5 吨、矿泉水 2000 桶……共计 12 吨】）。系统的设定前后一致（说了无限仓库就别再写剩余空间）。',
  '9. 每集至少一样已经到手的收益（只发布新任务不算），写进系统提示里结算清楚，带数字：属性、技能、成批的物资、据点设施、新的同伴、系统货币——哪怕这一集读者只是在说话、在等。所有数值从任务书的面板接着往上写，变了就写出新值（【力量 +3：12→15】【经验 +60：90/100】）；升一级要的经验按面板，一集最多升一级，升级后经验从 0 重新攒；每升一级，系统固定给四项属性各 +3（写进升级提示里，另外的奖励再加）；属性奖励直接加到四项属性上，不发「自由属性点」「待分配点」这类要读者自己记的东西（面板上没有这一栏）——读者说要加点，就拿这一集的奖励或系统货币当场加，写出加完的新值；不要写「战力」的数字和战力榜的具体名次（面板会自己算）。',
  '10. 奖励要换花样，别每集都是「属性 +N」：新技能、老技能升品、称号、据点的新设施、手下觉醒新本事、稀有装备、新地盘、系统的新功能，轮着来；越往后奖励越要配得上主角的身份（开局是一箱饼干，后期是一座仓库、一支队伍）。',
  '11. 变强要看得见：数值涨了，马上用一件具体的事比出来——以前搬不动的现在单手拎，以前要躲的现在一脚踹飞；别人为半瓶水拼命，主角的仓库按吨算。',
  '12. 账要算到底：同一个对头被收拾过两三次之后，就该有个了结（死、废、跪服、被自己人抛弃、滚出这片地方），不要让每个对头都放一句「你等着」然后跑掉、下次再来。名单上的人一个个划掉，才有清算的痛快。',
  '13. 对头要让人来气：嘴脸具体（抢功、克扣、当众羞辱、翻脸不认人），台词嚣张但像真人说的；挨了收拾之后的狼狈也要具体。',
  '14. 时间走得快：眼前的事办完了、接下来没有要紧的戏，就用一句话把时间往前推（「当天夜里」「第三天一早」），直接落到下一个有戏的时刻；准备、赶路、等待不展开写。时间、地点和前文连贯。',
  '15. 钱、车、人手这类现实条件，用一句话交代来路（刷卡、贷款、卖房、系统给的），别凭空冒出来。',
  '16. 前后要接得上：这一集的开头必须接住上一集结尾的钩子（钩子里来的人、响的电话、出的事，先交代清楚）；第一次出场的人用半句话交代他是谁、和主角什么关系；前情里已经被收拾服帖的人，不要没有缘由地又硬气起来。',
  '17. 人和线头都别太多（越往后越要守住）：一集里新出场的有名字的人最多一个；台面上同时活跃的对头不超过两个，别的先放一放；不要每集再开一条新线、再冒一个新势力——钩子优先从清算名单上的人、进行中的任务和下一个灾变节点里出。爽剧要的是一件事干脆利落地办完，不是越缠越多的谜团。数量、人数、时间前后要一致。',
  '18. 只写主角看得见、听得见的；系统和作者笔记里读者还不知道的东西，第一次出现时要让主角当场得知或想起。',
  '19. 去掉 AI 腔：不用「缓缓、淡淡、微微、仿佛」这类词，段尾不加感悟，不解释爽点的意义，不写「你知道，从这一刻起……」这种旁白。',
  '20. 结尾停在钩子上（见任务书）：一句话、一个人、一条系统提示，让人非看下一集不可；不出选择题，不做总结。钩子是新的麻烦或诱惑，不是这一集没写完的后半截：这一集的主爽点必须在钩子之前落地、结算完。',
  '21. 只输出正文：不要标题、不要「第几集」、不要说明文字、不要 JSON。',
].join('\n');

function writerSystem(state, opts) {
  const b = (state && state.bible) || {};
  const hero = (state && state.character && state.character.name) || '主角';
  return [
    '你是互动爽剧《' + (b.title || '无题') + '》的编剧，这部剧是「末世 + 系统」的短剧式爽文。一位读者扮演主角' + hero + '，每一集告诉你主角要做什么，你接着写这一集。读者来这里只为一件事：爽——看自己一步步变强，看那些踩过自己的人一个个付出代价。',
    '【写作准则】',
    WRITER_RULES,
    opts && opts.intimacy ? '【亲密关系】\n' + opts.intimacy : '',
  ].filter(Boolean).join('\n');
}

function panelText(sh) {
  const need = expNeed(sh.level);
  const lines = [
    '系统「' + sh.system.name + '」（口吻：' + sh.system.persona + '）：' + sh.system.core,
    '当前面板：Lv.' + sh.level + '（经验 ' + sh.exp + '/' + need + '，升到 Lv.' + (sh.level + 1) + ' 之后下一级需要 ' + expNeed(sh.level + 1) + '）；' + ATTRS.map((a) => a + ' ' + sh.attrs[a]).join('、') + '（普通成年人各 ' + ATTR_START + '）；' + sh.system.currency + ' ' + sh.points,
  ];
  const unlocks = Array.isArray(sh.unlocks) ? sh.unlocks : [];
  const got = unlocks.filter((u) => sh.level >= u.level);
  const nextUnlock = unlocks.find((u) => sh.level < u.level);
  if (got.length) lines.push('系统已解锁的功能：' + got.map((u) => u.name + '（' + u.desc + '）').join('；'));
  if (nextUnlock) lines.push('下一个要解锁的功能：Lv.' + nextUnlock.level + '「' + nextUnlock.name + '」（' + nextUnlock.desc + '）——还没解锁，主角现在不能用。');
  // 战力榜名次只在界面上显示，不告诉写手：实测写手会自己编名次数字，还把升降写反。
  if (sh.skills.length) lines.push('技能：' + sh.skills.map((s) => s.name + '（' + s.grade + ' 级' + (s.desc ? '，' + s.desc : '') + '）').join('；'));
  if (sh.tasks.length) lines.push('进行中的任务：' + sh.tasks.map((t) => '「' + t.title + '」' + t.goal + (t.reward ? '，奖励：' + t.reward : '')).join('；'));
  if (sh.base && (sh.base.name || sh.base.facilities.length)) lines.push('据点：' + (sh.base.name || '落脚点') + ' Lv.' + sh.base.level + (sh.base.facilities.length ? '（' + sh.base.facilities.join('、') + '）' : ''));
  if (sh.stock.length) lines.push('囤的物资：' + sh.stock.map((x) => x.name + ' ' + x.qty).join('、'));
  if (sh.allies.length) lines.push('同伴：' + sh.allies.map((a) => a.name + '（' + (a.role || '') + '）').join('、'));
  if (sh.titles.length) lines.push('称号：' + sh.titles.join('、'));
  return lines.join('\n');
}

function enemiesText(sh) {
  if (!sh.enemies.length) return '';
  const open = sh.enemies.filter((e) => e.status !== 'done');
  const done = sh.enemies.filter((e) => e.status === 'done');
  const lines = [];
  if (open.length) lines.push('清算名单（还没算完的）：' + open.map((e) => e.name + '（' + (e.role || '') + '，第 ' + e.tier + ' 层' + (e.hits ? '，已被打脸 ' + e.hits + ' 次' : '') + '）——' + e.grudge).join('；'));
  if (done.length) lines.push('已经清算的：' + done.map((e) => e.name + (e.note ? '（' + e.note + '）' : '')).join('、') + '。他们已经出局：死了的不会再出现，废了的、服了的翻不了身，不许再让他们以对头的身份登场，最多作为反面例子被人提起。');
  return lines.join('\n');
}

// 读者这一集是不是想歇着 / 享受 / 躲清静（不想打）：导演就不往他面前塞交锋。
const QUIET_RE = /什么都不(?:干|做|想)|啥也不干|不打了|不想打|歇|休息|睡(?:觉|一觉|个)|躺(?:平|着|一会|下来|在床|在沙发)|发呆|放松|摸鱼|泡澡|洗个?澡|吃火锅|吃(?:顿|点)?(?:好的|饭|夜宵)|喝(?:茶|酒|咖啡)|看(?:电影|剧|书|风景|雪|外面的人|别人)|躲(?:起来|一躲|清静|着)|避(?:一避|风头)|等(?:这阵)?风头|享受|过(?:二人世界|小日子)|陪(?:她|他|家人|孩子)|约会|散步|聊聊天|叙旧/;
function isQuietAction(action) {
  return QUIET_RE.test(String(action == null ? '' : action));
}

// 读者这一集是在闷头发育（囤货、升级、建设、练级、开箱）：这类集容易写成主角一个人对着系统提示，旁人反应最淡。
const BUILD_RE = /囤|扫货|收纳|升级|加固|改造|扩建|建(?:造|设|起|个|一)|修(?:好|墙|门|车)|练(?:级|功|手)|刷(?:级|怪)|开(?:箱|宝箱)|抽奖|清点|整理|布置|加点|种(?:菜|地|田)|招(?:人|募)|发育/;
function isBuildAction(action) {
  return BUILD_RE.test(String(action == null ? '' : action));
}

// 导演：这一集的节拍。返回 { panel, enemies, doom, beats:[…], ending }，由 prompts.buildWriterMessages 拼进任务书。
// ctx = { nextTurn, chapterTurn, timeSkip }
function directorBrief(state, ctx) {
  const sh = state.shuang;
  const c = ctx || {};
  const turn = int(c.nextTurn, (state.turn || 0) + 1);
  const dir = isObj(sh.director) ? sh.director : {};
  const quiet = !c.timeSkip && isQuietAction(c.action);
  const since = int(dir.since, 0);
  const bigSince = int(dir.bigSince, 0);
  const recent = Array.isArray(dir.recent) ? dir.recent : [];
  const beats = [];

  // 永远第一条：玩家的行动先兑现。
  beats.push('读者的行动永远先写、写足，而且结果要超出读者的预期；下面的安排只能顺着这个行动发生，对不上的就留到下一集，绝不让别人抢戏，也不替主角拿主意。');

  // 读者想歇着：这一集的爽点只在「看别人狼狈」里找，不安排上门的交锋。
  if (quiet) {
    beats.push('读者这一集想歇着、享受或躲清静：就写这个，主角从头到尾不用起身、不用出门。但歇着也要爽——写成「不出门的打脸」：① 主角这边热饭热水、稳如泰山，写两三个让人眼馋的具体细节；② 同一时刻别人的狼狈自己送上门——隔着门、对讲机、监控或群消息，当初笑话他的人先嚣张、道德绑架或哀求；③ 主角不起身就让对方当场破防：一句话回绝、往群里发一张照片、按一下开关（断他的电、锁死门、启动据点的防御），旁人在群里或门外的反应要有具体的一句话；④ 系统发被动收益（签到、据点产出、躺着也涨的经验），带数字。读者是想躲起来的：写他躲得干净利落，找他的人扑了空、互相猜忌、当众出丑，主角在暗处看着，还顺手捞到点好处。不许把这一集写成主角出门交锋；真要动手的麻烦只出现在最后两三句的钩子里。');
  }

  // 发育的集：点名安排一个见证者（同伴优先，没有同伴就用邻居、路人、对头的眼线）。
  if (!quiet && !c.timeSkip && isBuildAction(c.action)) {
    const ally = sh.allies.length ? sh.allies[turn % sh.allies.length].name : '';
    beats.push('这一集读者在发育。别写成主角一个人对着系统提示：安排' + (ally ? '【' + ally + '】或一个外人（邻居、路人、对头派来盯梢的）' : '一个外人（邻居、路人、送货的、对头派来盯梢的）') + '全程在旁边看着——先是不信或看笑话，亲眼看到成果后说出一句具体的话（眼馋、改口、倒吸凉气、转身就去报信）；新到手的东西当着他的面用一次。');
  }

  // 开局三集的固定节拍：受辱在开场戏里已经写过，从第一集起就是扬。
  if (turn === 1) {
    beats.push('这是第一集，三件事都要有：① 系统第一次显威——读者这回合的行动小试牛刀就见效，当场结算第一份看得见的奖励（第一个任务能完成就完成，奖励结算清楚，带数字）；② 有一个在场的人亲眼看见，从看不起到被镇住，给他一句具体的台词；③ 变强之后马上用一件具体的事比出来。让读者一上来就尝到甜头。');
  } else if (turn <= 3 && !sh.moments.length) {
    beats.push('开局三集之内必须有一次痛快的当众打脸或碾压：这一集就给。挑清算名单里第 1 层的人，或者眼前正看不起主角的人。');
  }

  // 还没还回去的账：憋屈不过两集。
  const slights = (Array.isArray(dir.slights) ? dir.slights : []).filter((s) => isObj(s) && s.who);
  if (slights.length && !quiet) {
    beats.push('还没还回去的账：' + slights.map((s) => s.who + '（' + s.what + '）').join('；') + '。只要读者的行动碰得上，这一集就让他当众付出代价——憋屈不能过两集。');
  }

  // 升级：经验满了，或者太久没升，这一集就升。
  const lvSince = int(dir.lvSince, 0);
  if (c.timeSkip) {
    beats.push('这是一段时间跳跃：这段日子的积累要一次结算清楚——升了几级、属性涨到多少、据点和物资变成什么样，用系统提示列出来，再落到一个让旁人看傻眼的具体时刻。');
    const ahead = (Array.isArray(sh.unlocks) ? sh.unlocks : []).filter((u) => u.level > sh.level && u.level <= sh.level + 5);
    if (ahead.length) beats.push('这段时间里升到对应等级时，系统会解锁：' + ahead.map((u) => 'Lv.' + u.level + '「' + u.name + '」（' + u.desc + '）').join('；') + '。升到了就在结算里郑重宣布，并写出它生效的样子；没升到就不要提前写。');
  } else if ((sh.exp >= expNeed(sh.level) || lvSince >= (sh.level < 6 ? 2 : 3)) && sh.level < LEVEL_MAX) {
    beats.push((sh.exp >= expNeed(sh.level) ? '主角的经验已经满了' : '主角已经 ' + lvSince + ' 集没升级了') + '：这一集里让系统宣布升到 Lv.' + (sh.level + 1) + '（最好卡在最要劲的关头——临阵突破，或刚打完就升），奖励写具体（属性各加几点、解锁什么），并马上用一件事比出升级前后的差别。');
    // 逢五的等级是技能的大台阶：长局里技能品级一直停在 D、C，变强不够看。
    if ((sh.level + 1) % 5 === 0) beats.push('Lv.' + (sh.level + 1) + ' 是个大台阶：升级时让主角的一个招牌技能连跳品级（比如 D 级直接到 B 级），或者拿到一个 B 级以上的新技能，写出它和以前完全不是一个档次的效果。');
    const allUnlocks = Array.isArray(sh.unlocks) ? sh.unlocks : [];
    const lastUnlock = allUnlocks.length ? allUnlocks[allUnlocks.length - 1].level : 0;
    if (allUnlocks.length && allUnlocks.length < UNLOCKS_MAX && sh.level + 1 > lastUnlock && (sh.level + 1 - lastUnlock) % 4 === 0) {
      beats.push('系统的成长路线已经走完了：升到 Lv.' + (sh.level + 1) + ' 时让系统迎来一次进阶，解锁一项全新的、比之前都厉害的功能（你来设计，贴合这个系统的玩法，名字直白），郑重宣布并让主角当场用一次。');
    }
    const hit = allUnlocks.find((u) => u.level === sh.level + 1);
    if (hit) beats.push('升到 Lv.' + hit.level + ' 时，系统解锁新功能「' + hit.name + '」（' + hit.desc + '）：用系统提示郑重宣布，并让主角当场用一次，写出它第一次生效的样子。');
  }

  // 爽点轮换：不重复最近两集用过的类型。
  const avoid = recent.slice(-2);
  const fresh = BEAT_KEYS.filter((k) => !avoid.includes(k));
  const pick = [];
  // 按回合号做确定性的轮换（同一状态重试得到同样的建议，便于测试）。
  // 每三集指定一种用得最少的爽点（长局里打脸和碾压会占到八成），放在菜单第一位；读者想歇着的集除外。
  let want = '';
  if (!quiet && turn > 3 && turn % 3 === 1) {
    const counts = isObj(dir.beatCounts) ? dir.beatCounts : {};
    const pool = BEAT_KEYS.filter((k) => k !== 'faceslap' && k !== 'crush' && k !== 'levelup' && !avoid.includes(k));
    pool.sort((a, b) => (int(counts[a], 0) - int(counts[b], 0)) || (BEAT_KEYS.indexOf(a) - BEAT_KEYS.indexOf(b)));
    want = pool[0] || '';
    if (want) pick.push(want);
  }
  for (let i = 0; i < fresh.length && pick.length < 4; i++) pick.push(fresh[(turn * 5 + i * 7) % fresh.length]);
  const uniq = Array.from(new Set(pick)).slice(0, 3);
  const menu = uniq.map((k) => '「' + BEATS[k].name + '」' + BEATS[k].how).join('\n· ');
  // 大爽点每三集催一次就够了（集集都催，写手会把每一集都写成「最重的一集」，反而没有起伏）。
  if (!quiet && bigSince >= 3 && turn > 3 && turn % 3 === 0) {
    beats.push('已经 ' + bigSince + ' 集没有大爽点了：这一集给一个够劲的——清算名单上的人当众栽一个翻不了身的大跟头（丢了靠山、丢了地盘、跪下求饶），或者主角亮出让全场安静的实力，或者一次翻倍的大丰收。写得比前几集都重。');
  } else if (since >= 1 && turn > 1) {
    beats.push('上一集的爽点不够劲：这一集必须痛快兑现一次。');
  }
  // 连着没有痛快的爽点：升级成硬性要求，放到任务书最显眼的位置。
  let must = '';
  if (quiet) must = '';
  else if (since >= 2) must = '已经连着 ' + since + ' 集没有痛快的爽点了，读者快没耐心了。这一集不许再铺垫：顺着读者的行动，在这一集中段就安排一次当场落地的碾压、打脸或大丰收（配上系统的重奖和旁人的反应），写得比前几集都重。';
  else if (since >= 1 && turn > 1) must = '上一集只有铺垫、没有痛快的爽点：这一集必须把结果当场兑现，不许再只留悬念。';
  beats.push('这一集的爽点，从下面挑最贴合读者行动的一种来写（最近用过的是：' + (avoid.map((k) => BEATS[k].name).join('、') || '无') + '，别重复）：\n· ' + menu);

  if (want) beats.push('换个花样：这一集的主爽点优先写成「' + BEATS[want].name + '」（上面菜单里的第一种）。只要读者的行动碰得上就这么写——打脸、碾压最近用得太多了；实在碰不上再用别的。');

  // 同一种爽点连着用了两集：点名换掉。
  if (recent.length >= 2 && recent[recent.length - 1] === recent[recent.length - 2] && BEATS[recent[recent.length - 1]]) {
    beats.push('最近两集的主爽点都是「' + BEATS[recent[recent.length - 1]].name + '」，读者要腻了：这一集换一种（上面三种里挑），不要再以「' + BEATS[recent[recent.length - 1]].name + '」为主。');
  }

  // 清算名单要一直在动：先弱后强，好几集没人付代价就把下一个送到主角面前。
  // 挑欠账最久的那个：先看多久没轮到他（上次吃瘪的集数，从没吃过算第 0 集），再看层级（先弱后强）。
  const openEnemies = sh.enemies.filter((e) => e.status !== 'done');
  const reachable = openEnemies.filter((e) => e.tier < 3 || turn > 12 || openEnemies.every((x) => x.tier >= 3))
    .sort((a, b) => (int(a.turn, 0) - int(b.turn, 0)) || (a.tier - b.tier));
  const target = reachable[0] || null;
  const targetGap = target ? turn - int(target.turn, 0) : 0;
  const enemySince = int(dir.enemySince, 0);
  // 被打脸够多次还没了结的人：这一集只要他在场就彻底了结，别再让他放句狠话跑掉。
  const overdue = openEnemies.filter((e) => int(e.hits, 0) >= (e.tier >= 3 ? 4 : (e.tier === 2 ? 3 : 2)))
    .sort((a, b) => int(b.hits, 0) - int(a.hits, 0))[0];
  if (overdue && !quiet) {
    beats.push('【' + overdue.name + '】已经被主角收拾过 ' + overdue.hits + ' 次了，还在蹦跶。这一集只要他出场，就把这笔账彻底了结——死、废、跪服认主、被自己人抛弃或被赶出这片地方，写成翻不了身的结局；不许再让他放一句狠话走人。' + '读者的行动要是明说了放他一马，就照读者的。');
  }
  let enemyHook = '';
  if (overdue && !quiet && int(overdue.hits, 0) >= 4) {
    enemyHook = '【' + overdue.name + '】这笔账拖太久了：这一集他要是没出场，钩子就让他本人出场（找上门、被堵住、被人押来），留到下一集了结；这一集已经了结了他，就不用再提。';
  }
  if (openEnemies.length <= 1 && turn > 6 && !quiet) {
    beats.push('清算名单快清完了：这一集里（或在结尾的钩子里）引出一个比之前所有对头都强的新对头——有名字、有势力，并且已经对主角做了一件让人来气的事（抢了他的人或货、放话要吞并他、害了他护着的人）。写清楚他是谁、凭什么嚣张。');
  }
  if (target && turn >= 2) {
    const who = '【' + target.name + '】（' + (target.role || '清算名单上的人') + '——' + target.grudge + '）';
    if (quiet) {
      // 歇着的集不往面前送人。
    } else if (enemySince >= 4) {
      beats.push('清算名单已经 ' + enemySince + ' 集没人付出代价了。这一集顺着读者的行动把' + who + '带到主角面前（他自己找上门、被主角撞见、或有人把他押来），并让他当众栽一次；读者要是正忙别的，就让他在读者做的这件事里撞上来。');
    } else if (!enemyHook && (enemySince >= 2 || targetGap >= 6)) {
      enemyHook = '清算名单上的' + who + '好几集没露面了：这一集的钩子优先让他出场（找上门、被主角撞见、或有人带来他的消息），下一集好算账。';
      beats.push('如果' + '【' + target.name + '】这一集在场，就让他当众付出代价。');
    }
  }

  // 称号：长局里系统几乎从不发称号——每八集提醒发一个（最多留 6 个）。
  if (!quiet && turn > 4 && turn % 8 === 5) {
    beats.push('这一集系统顺手授予主角一个称号（≤6 字，贴合他最近干的最出名的一件事，带点江湖气，比如「冰原屠夫」「一链封街」），写成一条系统提示，并让旁人开始这么叫他。');
  }

  // 任务。
  if (!sh.tasks.length) {
    beats.push('主角手上没有系统任务：这一集里（通常在结尾前）让系统顺着读者正在做的事发布一个新任务，写明目标和具体奖励；任务只是诱惑，不是命令。');
  } else {
    beats.push('进行中的任务如果被读者这回合的行动完成了，系统当场结算奖励（照面板里写的奖励发，可以超额，不能缩水）。');
  }

  // 灾变时间表：跟着日历走，也跟着章节走——实测写手不肯跳时间（三十多集才过五天），
  // 所以每进新的一章，下一个节点就「比主角记得的提前降临」，时间表才走得动。
  const day = state.clock && Number.isSafeInteger(state.clock.day) ? state.clock.day : 1;
  const tl = sh.doom.timeline;
  const done = doomDone(sh, day);
  const chapterIndex = int(c.chapterIndex, 1);
  const forceDoom = int(c.chapterTurn, 0) === 1 && chapterIndex >= 2 && done < Math.min(tl.length, chapterIndex - 1) && !quiet && !c.timeSkip;
  const next = tl[done] || null;
  const today = tl.filter((t, i) => i < done && t.day === day && int(sh.doom.done, 0) <= i);
  let doom = '';
  if (forceDoom && next) {
    doom = '灾变升级：「' + next.event + '」就在这一集降临' + (next.day > day ? '——比主角记得的第 ' + next.day + ' 天提前了（上一世的记忆、或原先的预报，开始不准了）' : '') + '。写它降临的场面：主角早有准备、稳稳接住，别人措手不及；它也给这一集带来新的机会。';
  } else {
    if (today.length) doom += '今天是第 ' + day + ' 天，灾变节点「' + today.map((x) => x.event).join('、') + '」就在今天：正文里要让它发生，主角早有准备，别人措手不及。';
    if (next) doom += (doom ? '\n' : '') + '下一个灾变节点：「' + next.event + '」' + (next.day > day ? '（按主角知道的是第 ' + next.day + ' 天，还有 ' + (next.day - day) + ' 天；也可能提前）' : '（随时会来）') + '。别人还不知道；主角知道，可以拿它做文章。';
  }

  // 结尾钩子：轮换，不重复上一集的。
  const usedHooks = Array.isArray(dir.hooks) ? dir.hooks.join('｜') : '';
  const hookIdx = (turn * 3) % HOOKS.length;
  const hookList = [HOOKS[hookIdx], HOOKS[(hookIdx + 3) % HOOKS.length], HOOKS[(hookIdx + 5) % HOOKS.length]];
  const ending = '停在钩子上，让人非看下一集不可。可以用（挑贴合眼下局面的一种，或自己想更好的）：\n· ' + hookList.join('\n· ')
    + (usedHooks ? '\n最近几集的结尾是：' + usedHooks + '。换个花样，别重复。' : '')
    + (enemyHook ? '\n' + enemyHook : '')
    + '\n钩子优先用已有的人和事（清算名单上的人、进行中的任务、下一个灾变节点）；全新的人或势力不要集集都来。'
    + '\n钩子只是把下一个麻烦或诱惑送到主角面前，怎么应对留给读者下一集决定。';

  // 时间：离下一个灾变节点还远、这一天已经写了好几集，就提醒把时间往前推。
  const dayTurns = int(dir.dayTurns, 0);
  if (next && next.day - day >= 1 && dayTurns >= 2 && !c.timeSkip && !forceDoom) {
    beats.push('第 ' + day + ' 天已经写了 ' + dayTurns + ' 集：读者这回合的事办完后，用一句话把时间往前推（到当晚、第二天，或直接跳到灾变前夜），别让这一天没完没了。');
  }

  // 篇幅：上一集写长了就点名提醒（模型会照着前情的长度越写越长）。
  const lastChars = int(dir.lastChars, 0);
  const lengthNote = lastChars > 1150 ? '上一集写了 ' + lastChars + ' 字，超了很多。这一集写到 600 字左右就接钩子收住，绝不超过 750 字。' : '';

  const stg = isObj(dir.stage) ? dir.stage : null;
  const stageNote = stg ? '上一集结尾的现场（这一集从这里接起，人不会凭空换地方，不在场的人要出现得先写他怎么来的）：' + [stg.where ? '主角在' + stg.where : '', (Array.isArray(stg.who) && stg.who.length) ? '在场的有' + stg.who.join('、') : '', stg.doing ? '手上的事：' + stg.doing : ''].filter(Boolean).join('；') : '';
  const looseList = (Array.isArray(dir.loose) ? dir.loose : []).filter((x) => typeof x === 'string' && x);
  const looseNote = looseList.length ? '上一集没交代清楚的地方（这一集顺手用一两句圆上，不用展开）：' + looseList.join('；') : '';

  return { panel: panelText(sh), enemies: enemiesText(sh), doom, beats, ending, tropes: tropesText(sh), must, lengthNote, looseNote, stageNote, doomForced: !!(forceDoom && next) };
}

// ---- 提示词：分镜（写正文前的一小步，快速模型） ----
const PLAN_RULES = [
  '你是互动爽剧（末世 + 系统）的分镜编剧。根据前情的结尾、读者这一集想做的事和导演的要求，给这一集排一个六行分镜，后面的编剧会照着写。只输出 JSON，不要解释。',
  '{"open":"开头怎么接住上一集结尾的钩子（≤30 字）",',
  ' "setup":"交锋的集：谁挡在主角面前、他说的最嚣张的一句话；发育的集：谁在旁边看着（≤50 字）",',
  ' "payoff":"读者的行动怎么当场落地——具体发生了什么、结果是什么（≤60 字）",',
  ' "reaction":"谁、说了哪一句具体的话（改口、后怕、眼馋、求饶），照台词写（≤40 字）",',
  ' "reward":"系统这一集给什么，带数字（≤40 字）",',
  ' "hook":"结尾的钩子：把下一个麻烦或诱惑送到主角面前（≤30 字）"}',
  '要求：',
  '1. 做的必须是读者说的这件事本身，不换一件事做，不替主角做读者没说的重大决定；结果要比读者想的更好。',
  '2. 结果必须在这一集里落地，不能只有试探和对峙。',
  '3. 逻辑要通：人、物、钱的来路说得清，和前情不矛盾；人名只用前情和清单里已有的，新出场的人在 setup 里交代他是谁。',
  '4. 导演的要求（升级、还账、让谁出场、换哪种爽点）能顺着读者的行动做到的就排进去，做不到的不硬塞。',
].join('\n');

function planText(plan) {
  if (!isObj(plan)) return '';
  const rows = [['开头', plan.open], ['铺垫', plan.setup], ['落地', plan.payoff], ['反应', plan.reaction], ['系统', plan.reward], ['钩子', plan.hook]]
    .map(([k, v]) => [k, str(v, 80)]).filter(([, v]) => v);
  return rows.length >= 3 ? rows.map(([k, v]) => k + '：' + v).join('\n') : '';
}

// ---- 提示词：记账 ----

function ledgerRules(state) {
  const sh = state.shuang;
  return [
    '【爽剧模式的记账】这是「末世 + 系统」的爽剧。除了上面的字段，再给一个 "sys" 对象，只按正文记，正文没写的不要编：',
    '"sys":{',
    ' "beat":"' + BEAT_KEYS.join('|') + '|none"（这一集最主要的爽点类型：' + BEAT_KEYS.map((k) => k + '=' + BEATS[k].name).join('，') + '；没有就 none），',
    ' "thrill":0~3（爽的程度，按正文里当场落地的结果评，不按气氛评：0 = 只有对话、铺垫、对峙、放狠话，没有结果；1 = 有点小收获或占了点口头便宜；2 = 当场落地的打脸、碾压、升级或一次大丰收，并且写了旁人的反应；3 = 大爽点——清算了名单上的人、连升带爆、全场震住。主角只是知道了内情、看穿了对方、提前有了准备，而对方还没付出代价的，最多评 1），',
    ' "crowd":"主角出手之后，旁人或对头被镇住、改口、求饶的那一句话，必须是正文里引号内的一句台词，照抄原话，≤30 字（不是主角说的话，不是旁白，也不是对头挨打之前的嘲讽）；没有就空",',
    ' "hook":"正文结尾留下的钩子，一句话 ≤30 字",',
    ' "stage":{"where":"正文结尾时主角在哪（≤16 字）","who":["结尾时还在场的人，照正文里的名字"],"doing":"结尾时主角手上正在做的事或手里拿着的东西（≤30 字）"}（照正文最后一个场面写，下一集要从这里接）,',
    ' "loose_ends":["≤30 字"]（正文里没交代清楚、读者会觉得不对劲的地方，最多 2 条，没有就空数组：东西拿了没付钱也没说怎么结、人或车凭空出现、和【已经定下的事】或面板对不上、时间地点跳了没说明。只挑真的硬伤，别吹毛求疵），',
    ' "title":"给这一集起个短剧式的标题，≤12 字，点出这一集最爽的那一下（如「一铲子镇住全楼」「前女友跪了」），不带「第几集」",',
    ' "panel":{"level":' + sh.level + ',"exp":' + sh.exp + ',"attrs":{' + ATTRS.map((a) => '"' + a + '":' + sh.attrs[a]).join(',') + '},"points":' + sh.points + '}（正文结束时系统面板的最新数值：等级、这一级已有的经验、四项属性、' + sh.system.currency + '。正文里系统提示写了新值的照抄新值——比如【敏捷 +4：10→14】就把敏捷写成 14，花掉或赚到' + sh.system.currency + '就写剩下的数；正文没提到的项照抄这里的原值。主角自己把点数加到属性上也算），',
    ' "skills_add":[{"name":"≤8 字","grade":"F|E|D|C|B|A|S|SS|SSS","desc":"≤30 字"}]（新学会的技能；已有技能升品也写在这里，给新品级），',
    ' "tasks_add":[{"title":"≤12 字","goal":"≤40 字","reward":"≤30 字"}]（系统新发布的任务，照正文写；同一集里发布又当场完成的，这里和 tasks_done 都要记），',
    ' "tasks_done":["已完成任务的标题，照抄面板里「进行中的任务」的标题"]（正文里系统宣布任务完成、或任务的目标明显已经达成，都要记）,"tasks_drop":["作废、过期或被新任务取代的任务标题"],',
    ' "enemy_hits":[{"name":"清算名单里的名字","how":"打脸|重创|跪服|清算","note":"≤20 字，他这回怎么栽的"}]（只记这一集正文里亲自出场、并且当场吃了瘪或付了代价的人，正文里没出场的人不要记；彻底收拾掉——死了、废了、跪地认主、再也翻不了身——才写 跪服 或 清算），',
    ' "enemy_add":[{"name":"≤8 字","role":"≤14 字","grudge":"≤40 字","tier":1~3}]（正文里新出现的、明摆着要和主角作对的人），',
    ' "slights":[{"who":"名字","what":"≤24 字"}]（这一集里有人给了主角气受、而主角还没还回去的），',
    ' "allies_add":[{"name":"≤8 字","role":"≤14 字"}]（明确跟了主角的人），"allies_remove":["名字"],',
    ' "stock":[{"name":"物资名 ≤10 字","qty":"现在一共有多少，如 200 箱 / 3 吨"}]（大宗物资按大类合并记——粮食、饮水、肉类、燃料、药品、武器、建材这样的大类，一集最多记 4 条，数量写这一类现在的总量，拿不准就写约数如「约 5 吨」；用光了写 0），',
    ' "base":{"name":"据点名","level_up":false,"facilities_add":["新增的设施 ≤10 字"]}（据点或基地车升了级、设施已经建成时才给；还没解锁、还差材料的不算），',
    ' "unlock_add":{"name":"≤8 字","desc":"≤24 字"}（只有面板上的「下一个要解锁的功能」已经没有了、而正文里系统又解锁了全新的功能时才给），',
    ' "title_add":"系统新授予的称号 ≤8 字，没有就空",',
    ' "choices":[{"tone":"狠","text":"≤24 字"},{"tone":"阴","text":"≤24 字"},{"tone":"稳","text":"≤24 字"}]',
    '}',
    '如果正文结尾系统自己给出了几个带奖励的选项，choices 就照这几个选项写（每条里带上奖励，tone 按最接近的口味分）。',
    'choices 是给读者的三个下一步（从正文结尾接着做，以「你」的口吻写成一句可以直接执行的行动）：「狠」= 正面硬刚、当场立威；「阴」= 扮猪吃虎、设局借刀、让对方当场自己跳坑（一步就能见效，不是慢慢试探）；「稳」= 先发育——囤货、升级、建设据点、收人。三条都要贴着结尾的钩子，各不相同，都要让人想点；每一条都得是做了就能当场见结果的行动，不要「先观察」「再等等」「问清楚」这类只会拖一集的选项。',
    '零散的小物件照旧记进 items_add；成箱成吨的物资只记进 sys.stock，不要两边都记。',
    'new_facts 在爽剧模式里专门记「后面的集不能写矛盾」的硬事实，每集 0~2 条，每条 ≤30 字：约好的时间地点（「明早六点物业开会」）、谁知道了什么秘密、谁在哪里落脚、钱和车从哪来的、谁已经死了或废了。普通的经过不用记。',
    '爽剧模式不记 state_diff 和 stats_diff（主角的强弱全看系统面板），rumor 不填，marks_add 一般不填，threads_add 只记真正的悬念。',
  ].join('\n');
}

function ledgerPanel(state) {
  const sh = state.shuang;
  return panelText(sh) + (enemiesText(sh) ? '\n' + enemiesText(sh) : '');
}

// 「灵感」按钮在爽剧模式下的要求。
const SUGGEST_NOTE = '这是「末世 + 系统」的爽剧：三条建议分别是「狠」（正面硬刚、当场立威）、「阴」（扮猪吃虎、设局借刀）、「稳」（囤货、升级、建设、收人），都要让主角占便宜，贴着眼下的局面。';

module.exports = {
  isBuildAction,
  sceneForTurn,
  doomDone,
  isQuietAction,
  PLAN_RULES, planText,
  rankOf, normUnlocks,
  repairWorldOutput,
  chapterReport,
  tropesOf, GENERIC_TROPES,
  ATTRS, ATTR_START, GRADES, BEATS, BEAT_KEYS, HOOKS, OPENERS,
  openerById, isShuang, initShuang, expNeed, powerOf, applyLedger, publicShuang,
  buildWorldMessages, OUTLINE_NOTE, notesText, writerSystem, directorBrief,
  ledgerRules, ledgerPanel, SUGGEST_NOTE, WORLD_RULES, WRITER_RULES,
};
