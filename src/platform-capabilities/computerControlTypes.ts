// What the small controls of the computer answer (electron/computerControl/).

export interface MediaPlayerState { app: string; artist?: string; reached?: boolean; status: string; title: string }
export interface ScreenLevel { kind: 'builtin' | 'external'; level: number; name: string; target?: number }
export interface AudioOutputState { current: boolean; name: string }
export interface EndableProgram { file: string; hung: boolean; label: string; mb: number; windows: string[] }

export interface StatusProgram { count: number; cpu: number; label: string; mb: number; name: string }
export interface ComputerStatus {
  battery?: { minutes: number; percent: number; status: number } | null;
  disks?: { free: number; label: string; name: string; size: number }[];
  gpus?: { load: string; name: string; temperature: string; total: string; used: string }[];
  network?: { adapter: string; address?: string; internet?: { lost: number; ms: number }; names?: boolean; namesMs?: number; router?: { lost: number; ms: number } | null; wifi: string };
  performance?: { byCpu: StatusProgram[]; byMemory: StatusProgram[]; cpu: number; memoryFree: number; memoryTotal: number };
  updateCount?: number;
  updates?: string[];
}

export interface ComputerFileEntry { bytes?: number; kind: string; modifiedAt?: number; partial?: boolean; path: string; sizeBytes?: number; snippet?: string }
export interface DeletedItem { at: number; from: string; name: string; size: number }

export interface DisplayNow { height: number; hz: number; width: number }
/** A folder of a program; `data`: its saves and settings. */
export interface ProgramFolder { bytes: number; complete?: boolean; data?: boolean; files?: number; inside?: string[]; path: string; why?: string }
export interface FoundProgram { id?: string; mb?: number; name: string; publisher?: string; version?: string }
/** One place in a file: `find` as it stands there, `text` instead of it. */
export interface FileTextEdit { all?: boolean; find: string; text: string }
export interface FileTextChange { after: string; before: string; line: number; sheet?: string }
export interface AppSound { label: string; level: number; muted: boolean; playing: boolean }

export type ComputerControlRequest =
  | { action: string; kind: 'media' }
  | { action: string; kind: 'brightness'; percent?: number | null; screen?: string }
  | { action: 'outputs' | 'use_output'; device?: string; kind: 'audioOutput' }
  | { action: 'find' | 'end'; kind: 'program'; name?: string; ticket?: string }
  | { action: 'front' | 'show_desktop' | 'restore_all' | 'on_top' | 'not_on_top'; hwnd?: number; kind: 'window' }
  | { action: 'read' | 'write' | 'clear' | 'write_image'; dataUrl?: string; kind: 'clipboard'; text?: string }
  | { dataUrl: string; folder?: string; kind: 'pictureFile'; name?: string }
  | { about: string; kind: 'status' }
  | { action: 'start' | 'append' | 'finish'; extension?: string; id?: string; kind: 'recording'; piece?: Uint8Array }
  | { action: string; id?: string; kind: 'programs'; name?: string; on?: boolean; paths?: string[]; permanent?: boolean }
  | { action: string; height?: number; hz?: number; kind: 'display'; screen?: string; value?: string; width?: number }
  | { action: string; hwnd?: number; kind: 'system'; minutes?: number; on?: boolean; value?: string }
  | { action: 'app' | 'microphone' | 'wireless'; app?: string; change?: string; device?: string; kind: 'appAudio'; on?: boolean; percent?: number }
  | { action: string; check?: boolean; days?: number; edits?: FileTextEdit[]; kind: 'files'; offset?: number; overwrite?: boolean; path?: string; paths?: string[]; query?: string; text?: string; to?: string };

export interface ComputerControlResult {
  already?: boolean;
  apps?: AppSound[];
  bytes?: number;
  can?: boolean;
  changes?: FileTextChange[];
  choices?: string[];
  complete?: boolean;
  count?: number;
  devices?: { connected: boolean; name: string }[];
  displays?: { now: DisplayNow; primary: boolean }[];
  dryRun?: boolean;
  /** 'no-player', 'no-screen', 'several', 'expired' … or what Windows said. */
  error?: string;
  entries?: ComputerFileEntry[];
  /** Names in the new folder after unpacking. */
  entryNames?: string[];
  files?: number;
  /** The table has formulas: Excel works them out again when it opens the file. */
  formulas?: boolean;
  folders?: ProgramFolder[];
  found?: FoundProgram[];
  /** Installed games that are started and removed through this program. */
  games?: string[];
  gone?: boolean;
  hwnd?: number;
  id?: string;
  image?: boolean;
  items?: DeletedItem[];
  left?: string[];
  length?: number;
  /** Still in the list of installed programs. */
  listed?: boolean;
  looked?: number;
  matches?: ComputerFileEntry[];
  mb?: number;
  minutes?: number;
  missed?: string[];
  muted?: boolean;
  /** Seconds until a display change goes back unless it is kept. */
  needsKeep?: number;
  now?: DisplayNow;
  offline?: boolean;
  on?: boolean;
  ok: boolean;
  /** Looked at before it was removed, not found by its name now. */
  recorded?: boolean;
  /** Programs with a window, when the words matched none. */
  open?: string[];
  outputs?: AudioOutputState[];
  /** The program is this app itself. */
  own?: boolean;
  path?: string;
  players?: MediaPlayerState[];
  printer?: string;
  projection?: string;
  programs?: EndableProgram[];
  protectedName?: string;
  reached?: boolean;
  screens?: ScreenLevel[];
  sizeBytes?: number;
  startup?: { admin?: boolean; name: string; on: boolean }[];
  status?: ComputerStatus;
  to?: number;
  total?: number;
  text?: string;
  title?: string;
  ticket?: string;
  unclear?: { count: number; name: string };
  used?: string;
}

export function computerControl(request: ComputerControlRequest): Promise<ComputerControlResult> {
  const bridge = typeof window === 'undefined' ? undefined : window.desktopPetShell?.computerControl;
  return bridge ? bridge(request) : Promise.resolve({ error: '只有桌面版能做。', ok: false });
}

export const TEST_MODE_NOTE = '【测试模式，没有真的改】';
