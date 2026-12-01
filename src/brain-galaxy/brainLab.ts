import { makeSampleBrain } from './brainData';
import { makeSampleExperiences, SOURCE_NAME, successRate, TRIED_USES, type Experience } from './brainExperience';
import type { PlacedMemory } from './brainLayout';
import { BrainScene, type BrainTheme } from './brainScene';

// Trial page for the memory brain (brain-lab.html): made-up memories, for tuning the look first.

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// What the person trying it does goes to the trial server's log (vite.brain-lab.config.ts), so
// feedback like "这里飞太快" can be matched to where they were. Local only.
function report(type: string, details: Record<string, unknown> = {}) {
  const scene = (window as unknown as { __brain?: BrainScene }).__brain;
  void fetch('/__brain-log', {
    body: JSON.stringify({ type, ...details, ...(scene ? scene.describeView() : {}) }),
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    method: 'POST',
  }).catch(() => undefined);
}

const crumbs = $('crumbs');
const detail = $('detail');
const detailText = $('detailText');
const results = $('results');

const brain = new BrainScene($('brain'), makeSampleBrain(Number(new URLSearchParams(location.search).get('memories')) || 3000, 7, Number(new URLSearchParams(location.search).get('groups')) || 10), {
  onLevelChange: (path) => {
    crumbs.replaceChildren(...path.flatMap((level, i) => {
      const button = document.createElement('button');
      button.textContent = level.name;
      button.onclick = () => brain.goTo(i);
      if (i === 0) return [button];
      const arrow = document.createElement('i');
      arrow.textContent = '›';
      return [arrow, button];
    }));
    report('level', { path: path.map((level) => level.name).join(' › ') });
    renderWhere(null);
    // The size slider shows this level's own size (after the page has set the sliders up).
    queueMicrotask(() => { try { showLook(); } catch { /* not ready yet */ } });
  },
  onSelect: (memory) => { renderPad(memory); renderWhere(memory); },
  onSelectExperience: (experience) => renderExperience(experience),
  onKeepingChange: () => { renderKeep(); if (brain.openedStrip) renderStrip(brain.openedStrip); },
  onOpenStrip: (kind) => { report('strip-open', { strip: kind }); renderStrip(kind); },
  onExperienceNews: (text) => { addBubble('her', text); report('experience-news', { text }); renderKeep(); },
  onViewSettled: () => report('view'),
});

// ---------- experiences (11-23) ----------

/** An experience's page: when it is used, its versions by different characters, the one in use. */
let shownVersion = 0;
function renderExperience(experience: Experience | null, version?: number) {
  const panel = $('exp');
  if (!experience) { panel.style.display = 'none'; return; }
  $('detail').style.display = 'none';
  panel.style.display = 'block';
  shownVersion = version ?? experience.main;
  report('experience', { title: experience.title, version: experience.versions[shownVersion].by });
  $('expPath').textContent = `经验 · 全队共享 › ${experience.area}`;
  const body = $('expBody');
  body.replaceChildren();
  const add = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, parent: HTMLElement = body) => parent.appendChild(Object.assign(document.createElement(tag), props));
  add('h3', { textContent: experience.title });
  add('div', { className: 'exp-when', textContent: `什么时候用：${experience.when}` });
  const tags = add('div');
  add('span', { className: 'exp-tag', textContent: SOURCE_NAME[experience.source] }, tags);
  add('span', { className: 'exp-tag', textContent: `${experience.versions.length} 个版本` }, tags);
  // Versions: one button each, the one in use marked.
  const row = add('div', { className: 'exp-versions' });
  experience.versions.forEach((item, index) => {
    const button = add('button', { className: index === shownVersion ? 'on' : '' }, row);
    button.append(`${index === experience.main ? '★ ' : ''}${item.by}的做法`);
    add('small', { textContent: item.uses < TRIED_USES ? `试用中 ${item.wins}/${item.uses}` : `成功 ${item.wins}/${item.uses}` }, button);
    button.onclick = () => renderExperience(experience, index);
  });
  const item = experience.versions[shownVersion];
  add('div', { className: 'exp-sec', textContent: '怎么做' });
  const steps = add('ol');
  for (const step of item.steps) add('li', { textContent: step }, steps);
  add('div', { className: 'exp-sec', textContent: '别做什么' });
  const avoid = add('ul', { className: 'avoid' });
  for (const line of item.avoid) add('li', { textContent: line }, avoid);
  add('div', { className: 'exp-sec', textContent: '怎么确认做成了' });
  add('div', { textContent: item.check });
  add('div', { className: 'exp-foot', textContent: `${item.by}从「${item.learnedFrom}」学来 · 用过 ${item.uses} 次，成功 ${item.wins} 次（${Math.round(successRate(item) * 100)}%）· 上次用是 ${Math.floor(experience.idleDays)} 天前` });
  if (experience.recentFails) add('div', { className: 'exp-warn', textContent: `现在用的做法最近连着失败了 ${experience.recentFails} 次；连着 2 次巡查就会问你。` });
  if (experience.idleDays >= 30) add('div', { className: 'exp-warn', textContent: '已经 30 天没用过了，巡查时会问你要不要留着（不会自己删）。' });
  if (shownVersion !== experience.main) {
    const use = add('button', { className: 'act', textContent: '用这个做法' });
    use.style.marginTop = '10px';
    use.onclick = () => { experience.main = shownVersion; report('experience-main', { title: experience.title, by: item.by }); renderExperience(experience); };
  }
  add('div', { className: 'exp-foot', textContent: `★ 是现在用的做法。每个做法用满 ${TRIED_USES} 次后，成功率明显更高的会自动换上来，换的时候她会告诉你。` });
}
$('expClose').onclick = () => brain.selectExperience(null);

