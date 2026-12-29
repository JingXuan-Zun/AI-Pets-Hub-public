import { desktopPetShellRuntime } from '../../desktopShellRuntime';

// Is the program a command starts with on this computer? Asked before the user is: "docker ps" put up
// a card for a program that was never installed (12-26).

const KNOWN_FOR_MS = 5 * 60_000;
const LOOK_MS = 8000;
const looked = new Map<string, { at: number; missing: boolean }>();

/** A bare name only: a path, a variable or an expression is left to the command itself. */
function programName(command: string) {
  return /^\s*([A-Za-z][\w.-]*)(?=\s|$)/u.exec(command)?.[1] ?? '';
}

export async function lookForProgram(command: string) {
  const name = programName(command);
  const known = looked.get(name.toLowerCase());
  if (!name || (known && Date.now() - known.at < KNOWN_FOR_MS)) return;
  const result = await desktopPetShellRuntime.runControlledCommand({ command: `Get-Command ${name} -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Name`, timeoutMs: LOOK_MS }) as { ok?: boolean; stdout?: string | null } | null;
  if (!result?.ok) return;
  const answer = (result.stdout ?? '').trim();
  looked.set(name.toLowerCase(), { at: Date.now(), missing: !answer || /没有找到/u.test(answer) });
}

export function missingProgram(command: string) {
  const name = programName(command);
  const known = name ? looked.get(name.toLowerCase()) : undefined;
  return known?.missing && Date.now() - known.at < KNOWN_FOR_MS
    ? `不能用：这台电脑没有「${name}」这个程序或命令（没装，或没加到系统路径里）。下一步：不要换写法再试，告诉用户没装，问要不要装。`
    : '';
}
