import { useEffect, useState } from 'react';
import { Wand2 } from 'lucide-react';
import { desktopPetShellRuntime } from '../../desktopShellRuntime';

// "装不了？让她照着做" (2026-11-21): a feature the user wants is in a DeepSeek Harness plugin that
// cannot be installed here (or is not listed): one click asks the character, in the chat, to study
// the dsh plugin and make our own version (skill / API tool / dev assistant), step by step.

export function buildRebuildRequest(want: string) {
  return `我想要一个插件：${want.trim()}。DeepSeek Harness 里可能有，但我们这里装不了。你去看看他们的插件是怎么做的，照着给我们做一个能用的版本，一步步带我弄。`;
}

export function SettingsDshRebuildAsk({ query, petName }: { petName: string; query: string }) {
  const [want, setWant] = useState(query);
  const [sent, setSent] = useState(false);
  useEffect(() => { setWant(query); setSent(false); }, [query]);
  const ask = () => {
    if (!want.trim()) return;
    desktopPetShellRuntime.dispatch({ text: buildRebuildRequest(want), type: 'send-chat-message' });
    desktopPetShellRuntime.openChatWindow();
    setSent(true);
  };
  return (
    <section className="mt-3 rounded-md border border-dashed border-primary/40 bg-primary/5 p-3" data-dsh-rebuild="">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground"><Wand2 className="h-3.5 w-3.5 text-primary" />想要的这里没有，或者装不了？</div>
      <p className="mt-1 text-2xs leading-5 text-muted-foreground">
        说说想要什么功能（或者 DSH 插件的名字），{petName}会去看 DeepSeek Harness 的插件是怎么做的，照着做一个我们能用的：规则类做成技能，调用网上接口的做成 API 工具（要 Key 的你在插件页填），要跑程序的交给开发助手。做好会标明照着谁做的。
      </p>
      <div className="mt-2 flex items-center gap-2">
        <input value={want} onChange={(event) => { setWant(event.target.value); setSent(false); }} placeholder="例如：查快递、翻译网页、dsh-weather" className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs outline-none focus:border-primary" />
        <button type="button" disabled={!want.trim() || sent} onClick={ask} className="shrink-0 rounded-md bg-primary px-2.5 py-1.5 text-2xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground">
          {sent ? '已经跟她说了' : '让她照着做一个'}
        </button>
      </div>
    </section>
  );
}