/**
 * Where you are (11-25, user: show which group and which branch I clicked): always at the top
 * of the page, down to the memory you opened.
 */
function renderWhere(memory: PlacedMemory | null) {
  const where = $('where');
  const path = brain.path;
  const parts: string[] = path.map((level) => level.name);
  if (memory) parts.push(memory.summary);
  where.replaceChildren(Object.assign(document.createElement('span'), { className: 'here-dot' }));
  where.append(Object.assign(document.createElement('span'), { className: 'muted', textContent: '当前位置' }));
  parts.forEach((part, index) => {
    if (index) where.append(Object.assign(document.createElement('i'), { textContent: '›' }));
    where.append(Object.assign(document.createElement(index === parts.length - 1 ? 'b' : 'span'), { textContent: part }));
  });
  // How many neurons are in the part you are in (11-25, user).
  const level = path[path.length - 1];
  const levelName = level.kind === 'sub' ? '这件事' : level.kind === 'cluster' ? '这个话题' : level.kind === 'galaxy' ? '这个大类' : '全脑';
  where.append(Object.assign(document.createElement('span'), { className: 'muted here-count', textContent: `${levelName}共 ${brain.neuronsHere().toLocaleString('zh-CN')} 个神经元` }));
}

/** The memory's page: an editor, its links (removable, addable), delete, and its group's age. */
function renderPad(memory: PlacedMemory | null) {
    detail.style.display = memory ? 'block' : 'none';
    if (memory) {
      const cluster = brain.layout.clusters.get(memory.clusterId);
      const galaxy = brain.layout.galaxies.find((item) => item.id === memory.galaxyId);
      $('padPath').textContent = `${galaxy?.name} › ${cluster?.name}`;
      $('padMeta').textContent = `${BrainScene.ago(brain.ageOf(memory))} · 重要程度 ${Math.round(memory.importance * 100)}%${memory.permanent ? ' · 永久记忆' : ''}`;
      // Opened straight as an editable page (11-23): words, summary, category and topic.
      editing = memory.id;
      editingPending = null;
      setPadMode('memory');
      ($('padPermanent') as HTMLInputElement).checked = Boolean(memory.permanent);
      ($('padSummary') as HTMLInputElement).value = memory.summary;
      (detailText as HTMLTextAreaElement).value = memory.text;
      fillCategories(galaxy?.name ?? '');
      ($('padTopic') as HTMLInputElement).value = cluster?.name ?? '';
      $('padStatus').textContent = '';
      const related = brain.relatedMemories(memory.id);
      const title = Object.assign(document.createElement('span'), { className: 'pad-meta', textContent: '连着的记忆' });
      $('padRelated').replaceChildren(...(related.length ? [title] : [Object.assign(document.createElement('span'), { className: 'pad-meta', textContent: '还没有连着的记忆' })]), ...related.map((item) => {
        const row = Object.assign(document.createElement('div'), { className: 'link-row' });
        const name = Object.assign(document.createElement('span'), { textContent: `· ${item.summary}`, title: item.text });
        name.onclick = () => { report('related', { from: memory.text, to: item.text }); brain.focusMemory(item.id); };
        const remove = Object.assign(document.createElement('button'), { textContent: '×', title: '断开这条连接' });
        remove.onclick = () => { brain.removeLink(memory.id, item.id); report('unlink', { from: memory.summary, to: item.summary }); renderPad(memory); };
        row.append(name, remove);
        return row;
      }));
      ($('padLinkSearch') as HTMLInputElement).value = '';
      $('padLinkResults').replaceChildren();
      report('memory', { memory: memory.text, topic: `${galaxy?.name} › ${cluster?.name}` });
    }
}
const linkSearch = $<HTMLInputElement>('padLinkSearch');
linkSearch.oninput = () => {
  if (!editing) return;
  const found = brain.search(linkSearch.value).filter((memory) => memory.id !== editing).slice(0, 6);
  $('padLinkResults').replaceChildren(...found.map((memory) => {
    const row = Object.assign(document.createElement('div'), { textContent: `＋ ${memory.summary} · ${brain.layout.clusters.get(memory.clusterId)?.name ?? ''}`, title: memory.text });
    row.onclick = () => {
      const from = brain.layout.memories[brain.layout.memoryIndex.get(editing!)!];
      brain.addLink(editing!, memory.id);
      report('link', { from: from.summary, to: memory.summary });
      renderPad(from);
      $('padStatus').textContent = `已连到「${memory.summary}」`;
    };
    return row;
  }));
};
$('padDelete').onclick = () => {
  if (editingPending) {
    const item = brain.pending.find((entry) => entry.id === editingPending);
    if (item && window.confirm(`把这条从记忆条上拿掉？\n「${item.summary}」`)) { brain.deletePending(item.id); editingPending = null; detail.style.display = 'none'; }
    return;
  }
  if (!editing) return;
  const memory = brain.layout.memories[brain.layout.memoryIndex.get(editing)!];
  if (!window.confirm(`删除这条记忆？\n「${memory.summary}」\n（试验数据，刷新后会恢复）`)) return;
  report('delete', { memory: memory.text });
  brain.deleteMemory(editing);
  editing = null;
};
const dayLabel = $('dayLabel');
$('dayNext').onclick = () => {
  brain.advanceDays(0.5);
  dayLabel.textContent = `第 ${brain.day.toFixed(1).replace(/\.0$/u, '')} 天`;
  report('day', { day: brain.day });
  if (editing) renderPad(brain.layout.memories[brain.layout.memoryIndex.get(editing)!]);
  if (editingPending) { if (brain.pending.some((entry) => entry.id === editingPending)) openPending(editingPending); else { editingPending = null; detail.style.display = 'none'; } }
  renderKeep();
};

