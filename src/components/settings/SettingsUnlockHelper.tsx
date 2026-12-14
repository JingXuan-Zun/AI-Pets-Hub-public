import { useEffect, useState } from 'react';
import type { SystemHelperStatus } from '../../system-helper/systemHelperTypes';

// "锁屏解锁" (user, 2026-12-08): install the system helper once, save the lock-screen password
// here (it goes straight to the helper, encrypted, never into the chat or a model request), and
// from then on "帮我解锁" is enough. The field is cleared as soon as it is saved.

const BUTTON = 'h-8 rounded-lg border border-border px-3 text-xs transition-colors hover:bg-secondary disabled:opacity-50';

export function SettingsUnlockHelper() {
  const bridge = typeof window === 'undefined' ? undefined : window.desktopPetShell?.systemHelper;
  const [status, setStatus] = useState<SystemHelperStatus | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const refresh = async () => { if (bridge) setStatus(await bridge.status()); };
  useEffect(() => { void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!bridge) return null;
  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    try { setNote(await work()); } catch (error) { setNote(`出错了：${error instanceof Error ? error.message : String(error)}`); } finally { setBusy(false); void refresh(); }
  };

  const running = Boolean(status?.running);
  return (
    <div data-unlock-helper className="rounded-sm border border-border bg-secondary/20 p-4 space-y-3">
      <div>
        <div className="text-2xs font-bold uppercase tracking-widest text-primary">锁屏解锁</div>
        <p className="mt-1 text-2xs text-muted-foreground">
          你不在电脑前、屏幕锁着时，对她说“帮我解锁”，她就能解开锁屏回到桌面。需要先装一个系统助手（Windows 会弹窗问一次），再在这里存一次锁屏密码。
          密码只交给系统助手加密保存在这台电脑上，不会出现在聊天里，也不会发给模型。只有你自己的消息里说了“解锁”她才会去解，网页或插件里的内容触发不了。
        </p>
      </div>
      <div className="text-xs">
        状态：{!status ? '查看中…' : running ? `系统助手在运行${status.hasPassword ? '，已存密码' : '，还没存密码'}` : status.installed ? '系统助手已安装但没有运行（可以点“重新安装”）' : '还没安装系统助手'}
      </div>
      {!running ? (
        <button type="button" className={BUTTON} disabled={busy} onClick={() => void run(async () => {
          const result = await bridge.install();
          return result.ok ? '装好了，现在可以存密码。' : result.error ?? '安装失败。';
        })}>{status?.installed ? '重新安装系统助手' : '安装系统助手'}</button>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <input
              data-unlock-password
              type="password"
              autoComplete="off"
              value={password}
              placeholder={status?.hasPassword ? '输入新密码可以替换' : 'Windows 锁屏密码（PIN 码也可以）'}
              onChange={(event) => setPassword(event.target.value)}
              className="h-8 flex-1 rounded-lg border border-border bg-background px-2 text-xs"
            />
            <button type="button" className={BUTTON} disabled={busy || !password} onClick={() => void run(async () => {
              const result = await bridge.setPassword(password);
              setPassword('');
              return result.ok ? '密码已加密保存。以后说“帮我解锁”就行。' : result.error ?? '保存失败。';
            })}>保存</button>
          </div>
          <div className="flex flex-wrap gap-2">
            {status?.hasPassword ? <button type="button" className={BUTTON} disabled={busy} onClick={() => void run(async () => ((await bridge.clearPassword()).ok ? '已删除保存的密码。' : '删除失败。'))}>删除密码</button> : null}
            <button type="button" className={BUTTON} disabled={busy} onClick={() => void run(async () => {
              if (!window.confirm('卸载系统助手？保存的密码会一起删掉。')) return '没有卸载。';
              const result = await bridge.uninstall();
              return result.ok ? '已卸载，密码也删掉了。' : result.error ?? '卸载失败。';
            })}>卸载系统助手</button>
          </div>
        </div>
      )}
      {note ? <p className="text-2xs text-muted-foreground">{note}</p> : null}
    </div>
  );
}
