const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// A sentence must not pay again for what does not change its sound: convolution trials for each new
// length, the voice print of the same reference clip, the memory clean-up before it is handed over.
const electron = path.resolve(__dirname, '../electron');
const service = fs.readFileSync(path.join(electron, 'gptSovitsService.cjs'), 'utf8');
for (const [, name] of fs.readFileSync(path.join(electron, 'gpt_sovits_server.py'), 'utf8').matchAll(/^from (gpt_sovits_\w+) import/gmu)) {
  assert.ok(service.includes(`'${name}.py'`), `${name}.py is copied next to the server when it starts`);
}

const script = `
import sys, types
sys.path.insert(0, ${JSON.stringify(electron)})
cudnn = types.SimpleNamespace(benchmark=True)
torch = types.ModuleType("torch"); torch.backends = types.SimpleNamespace(cudnn=cudnn); sys.modules["torch"] = torch
import gpt_sovits_speed as speed
from gpt_sovits_server import VoiceEngine

events = []
class Clip: pass
class Sv:
    def compute_embedding3(self, clip): events.append("print"); return ("print of", clip)
class Tts:
    sv_model = Sv()
    def empty_cache(self): events.append("tidy")
    def run(self, request):
        assert cudnn.benchmark is False, "no trials while a sentence is made"
        for clip in clips: assert self.sv_model.compute_embedding3(clip) == ("print of", clip)
        cudnn.benchmark = True  # what importing the acceleration module does
        self.empty_cache(); events.append("made")
        return iter(())
clips = [Clip(), Clip()]
engine = VoiceEngine("source", "models", "cpu")
engine.tidy()  # nothing loaded yet
engine.tts = Tts()
engine.tidy = speed.quicken(engine.tts, engine.lock)
reference = {"wav": "ref.wav", "text": "参考", "lang": "zh"}
sys.modules["numpy"] = types.SimpleNamespace(zeros=lambda *a, **k: [], int16=None)
engine._run_once("第一句话。", reference, 1); engine._run_once("第二句话。", reference, 1)
assert events == ["print", "print", "made", "made"], events
with engine.lock: engine.tidy()
assert "tidy" not in events, "never makes a waiting sentence wait"
engine.tidy()
assert events[-1] == "tidy" and not engine.lock.locked()

calls = []
remembered = speed.remember_voice_prints(lambda clip: calls.append(clip) or len(calls))
many = [Clip() for _ in range(speed.MAX_KEPT_VOICES + 1)]
for clip in many: remembered(clip)
assert remembered(many[-1]) == len(many) and len(calls) == len(many)
remembered(many[0]); assert len(calls) == len(many) + 1, "the oldest is let go"
print("ok")
`;
const python = [path.resolve(__dirname, '../python/python.exe'), 'python', 'py'].find((candidate) => spawnSync(candidate, ['--version']).status === 0);
const result = spawnSync(python, ['-B', '-X', 'utf8', '-c', script], { encoding: 'utf8' });
assert.equal(result.status, 0, result.stderr);
console.log('GPT-SoVITS speed smoke passed');