brain.setExperiences(makeSampleExperiences());
(window as unknown as { __brain?: BrainScene }).__brain = brain;
renderWhere(null);
// How many made-up memories (11-25, user: try 150,000): reloads the page with that many.
{
  const current = Number(new URLSearchParams(location.search).get('memories')) || 3000;
  $('totalHint').textContent = current.toLocaleString('zh-CN');
  for (const [label, count] of [['3千', 3000], ['3万', 30000], ['15万', 150000]] as const) {
    const button = Object.assign(document.createElement('button'), { className: 'act', textContent: label });
    if (count === current) button.style.outline = '1px solid #ffcf7a';
    button.onclick = () => { report('button', { button: `记忆总数 ${label}` }); const groups = new URLSearchParams(location.search).get("groups"); location.search = `?memories=${count}${groups ? `&groups=${groups}` : ""}`; };
    $('totalPick').append(button);
  }
}
renderKeep();
// Trial only: now and then a new memory from an imagined chat lands on the memory strip (at most
// six waiting), so the memory strip has something to work on.
window.setTimeout(() => brain.learn(), 4000);
window.setInterval(() => { if (!document.hidden && brain.pending.length < 6) brain.learn(); }, 30000);
report('open', { screen: `${window.innerWidth}x${window.innerHeight}`, userAgent: navigator.userAgent.slice(0, 120) });
brain.goTo(0);

$('think').onclick = () => { report('button', { button: '思考一次' }); brain.think(); };
$('learnExp').onclick = () => {
  const item = brain.learnExperience();
  report('button', { button: '学到新经验', experience: item?.draft.title ?? null });
  if (item) openPendingExperience(item.id);
  else addBubble('her', '（试验用的新经验都学过了）');
};
// Trial only: now and then one of them learns something (at most three waiting).
window.setInterval(() => { if (!document.hidden && brain.pendingExperiences.length < 3) brain.learnExperience(); }, 45000);

/** A waiting experience: edit it (its two days start again) or delete it. */
function openPendingExperience(id: string) {
  const item = brain.pendingExperiences.find((entry) => entry.id === id);
  const panel = $('exp');
  if (!item) { panel.style.display = 'none'; return; }
  $('detail').style.display = 'none';
  panel.style.display = 'block';
  const version = item.draft.versions[0];
  const target = item.targetId ? brain.experience(item.targetId) : null;
  $('expPath').textContent = `记忆条 · 等待注入 › ${target ? `「${target.title}」的新做法` : '新经验'}`;
  const body = $('expBody');
  body.replaceChildren();
  const add = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, parent: HTMLElement = body) => parent.appendChild(Object.assign(document.createElement(tag), props));
  add('div', { className: 'exp-when', textContent: `${version.by}学到的 · ${brain.pendingExperienceDaysLeft(id).toFixed(1)} 天后放进经验区${target ? `，和${target.versions.map((entry) => entry.by).join('、')}的做法比一比` : ''}。改了会重新计时。` });
  const form = add('div', { className: 'exp-edit' });
  const field = (label: string, value: string, multi: boolean, disabled = false) => {
    const wrap = add('label', { textContent: label }, form);
    const input = multi ? Object.assign(document.createElement('textarea'), { rows: 3, value }) : Object.assign(document.createElement('input'), { value });
    input.disabled = disabled;
    wrap.append(input);
    return input;
  };
  const title = field('名字', item.draft.title, false, Boolean(target));
  const when = field('什么时候用', item.draft.when, false, Boolean(target));
  const steps = field('怎么做（一行一步，最多 5 步）', version.steps.join('\n'), true);
  const avoid = field('别做什么（一行一条）', version.avoid.join('\n'), true);
  const check = field('怎么确认做成了', version.check, false);
  const actions = add('div');
  actions.style.cssText = 'display:flex;gap:8px;margin-top:10px;align-items:center';
  const remove = add('button', { className: 'act danger', textContent: '删除' }, actions);
  const status = add('span', {}, actions);
  status.style.flex = '1';
  const save = add('button', { className: 'act', textContent: '保存' }, actions);
  const lines = (value: string) => value.split('\n').map((line) => line.trim()).filter(Boolean);
  save.onclick = () => {
    brain.editPendingExperience(id, { avoid: lines(avoid.value), check: check.value.trim(), steps: lines(steps.value), title: title.value.trim(), when: when.value.trim() });
    report('pending-experience-edit', { title: title.value });
    openPendingExperience(id);
    addBubble('her', `（改好了，「${title.value.trim()}」重新等两天）`);
  };
  remove.onclick = () => { brain.deletePendingExperience(id); report('pending-experience-delete', { title: item.draft.title }); panel.style.display = 'none'; };
}

