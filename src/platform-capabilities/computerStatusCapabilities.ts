import { computerControl, type ComputerStatus } from './computerControlTypes';
import { stringArg } from './platformCapabilityArgs';
import type { PlatformCapability } from './platformCapabilityTypes';

// "电量还剩多少""谁在占内存""网怎么这么慢" (12-25): one look instead of commands or the task manager.

const TITLES: Record<string, string> = { battery: '看电量', disk: '看硬盘空间', gpu: '看显卡', network: '看网络', performance: '看谁在占内存和处理器', updates: '查 Windows 更新' };
const PERFORMANCE_PROGRAMS = (list: NonNullable<ComputerStatus['performance']>['byMemory'], unit: 'cpu' | 'mb') => list
  .map((entry) => `${entry.label && entry.label !== entry.name ? `${entry.label}（${entry.name}）` : entry.name} ${unit === 'mb' ? (entry.mb >= 1024 ? `${(entry.mb / 1024).toFixed(1)} GB` : `${entry.mb} MB`) : `${entry.cpu}%`}`).join('，');

function batteryText(battery: ComputerStatus['battery']) {
  if (!battery) return '这台电脑没有电池，插电使用。';
  // 1 = running on battery; 2, 6–9 = on the charger (Win32_Battery.BatteryStatus).
  const charging = battery.status !== 1 && battery.status !== 4 && battery.status !== 5;
  const left = !charging && battery.minutes > 0 && battery.minutes < 24 * 60 ? `，大约还能用 ${Math.floor(battery.minutes / 60)} 小时 ${battery.minutes % 60} 分钟` : '';
  return `电量 ${battery.percent}%，${charging ? '接着电源' : `正在用电池${left}`}。`;
}

function networkText(network: NonNullable<ComputerStatus['network']>) {
  if (!network.address) return `现在没有连上网络${network.wifi ? `（Wi-Fi「${network.wifi}」连着但没有地址）` : ''}。`;
  const ping = (value?: { lost: number; ms: number } | null) => (!value ? '没测' : value.ms < 0 ? '不通' : `${value.ms} 毫秒${value.lost ? `，4 次丢了 ${value.lost} 次` : ''}`);
  return [
    `${network.wifi ? `连的是 Wi-Fi「${network.wifi}」` : `没连 Wi-Fi，走的是「${network.adapter}」`}，本机地址 ${network.address}。`,
    `到路由器：${ping(network.router)}；到外网：${ping(network.internet)}；查网址${network.names ? `要 ${network.namesMs} 毫秒` : '失败'}。`,
    '外网在 60 毫秒以内、没有丢包就算正常；路由器这一段慢是家里网络的问题，只有外网慢是运营商或代理的问题。没有测下载速度。',
  ].join('');
}

/** What was read, in words she can pass on. */
export function describeComputerStatus(status: ComputerStatus) {
  const lines: string[] = [];
  if ('battery' in status) lines.push(batteryText(status.battery));
  if (status.disks) lines.push(`硬盘：${status.disks.map((disk) => `${disk.name}${disk.label ? `（${disk.label}）` : ''} 剩 ${disk.free} GB，共 ${disk.size} GB${disk.free / disk.size < 0.1 ? '，快满了' : ''}`).join('；')}。`);
  if (status.performance) {
    const now = status.performance;
    lines.push(`处理器用了 ${now.cpu}%，内存 ${now.memoryTotal} GB 里还空 ${now.memoryFree} GB。`);
    lines.push(`占内存最多：${PERFORMANCE_PROGRAMS(now.byMemory, 'mb')}。`);
    lines.push(now.byCpu.length ? `占处理器最多：${PERFORMANCE_PROGRAMS(now.byCpu, 'cpu')}。` : '现在没有哪个程序明显占处理器。');
  }
  if (status.gpus) lines.push(status.gpus.length ? status.gpus.map((gpu) => `${gpu.name}：用了 ${gpu.load}%，显存 ${gpu.used} / ${gpu.total} MB，温度 ${Math.round(Number(gpu.temperature))} 度。`).join('') : '这台电脑的显卡读不到实时占用和温度（只支持 NVIDIA）。');
  if (status.network) lines.push(networkText(status.network));
  if (typeof status.updateCount === 'number') lines.push(status.updateCount ? `有 ${status.updateCount} 个 Windows 更新：${(status.updates ?? []).join('；')}。要装就打开更新设置页，由用户点。` : 'Windows 已经是最新的。');
  return lines.join('\n');
}

const computerStatus: PlatformCapability = {
  args: [{ description: 'battery 电量，disk 各个盘剩多少，performance 谁在占内存和处理器，gpu 显卡占用和温度，network 连的什么网、快不快、本机 IP，updates 有没有 Windows 更新（要半分钟左右）。', enumValues: Object.keys(TITLES), key: 'about', required: true, type: 'string' }],
  describe: (args) => TITLES[stringArg(args, 'about')] ?? '看电脑状态',
  description: 'How this computer is doing right now: “电量还剩多少”“C 盘还剩多少”“电脑好卡，谁在占内存”“显卡温度多少”“网怎么这么慢”“我的 IP 是多少”“连的是哪个 Wi-Fi”“有没有系统更新”. Only looks. What hardware it has is system_info; how big a folder is or what fills a disk is files with action size.',
  group: '电脑',
  id: 'computer.status',
  risk: 'read',
  run: async (_context, args) => {
    const about = stringArg(args, 'about');
    if (!TITLES[about]) return { ok: false, text: `about 只能是 ${Object.keys(TITLES).join('、')}。` };
    const result = await computerControl({ about, kind: 'status' });
    return result.ok && result.status ? { ok: true, text: describeComputerStatus(result.status) } : { ok: false, text: `没读到：${result.error ?? '未知原因'}` };
  },
  title: '电脑状态',
};

export const COMPUTER_STATUS_CAPABILITIES: PlatformCapability[] = [computerStatus];
