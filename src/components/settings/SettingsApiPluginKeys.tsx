import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, KeyRound } from 'lucide-react';
import type { ApiPluginSecret } from '../../plugins/apiPlugins';

// The key box of an API plugin (2026-11-21): the user pastes the key here, it is encrypted and kept
// by the app's main process. The page and the character can only see whether it is saved.

export function SettingsApiPluginKeys({ packageId, onChanged }: { packageId: string; onChanged: (message: string) => void }) {
  const [secrets, setSecrets] = useState<Array<ApiPluginSecret & { saved: boolean }>>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const result = await window.desktopPetShell?.plugins?.secretStatus?.(packageId);
    setSecrets(result && 'secrets' in result ? result.secrets : []);
  }, [packageId]);
  useEffect(() => { void load(); }, [load]);
  if (!secrets.length) return null;

  const save = async (key: string, value: string) => {
    setBusy(true);
    const result = await window.desktopPetShell?.plugins?.setSecret?.(packageId, key, value);
    setBusy(false);
    if (!result || 'error' in result) { onChanged(`没保存：${result && 'error' in result ? result.error : '需要桌面版'}`); return; }
    setDrafts((current) => ({ ...current, [key]: '' }));
    await load();
    onChanged(value.trim() ? '密钥已加密保存。可以让角色试一次了。' : '密钥已删除。');
  };

  return (
    <section className="rounded-lg border border-border bg-card p-4 shadow-sm" data-api-plugin-keys={packageId}>
      <h4 className="flex items-center gap-1.5 text-xs font-bold text-foreground"><KeyRound className="h-3.5 w-3.5 text-primary" />密钥</h4>
      <p className="mt-1 text-2xs leading-5 text-muted-foreground">只在这里填，不要发在聊天里。加密保存在这台电脑上，角色看不到；只在调用这个插件的接口时用，不会随插件发布出去。</p>
      <div className="mt-3 space-y-3">
        {secrets.map((secret) => (
          <div key={secret.key}>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-foreground">{secret.label}</span>
              <span className={secret.saved ? 'text-emerald-700' : 'text-amber-700'}>{secret.saved ? '已保存' : '还没填'}</span>
              {secret.getUrl ? (
                <a href={secret.getUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-2xs font-semibold text-primary hover:underline">
                  去申请<ExternalLink className="h-3 w-3" />
                </a>
              ) : null}
            </div>
            {secret.help ? <p className="mt-0.5 text-2xs text-muted-foreground">{secret.help}</p> : null}
            <div className="mt-1.5 flex items-center gap-2">
              <input
                type="password"
                autoComplete="off"
                value={drafts[secret.key] ?? ''}
                onChange={(event) => setDrafts((current) => ({ ...current, [secret.key]: event.target.value }))}
                placeholder={secret.saved ? '已保存（填新的会替换）' : '粘贴到这里'}
                className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs outline-none focus:border-primary"
              />
              <button type="button" disabled={busy || !(drafts[secret.key] ?? '').trim()} onClick={() => void save(secret.key, drafts[secret.key] ?? '')} className="rounded-md bg-primary px-2.5 py-1.5 text-2xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground">
                保存
              </button>
              {secret.saved ? (
                <button type="button" disabled={busy} onClick={() => { if (window.confirm(`删除「${secret.label}」？`)) void save(secret.key, ''); }} className="rounded-md px-2 py-1.5 text-2xs text-muted-foreground hover:text-red-700">
                  删除
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