$('learn').onclick = () => { const memory = brain.learn(); report('button', { button: '记住新东西', memory: memory.text }); openPending(memory.id); };
$('padClose').onclick = () => { detail.style.display = 'none'; };
$('back').onclick = () => { report('button', { button: '回上一层' }); brain.back(); };
$('coreView').onclick = () => { report('button', { button: '核心视角' }); brain.enterCore(); };
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-theme]')) {
  button.onclick = () => { brain.setTheme(button.dataset.theme as BrainTheme); report('button', { button: `颜色 ${button.textContent}` }); };
}
const growth = $<HTMLInputElement>('growth');
growth.oninput = () => {
  brain.setGrowth(Number(growth.value));
  $('growthValue').textContent = `${Math.round(Number(growth.value) * 100)}%`;
};
growth.onchange = () => report('growth', { growth: `${Math.round(Number(growth.value) * 100)}%` });
// Brightness, glow and glow threshold: tuned live, remembered in this browser, logged for the developer.
const LOOK_KEY = 'brain-lab.look.v1';
const defaultLook = brain.getLook();
const lookInputs = { brightness: $<HTMLInputElement>('lookBrightness'), glow: $<HTMLInputElement>('lookGlow'), neuronSize: $<HTMLInputElement>('lookNeuronSize'), threshold: $<HTMLInputElement>('lookThreshold') };
function showLook() {
  const look = brain.getLook();
  for (const [key, input] of Object.entries(lookInputs) as Array<[keyof typeof lookInputs, HTMLInputElement]>) {
    input.value = String(look[key]);
    $(`look${key[0].toUpperCase()}${key.slice(1)}Value`).textContent = key === 'neuronSize' ? `×${look[key]}（${{ brain: '全脑', cluster: '话题', core: '核心', galaxy: '大类', sub: '小组' }[brain.path[brain.path.length - 1].kind]}）` : look[key].toFixed(2);
  }
}
try {
  const saved = JSON.parse(localStorage.getItem(LOOK_KEY) ?? 'null') as Partial<typeof defaultLook> | null;
  // An older save had one size for every level: only the per-level sizes are taken from a save.
  if (saved) { const { neuronSize: _single, ...rest } = saved; void _single; brain.setLook(rest); }
} catch { /* defaults */ }
showLook();
for (const [key, input] of Object.entries(lookInputs) as Array<[keyof typeof lookInputs, HTMLInputElement]>) {
  input.oninput = () => { brain.setLook({ [key]: Number(input.value) }); showLook(); };
  input.onchange = () => {
    try { localStorage.setItem(LOOK_KEY, JSON.stringify(brain.getLook())); } catch { /* not remembered */ }
    report('look', { look: brain.getLook() });
  };
}
$('lookReset').onclick = () => {
  brain.setLook(defaultLook);
  showLook();
  try { localStorage.removeItem(LOOK_KEY); } catch { /* ignore */ }
  report('look', { look: brain.getLook(), reset: true });
};

