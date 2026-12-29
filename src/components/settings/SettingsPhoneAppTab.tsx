import { useEffect, useState } from 'react';
import type { PhoneAppInboundMessage, PhoneAppPairing, PhoneAppStatus } from '../../phone-app-bridge/phoneAppTypes';

// The 手机 App plugin's page: turn the home-network service on, pair a phone by QR code, see and
// revoke paired phones. Step 1 of docs/idea-inbox/phone-app-v1-plan-20261208.md: the phone
// connects and its messages arrive signed; chatting through the PC comes in step 2.

const KEY_LEVEL_LABELS: Record<string, string> = {
  software: '手机软件里（较弱）',
  strongbox: '手机安全芯片里（最强）',
  tee: '手机安全区里（强）',
  unknown: '未知',
};

function formatTime(ms: number) {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('zh-CN', { hour12: false });
}

export function SettingsPhoneAppTab() {
  const shell = window.desktopPetShell?.phoneApp;
  const [status, setStatus] = useState<PhoneAppStatus | null>(null);
  const [pairing, setPairing] = useState<PhoneAppPairing | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [lastMessage, setLastMessage] = useState<PhoneAppInboundMessage | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());

  useEffect(() => {
    if (!shell) return undefined;
    void shell.status().then(setStatus).catch(() => undefined);
    const offStatus = shell.onStatus((next) => {
      if (!next) return;
      setStatus(next);
      if (!next.pairingExpiresAt) setPairing(null);
    });
    const offMessage = shell.onMessage((message) => { if (message) setLastMessage(message); });
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => { offStatus(); offMessage(); window.clearInterval(timer); };
  }, [shell]);

  if (!shell) {
    return <p className="text-xs text-muted-foreground">这个版本的桌宠还不支持手机 App。</p>;
  }

  const run = async (task: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setFeedback('');
    try {
      const result = await task() as { error?: string; ok?: boolean } | undefined;
      if (result && result.ok === false && result.error) setFeedback(result.error);
      else if (done) setFeedback(done);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const startPairing = () => run(async () => {
    const result = await shell.createPairing();
    if (result.ok) setPairing(result);
    return result;
  });

  const secondsLeft = pairing ? Math.max(0, Math.round((pairing.expiresAt - nowMs) / 1000)) : 0;
  const devices = (status?.devices ?? []).filter((device) => !device.revoked);
  const revoked = (status?.devices ?? []).filter((device) => device.revoked);

  return (
    <section className="space-y-4 rounded-sm border border-border bg-secondary/20 p-4" data-phone-app-settings="">
      <div>
        <div className="text-2xs font-bold uppercase tracking-widest text-primary">手机 App</div>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          我们自己的安卓 App，在家里 Wi-Fi 下直接连这台电脑，不经过任何中转服务器。配对时手机会生成一把只存在手机里的钥匙，之后手机发来的每条消息都带签名，电脑只认配对过的手机。
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-sm border border-border bg-background/30 p-3 text-xs">
        <span className={status?.running ? 'text-success' : 'text-muted-foreground'}>
          {status?.running ? `● 正在等手机连接（端口 ${status.port}）` : '○ 没开'}
        </span>
        <span className="flex-1" />
        {status?.running ? (
          <button type="button" disabled={busy} className="rounded-sm border border-border px-3 py-1.5" onClick={() => run(() => shell.stop(), '已关闭，手机连不上这台电脑了。')}>关闭</button>
        ) : (
          <button type="button" disabled={busy} className="rounded-sm bg-primary px-3 py-1.5 text-primary-foreground" onClick={() => run(() => shell.start(), '已打开。第一次打开时 Windows 可能会问要不要允许网络访问，选“允许”（专用网络）。')}>打开</button>
        )}
      </div>
      {status?.lastError && <p className="text-xs text-destructive">没能打开：{status.lastError}</p>}
      {status?.running && status.hosts.length > 0 && (
        <p className="text-2xs leading-5 text-muted-foreground">这台电脑的地址：{status.hosts.join('、')}</p>
      )}

      <div className="space-y-2 rounded-sm border border-border bg-background/30 p-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-foreground">配对新手机</span>
          <span className="flex-1" />
          {pairing && secondsLeft > 0 ? (
            <>
              <button type="button" disabled={busy} className="rounded-sm bg-primary px-3 py-1.5 text-xs text-primary-foreground" onClick={() => void startPairing()}>换一个新的</button>
              <button type="button" className="rounded-sm border border-border px-3 py-1.5 text-xs" onClick={() => run(() => shell.cancelPairing())}>取消</button>
            </>
          ) : (
            <button type="button" disabled={busy} className="rounded-sm bg-primary px-3 py-1.5 text-xs text-primary-foreground" onClick={() => void startPairing()}>显示配对二维码</button>
          )}
        </div>
        {pairing && secondsLeft > 0 ? (
          <div className="flex flex-wrap items-start gap-4">
            {pairing.qrDataUrl && <img src={pairing.qrDataUrl} alt="配对二维码" className="h-48 w-48 rounded-sm bg-white p-1" />}
            <div className="min-w-0 flex-1 space-y-2 text-xs leading-5 text-muted-foreground">
              <p>手机打开 AI Pets Hub → 设置 → 连接与同步 → 扫码配对，对准这个二维码。</p>
              <p>手机要和电脑连着同一个 Wi-Fi。二维码只能用一次，还剩 {secondsLeft} 秒。</p>
              <details>
                <summary className="cursor-pointer">扫不了？复制配对码手动粘贴</summary>
                <textarea readOnly value={pairing.payload} className="mt-1 h-20 w-full rounded-sm border border-border bg-background/60 p-2 font-mono text-2xs" onFocus={(event) => event.currentTarget.select()} />
              </details>
            </div>
          </div>
        ) : (
          <p className="text-2xs text-muted-foreground">点上面的按钮显示二维码，5 分钟内有效。</p>
        )}
      </div>

      <div className="space-y-2 rounded-sm border border-border bg-background/30 p-3">
        <div className="text-xs font-semibold text-foreground">已配对的手机</div>
        {devices.length === 0 && <p className="text-2xs text-muted-foreground">还没有。</p>}
        {devices.map((device) => (
          <div key={device.id} className="flex flex-wrap items-center gap-2 border-t border-border pt-2 text-xs first:border-t-0 first:pt-0">
            <span className={device.connected ? 'text-success' : 'text-muted-foreground'}>{device.connected ? '● 已连接' : '○ 未连接'}</span>
            <span className="font-semibold text-foreground">{device.name}</span>
            <span className="text-2xs text-muted-foreground">钥匙存在{KEY_LEVEL_LABELS[device.keyLevel] ?? device.keyLevel} · 配对于 {formatTime(device.pairedAt)} · 最近 {formatTime(device.lastSeenAt)}</span>
            <span className="flex-1" />
            {device.connected && (
              <button type="button" className="rounded-sm border border-border px-2 py-1" onClick={() => run(() => shell.push(device.id, 'notice', { text: '这是电脑发来的测试通知。', time: Date.now() }), '已发到手机。')}>发测试通知</button>
            )}
            <button
              type="button"
              className="rounded-sm border border-border px-2 py-1 text-destructive"
              onClick={() => { if (window.confirm(`作废「${device.name}」？手机丢了也用这个。作废后这台手机发来的消息一律不认，要用得重新配对。`)) void run(() => shell.revokeDevice(device.id), '已作废。'); }}
            >作废</button>
          </div>
        ))}
        {revoked.length > 0 && (
          <details className="text-2xs text-muted-foreground">
            <summary className="cursor-pointer">已作废的手机（{revoked.length}）</summary>
            {revoked.map((device) => (
              <div key={device.id} className="flex items-center gap-2 py-1">
                <span>{device.name}</span><span>配对于 {formatTime(device.pairedAt)}</span><span className="flex-1" />
                <button type="button" className="underline" onClick={() => void run(() => shell.removeDevice(device.id))}>删掉记录</button>
              </div>
            ))}
          </details>
        )}
      </div>

      {lastMessage && (
        <div className="rounded-sm border border-border bg-background/30 p-3 text-xs leading-5">
          <div className="font-semibold text-foreground">手机刚发来（已验过钥匙签名）</div>
          <div className="text-muted-foreground">{lastMessage.deviceName} · {formatTime(lastMessage.at)}：{lastMessage.text}</div>
        </div>
      )}
      {feedback && <p className="text-xs text-muted-foreground">{feedback}</p>}
    </section>
  );
}
