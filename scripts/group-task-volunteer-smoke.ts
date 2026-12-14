// Group tasks (12-08): characters sign up by their own wish; the old fixed plan is the fallback.
import assert from 'node:assert/strict';
import { assignGroupTask, buildVolunteerPrompt, describeGroupTaskRole, parseVolunteers } from '../src/components/chat/group/task/groupTaskVolunteer';

const members = [{ id: 'a', name: '小玲', persona: '勤快' }, { id: 'b', name: '小雪', persona: '细心' }, { id: 'c', name: '小美', persona: '懒' }];

const prompt = buildVolunteerPrompt('帮我把桌面上的截图整理到一个文件夹', members);
assert.match(prompt.systemInstruction, /只输出 JSON/u);
assert.equal(JSON.parse(prompt.payload).characters.length, 3);

// Not a task: ordinary group chat.
assert.deepEqual(parseVolunteers('{"isTask":false}', members), { isTask: false, volunteers: [] });
assert.equal(parseVolunteers('不知道', members), null);

// Signed up: the keenest who wants to do it does; a checker comes second.
const parsed = parseVolunteers('```json\n{"isTask":true,"characters":[{"name":"小玲","willing":2,"part":"do","line":"我来吧"},{"name":"小雪","willing":2,"part":"check","line":"我帮你看看"},{"name":"小美","willing":0,"part":"none","line":"才不要"}]}\n```', members);
assert.ok(parsed?.isTask);
assert.equal(parsed.volunteers.find((volunteer) => volunteer.petId === 'c')?.line, '', 'not signing up: says nothing');
const byWish = assignGroupTask(['a', 'b', 'c'], parsed.volunteers);
assert.deepEqual(byWish && { by: byWish.by, executorId: byWish.executorId, turns: byWish.turns }, { by: 'volunteers', executorId: 'a', turns: [{ petId: 'a', roles: ['executor', 'reporter'] }, { petId: 'b', roles: ['reviewer'] }] });

// The keener one wins even if listed later; ties go by roster order.
const keener = assignGroupTask(['a', 'b'], [{ line: '', part: 'do', petId: 'a', willing: 2 }, { line: '', part: 'do', petId: 'b', willing: 3 }]);
assert.equal(keener?.executorId, 'b');
assert.deepEqual(keener?.turns.map((turn) => turn.petId), ['b', 'a'], 'the other willing one checks');

// Nobody keen (or the judgement failed): the old fixed plan, in order, nobody reporting before the work.
const lukewarm = assignGroupTask(['a', 'b', 'c'], [{ line: '', part: 'check', petId: 'a', willing: 1 }, { line: '', part: 'none', petId: 'b', willing: 0 }, { line: '', part: 'none', petId: 'c', willing: 0 }]);
assert.equal(lukewarm?.by, 'fallback');
assert.deepEqual(lukewarm?.turns, [{ petId: 'a', roles: ['analyst'] }, { petId: 'c', roles: ['executor'] }, { petId: 'b', roles: ['reviewer', 'reporter'] }]);
assert.equal(lukewarm?.executorId, 'c');
const failed = assignGroupTask(['a', 'b'], null);
assert.deepEqual(failed?.turns, [{ petId: 'a', roles: ['analyst', 'executor'] }, { petId: 'b', roles: ['reviewer', 'reporter'] }]);
assert.equal(failed?.executorId, 'a');
assert.equal(assignGroupTask([], null), null);

// Each speaker is told her part.
assert.match(describeGroupTaskRole({ executorName: '小玲', roles: ['executor', 'reporter'], task: '整理截图' }), /这件事由你来做/u);
assert.doesNotMatch(describeGroupTaskRole({ executorName: '小玲', roles: ['executor', 'reporter'], task: '整理截图' }), /最后向用户汇报/u, 'the doer reports in her own reply');
assert.match(describeGroupTaskRole({ executorName: '小玲', roles: ['reviewer'], task: '整理截图' }), /检查小玲做的结果.*只看不改/u);
assert.match(describeGroupTaskRole({ executorName: '小玲', roles: ['reviewer', 'reporter'], task: '整理截图' }), /最后向用户汇报/u);
assert.match(describeGroupTaskRole({ executorName: '小玲', roles: ['analyst'], task: '整理截图' }), /不要自己动手/u);

console.log('group task volunteer smoke passed');