// Trial conversation (11-23): the memories a message touches (at least 6) run one full thought,
// then a made-up answer built from them, with the memories used listed under it.
// The editor: changing category or topic moves the neuron; a name that does not exist makes a new group.
let editing: string | null = null;
const NEW_CATEGORY = '__new__';
function fillCategories(current: string) {
  const select = $<HTMLSelectElement>('padCategory');
  const groups = brain.groups();
  select.replaceChildren(...groups.map((group) => Object.assign(document.createElement('option'), { selected: group.name === current, textContent: group.name, value: group.name })),
    Object.assign(document.createElement('option'), { textContent: '＋ 新建大类…', value: NEW_CATEGORY }));
  fillTopics(current);
}
function fillTopics(category: string) {
  const topics = brain.groups().find((group) => group.name === category)?.topics ?? [];
  $('padTopics').replaceChildren(...topics.map((topic) => Object.assign(document.createElement('option'), { value: topic })));
}
$<HTMLSelectElement>('padCategory').onchange = () => {
  const select = $<HTMLSelectElement>('padCategory');
  if (select.value === NEW_CATEGORY) {
    const name = window.prompt('新大类的名字：')?.trim();
    if (name) {
      select.append(Object.assign(document.createElement('option'), { selected: true, textContent: `${name}（新）`, value: name }));
      select.value = name;
      ($('padTopic') as HTMLInputElement).value = '';
    } else select.selectedIndex = 0;
  }
  fillTopics(select.value);
};
/** The editor also opens a memory waiting on the memory strip (no links or path yet). */
let editingPending: string | null = null;
function setPadMode(mode: 'memory' | 'pending') {
  for (const id of ['padRelated', 'padLinkSearch', 'padLinkResults']) $(id).style.display = mode === 'memory' ? '' : 'none';
}
function openPending(id: string) {
  const item = brain.pending.find((entry) => entry.id === id);
  if (!item) return;
  editing = null;
  editingPending = id;
  setPadMode('pending');
  detail.style.display = 'block';
  $('padPath').textContent = `记忆条 · 预计放进 ${item.category} › ${item.topic}`;
  $('padMeta').textContent = `还有 ${brain.pendingDaysLeft(id).toFixed(1)} 天注入${item.permanent === 'yes' ? ' · 永久记忆' : item.permanent === 'ask' ? ' · 要问你是不是永久记忆' : ''}（改了会重新计时）`;
  ($('padSummary') as HTMLInputElement).value = item.summary;
  (detailText as HTMLTextAreaElement).value = item.text;
  fillCategories(item.category);
  ($('padTopic') as HTMLInputElement).value = item.topic;
  ($('padPermanent') as HTMLInputElement).checked = item.permanent === 'yes';
  $('padStatus').textContent = '';
  report('pending-open', { pending: item.text });
}
/** The memory strip and the deletion group, as lists (the strips turn too fast to click on). */
// ---------- the strips' own pages (11-24, user: click a strip to look inside) ----------

const PENDING_TOTAL_DAYS = 2;
function renderStrip(kind: 'memory' | 'delete' | null) {
  const page = $('stripPage');
  if (!kind) { page.style.display = 'none'; $('keep').style.display = ''; return; }
  page.style.display = 'block';
  $('keep').style.display = 'none';
  const body = $('stripBody');
  body.replaceChildren();
  const add = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, parent: HTMLElement = body) => parent.appendChild(Object.assign(document.createElement(tag), props));
  const bar = (parent: HTMLElement, left: number) => {
    const track = add('div', { className: 'bar' }, parent);
    add('i', {}, track).style.width = `${Math.round((1 - left / PENDING_TOTAL_DAYS) * 100)}%`;
  };
  if (kind === 'memory') {
    $('stripTitle').textContent = `记忆条 · ${brain.pending.length + brain.pendingExperiences.length} 条在等`;
    add('div', { className: 'sp-intro', textContent: '聊天里的新东西先挂在这条上转两天：她边转边算好它该放进哪一组，两天后注入大脑。这期间你可以改、可以删，改了重新计时。你纠正她的话不用等，直接进经验区。' });
    add('h5', { textContent: `记忆（${brain.pending.length}）` });
    if (!brain.pending.length) add('div', { className: 'empty', textContent: '没有等待的记忆。' });
    for (const item of brain.pending) {
      const left = brain.pendingDaysLeft(item.id);
      const card = add('div', { className: 'card' });
      add('b', { textContent: `${item.permanent === 'yes' ? '永久 · ' : item.permanent === 'ask' ? '问你 · ' : ''}${item.summary}` }, card);
      add('div', { className: 'sub', textContent: item.text }, card);
      add('div', { className: 'sub', textContent: `${left.toFixed(1)} 天后 → ${item.category} › ${item.topic}` }, card);
      bar(card, left);
      card.onclick = () => openPending(item.id);
    }
    add('h5', { textContent: `经验（${brain.pendingExperiences.length}）` });
    if (!brain.pendingExperiences.length) add('div', { className: 'empty', textContent: '没有等待的经验。' });
    for (const item of brain.pendingExperiences) {
      const left = brain.pendingExperienceDaysLeft(item.id);
      const version = item.draft.versions[0];
      const target = item.targetId ? brain.experience(item.targetId) : null;
      const card = add('div', { className: 'card x' });
      add('b', { textContent: `${target ? '新做法 · ' : '新经验 · '}${item.draft.title}` }, card);
      add('div', { className: 'sub', textContent: `${version.by}学到的：${version.steps.join(' → ')}` }, card);
      add('div', { className: 'sub', textContent: `${left.toFixed(1)} 天后 → 经验区${target ? `，和${target.versions.map((entry) => entry.by).join('、')}的做法比` : ` › ${item.draft.area}`}` }, card);
      bar(card, left);
      card.onclick = () => openPendingExperience(item.id);
    }
    return;
  }
  $('stripTitle').textContent = `删除条 · ${brain.holding.length + brain.heldExperiences.length} 条等你决定`;
  add('div', { className: 'sp-intro', textContent: '这条转着的时候在巡查：很少用、很少和别的记忆连着的记忆，连着失败或者 30 天没用的经验，会被拿出来放在这里，不再使用，等你决定。永久记忆不会被挑出来；不回答的话过几天再问，最多问两次，绝不会自己删。' });
  const decide = (parent: HTMLElement, onDecide: (decision: 'delete' | 'keep' | 'later') => void, due: boolean) => {
    const row = add('div', { className: 'btns' }, parent);
    for (const [label, decision] of [['删除', 'delete'], ['保留', 'keep'], ['以后再说', 'later']] as const) {
      if (decision === 'later' && !due) continue;
      const button = add('button', { className: 'act', textContent: label }, row);
      button.onclick = (event) => { event.stopPropagation(); onDecide(decision); };
    }
  };
  const askLine = (reportDay: number) => (reportDay <= brain.day ? '现在在问你' : Number.isFinite(reportDay) ? `第 ${reportDay.toFixed(1).replace(/\.0$/u, '')} 天再问` : '不再提醒，等你决定');
  add('h5', { textContent: `记忆（${brain.holding.length}）` });
  if (!brain.holding.length) add('div', { className: 'empty', textContent: '巡查还没发现没用的记忆。' });
  for (const item of brain.holding) {
    const memory = brain.layout.memories[item.index];
    const topic = brain.layout.clusters.get(memory.clusterId)?.name ?? '';
    const card = add('div', { className: 'card' });
    add('b', { textContent: memory.summary }, card);
    add('div', { className: 'sub', textContent: memory.text }, card);
    add('div', { className: 'sub', textContent: `原来在「${topic}」 · 很少用到，也几乎没和别的记忆连着 · ${askLine(item.reportDay)}${item.reminders ? ` · 已提醒 ${item.reminders} 次` : ''}` }, card);
    decide(card, (decision) => { report('guard-decision', { decision, memory: memory.text }); brain.decideHeld(item.index, decision); }, item.reportDay <= brain.day);
  }
  add('h5', { textContent: `经验（${brain.heldExperiences.length}）` });
  if (!brain.heldExperiences.length) add('div', { className: 'empty', textContent: '经验都还好用。' });
  for (const item of brain.heldExperiences) {
    const experience = brain.experience(item.id);
    if (!experience) continue;
    const version = experience.versions[experience.main];
    const card = add('div', { className: 'card x' });
    add('b', { textContent: experience.title }, card);
    add('div', { className: 'sub', textContent: `${item.reason} · 现在用的是${version.by}的做法（成功 ${version.wins}/${version.uses}）` }, card);
    add('div', { className: 'sub', textContent: `${askLine(item.reportDay)}${item.reminders ? ` · 已提醒 ${item.reminders} 次` : ''} · 点开看全部做法` }, card);
    card.onclick = () => { brain.enterCore(); brain.selectExperience(item.id); };
    decide(card, (decision) => { report('guard-experience', { decision, experience: experience.title }); brain.decideHeldExperience(item.id, decision); }, item.reportDay <= brain.day);
  }
}
$('stripClose').onclick = () => brain.openStrip(null);

function renderKeep() {
  $('pendingCount').textContent = `${brain.pending.length + brain.pendingExperiences.length}`;
  $('pendingList').replaceChildren(...(brain.pending.length + brain.pendingExperiences.length ? brain.pending.map((item) => {
    const row = Object.assign(document.createElement('div'), { className: 'item' });
    if (item.permanent !== 'no') row.append(Object.assign(document.createElement('span'), { className: item.permanent === 'yes' ? 'perm' : 'ask', textContent: item.permanent === 'yes' ? '永久' : '问你' }));
    row.append(Object.assign(document.createElement('span'), { className: 'text', textContent: item.summary, title: `${item.text}\n预计放进 ${item.category} › ${item.topic}` }));
    row.append(Object.assign(document.createElement('span'), { className: 'days', textContent: `${brain.pendingDaysLeft(item.id).toFixed(1)} 天后 → ${item.topic}` }));
    row.onclick = () => openPending(item.id);
    return row;
  }).concat(brain.pendingExperiences.map((item) => {
    const row = Object.assign(document.createElement('div'), { className: 'item' });
    row.append(Object.assign(document.createElement('span'), { className: 'xtag', textContent: item.targetId ? '新做法' : '经验' }));
    row.append(Object.assign(document.createElement('span'), { className: 'text', textContent: item.draft.title, title: `${item.draft.versions[0].by}学到的：${item.draft.versions[0].steps.join(' → ')}` }));
    row.append(Object.assign(document.createElement('span'), { className: 'days', textContent: `${brain.pendingExperienceDaysLeft(item.id).toFixed(1)} 天后 → 经验区` }));
    row.onclick = () => openPendingExperience(item.id);
    return row;
  })) : [Object.assign(document.createElement('div'), { className: 'empty', textContent: '空的。跟她聊点什么，新的记忆会先放在这里两天。' })]));
  const ask = brain.heldToAsk();
  $('holdCount').textContent = `${brain.holding.length}`;
  const rows: HTMLElement[] = [];
  if (ask.length) rows.push(Object.assign(document.createElement('div'), { className: 'report', textContent: `她：我巡查的时候发现 ${ask.length} 条好像没什么用的记忆，要删掉吗？（不回答的话过几天再问你，不会自己删）` }));
  for (const item of brain.holding) {
    const memory = brain.layout.memories[item.index];
    const row = Object.assign(document.createElement('div'), { className: 'held' });
    const due = item.reportDay <= brain.day;
    const when = due ? '' : Number.isFinite(item.reportDay) ? `（第 ${item.reportDay.toFixed(1).replace(/\.0$/u, '')} 天再问）` : '（不再提醒，等你决定）';
    row.append(Object.assign(document.createElement('span'), { className: 'text', textContent: `${memory.summary}${when}`, title: memory.text }));
    for (const [label, decision] of [['删除', 'delete'], ['保留', 'keep'], ['以后', 'later']] as const) {
      if (decision === 'later' && !due) continue;
      const button = Object.assign(document.createElement('button'), { className: 'act', textContent: label });
      button.onclick = () => { report('guard-decision', { decision, memory: memory.text }); brain.decideHeld(item.index, decision); };
      row.append(button);
    }
    rows.push(row);
  }
  const askExperiences = brain.heldExperiencesToAsk();
  if (askExperiences.length) rows.push(Object.assign(document.createElement('div'), { className: 'report', textContent: `她：有 ${askExperiences.length} 条经验最近不太灵或者很久没用了，先拿出来不用了。要删掉吗？（不回答的话过几天再问你）` }));
  for (const item of brain.heldExperiences) {
    const experience = brain.experience(item.id);
    if (!experience) continue;
    const row = Object.assign(document.createElement('div'), { className: 'held' });
    const due = item.reportDay <= brain.day;
    row.append(Object.assign(document.createElement('span'), { className: 'xtag', textContent: '经验' }));
    const text = Object.assign(document.createElement('span'), { className: 'text', textContent: `${experience.title}：${item.reason}${due ? '' : Number.isFinite(item.reportDay) ? `（第 ${item.reportDay.toFixed(1).replace(/\.0$/u, '')} 天再问）` : '（不再提醒，等你决定）'}` });
    text.style.cursor = 'pointer';
    text.onclick = () => { brain.enterCore(); brain.selectExperience(item.id); };
    row.append(text);
    for (const [label, decision] of [['删除', 'delete'], ['保留', 'keep'], ['以后', 'later']] as const) {
      if (decision === 'later' && !due) continue;
      const button = Object.assign(document.createElement('button'), { className: 'act', textContent: label });
      button.onclick = () => { report('guard-experience', { decision, experience: experience.title }); brain.decideHeldExperience(item.id, decision); };
      row.append(button);
    }
    rows.push(row);
  }
  $('holdCount').textContent = `${brain.holding.length + brain.heldExperiences.length}`;
  if (!brain.holding.length && !brain.heldExperiences.length) rows.push(Object.assign(document.createElement('div'), { className: 'empty', textContent: '删除条转着的时候会巡查，发现可能没用的会放在这里等你决定。永久记忆不会被挑出来。' }));
  $('holdList').replaceChildren(...rows);
}
$('padPermanent').onchange = () => {
  const on = ($('padPermanent') as HTMLInputElement).checked;
  if (editingPending) { brain.editPending(editingPending, { permanent: on ? 'yes' : 'no' }); openPending(editingPending); }
  else if (editing) {
    brain.setPermanent(editing, on);
    renderPad(brain.layout.memories[brain.layout.memoryIndex.get(editing)!]);
  }
  report('permanent', { on });
};
$('padSave').onclick = () => {
  if (editingPending) {
    const item = brain.editPending(editingPending, {
      category: $<HTMLSelectElement>('padCategory').value,
      summary: ($('padSummary') as HTMLInputElement).value,
      text: (detailText as HTMLTextAreaElement).value,
      topic: ($('padTopic') as HTMLInputElement).value,
    });
    if (item) { openPending(item.id); $('padStatus').textContent = '已保存，重新计时：两天后注入'; report('pending-edit', { pending: item.text }); }
    return;
  }
  if (!editing) return;
  const change = {
    category: $<HTMLSelectElement>('padCategory').value,
    summary: ($('padSummary') as HTMLInputElement).value,
    text: (detailText as HTMLTextAreaElement).value,
    topic: ($('padTopic') as HTMLInputElement).value,
  };
  const result = brain.updateMemory(editing, change);
  if (!result) return;
  report('edit', { ...change, ...result });
  const where = result.moved ? `已移到 ${result.category} › ${result.topic}${result.newCategory ? '（新大类）' : result.newTopic ? '（新话题组）' : ''}` : '已保存';
  $('padStatus').textContent = `${where}${result.linked ? `，自动连上 ${result.linked} 条相似的记忆` : ''}`;
};

const chatLog = $('chatLog');
const chatInput = $<HTMLInputElement>('chatInput');
function addBubble(kind: 'me' | 'her', text: string) {
  const bubble = Object.assign(document.createElement('div'), { className: kind, textContent: text });
  chatLog.append(bubble);
  chatLog.scrollTop = chatLog.scrollHeight;
  return bubble;
}
function sendChat() {
  const message = chatInput.value.trim();
  if (!message) return;
  chatInput.value = '';
  addBubble('me', message);
  if (brain.layout && brain.goTo) brain.goTo(0);
  const corrected = brain.learnFromCorrection(message);
  if (corrected) report('experience-corrected', { title: corrected.title });
  const used = brain.recall(message, 6, 8);
  const experience = brain.matchExperience(message);
  const thinking = addBubble('her', `（在想…调动了 ${used.length} 个神经元${experience ? `，按经验「${experience.title}」` : ''}）`);
  report('chat', { message, used: used.map((memory) => memory.summary) });
  brain.think(used.map((memory) => memory.id), () => {
    if (experience) {
      const use = brain.lastExperienceUse?.id === experience.id ? brain.lastExperienceUse : null;
      const version = experience.versions[use?.version ?? experience.main];
      const trying = use && use.version !== experience.main ? '，这次试试新做法' : '';
      const result = use ? (use.success ? '，做成了' : '，这次没成，记下了') : '';
      const note = Object.assign(document.createElement('div'), { className: 'used', textContent: `这次按经验「${experience.title}」来（${version.by}的做法${trying}${result}）：${version.steps.join(' → ')}` });
      note.onclick = () => { brain.enterCore(); brain.selectExperience(experience.id); };
      chatLog.append(note);
    }
    // Used together: their links get stronger, or are made.
    const made = brain.strengthenTogether(used.map((memory) => memory.id));
    report('together', { made });
    const topics = [...new Set(used.map((memory) => brain.layout.clusters.get(memory.clusterId)?.name))].filter(Boolean);
    thinking.textContent = `嗯…你这么一说，我想起了好几件事：${used.slice(0, 3).map((memory) => `「${memory.summary}」`).join('、')}，还有${topics.slice(0, 3).join('、')}那边的事。都记着呢，慢慢说给我听吧。`;
    const list = Object.assign(document.createElement('div'), { className: 'used', textContent: `用到的记忆（${used.length}）：` });
    for (const memory of used) {
      const tag = Object.assign(document.createElement('span'), { textContent: memory.summary, title: memory.text });
      tag.onclick = () => { report('chat-memory', { memory: memory.text }); brain.focusMemory(memory.id); };
      list.append(tag);
    }
    thinking.append(list);
    // A correction became an experience already; it is not also kept as a memory.
    if (corrected) { chatLog.scrollTop = chatLog.scrollHeight; return; }
    const pending = brain.addPending(message);
    report('pending-add', { pending: pending.text, permanent: pending.permanent, to: `${pending.category} › ${pending.topic}` });
    const note = pending.permanent === 'yes' ? '这件事我会永远记住。' : pending.permanent === 'ask' ? '这件事要不要我永远记住？' : '';
    const kept = addBubble('her', `（已放到记忆条上，两天后放进「${pending.category} › ${pending.topic}」）${note}`);
    if (pending.permanent === 'ask') {
      for (const [label, value] of [['要', 'yes'], ['不用', 'no']] as const) {
        const button = Object.assign(document.createElement('button'), { className: 'act', textContent: label });
        button.style.marginLeft = '6px';
        button.onclick = () => { brain.editPending(pending.id, { permanent: value }); kept.append(Object.assign(document.createElement('div'), { textContent: value === 'yes' ? '好，永远记住。' : '好，就当普通的记着。' })); report('permanent-answer', { value }); };
        kept.append(button);
      }
    }
    chatLog.scrollTop = chatLog.scrollHeight;
  }, experience?.id ?? null);
}
$('chatSend').onclick = sendChat;
chatInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') sendChat(); });

const search = $<HTMLInputElement>('search');
search.oninput = () => {
  const found = brain.search(search.value);
  results.style.display = found.length ? 'block' : 'none';
  results.replaceChildren(...found.map((memory) => {
    const row = document.createElement('div');
    row.textContent = memory.text;
    row.onclick = () => { report('search', { query: search.value, picked: memory.text }); brain.focusMemory(memory.id); results.style.display = 'none'; };
    return row;
  }));
};

window.addEventListener('error', (event) => report('error', { message: String(event.message).slice(0, 300) }));
