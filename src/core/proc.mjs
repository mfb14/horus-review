// Runs reviewer / helper CLIs. Never throws; the prompt goes through stdin so it
// is not limited by the OS command-line length.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const WIN = process.platform === 'win32';

export function resolveBin(name, binPath = '') {
  if (binPath) return fs.existsSync(binPath) ? binPath : null;
  if (!name) return null;
  if (path.isAbsolute(name) || /[\\/]/.test(name)) return fs.existsSync(name) ? name : null;
  const exts = WIN ? ['.exe', '.cmd', '.bat', '.com', ''] : [''];
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      const p = path.join(dir, name + ext);
      try {
        if (fs.statSync(p).isFile()) return p;
      } catch {
        // not here
      }
    }
  }
  return null;
}

function cmdQuote(arg) {
  const s = String(arg);
  if (s && !/[\s"&|<>^%()!,;=]/.test(s)) return s;
  return `"${s.replace(/"/g, '""')}"`;
}

// cmd.exe expands %VAR% and !VAR! even inside quotes (e.g. %CMDCMDLINE:~-1% yields a quote),
// and a newline ends the command. Such arguments are refused rather than escaped.
const CMD_UNSAFE = /[%!\r\n]/;

function plan(bin, args) {
  if (/\.(mjs|cjs|js)$/i.test(bin)) return { file: process.execPath, args: [bin, ...args], verbatim: false };
  if (WIN && /\.(cmd|bat)$/i.test(bin)) {
    const bad = args.find((a) => CMD_UNSAFE.test(String(a)));
    if (bad !== undefined) return { error: `refusing to pass an argument with an unsafe character (% ! or newline) to ${path.basename(bin)}` };
    const line = [bin, ...args].map(cmdQuote).join(' ');
    return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
  }
  return { file: bin, args, verbatim: false };
}

/**
 * @returns {{ code: number, stdout: string, stderr: string, timedOut: boolean, error: string }}
 */
export function runCli({ bin, args = [], input = '', cwd, timeoutMs = 180_000, env = {} }) {
  const p = plan(bin, args);
  if (p.error) return { code: -1, stdout: '', stderr: '', timedOut: false, error: p.error };
  const r = spawnSync(p.file, p.args, {
    cwd: cwd || process.cwd(),
    input,
    encoding: 'utf8',
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    windowsVerbatimArguments: p.verbatim,
    env: { ...process.env, ...env, HORUS_ACTIVE: '1' },
  });
  const timedOut = r.error?.code === 'ETIMEDOUT';
  return {
    code: typeof r.status === 'number' ? r.status : -1,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
    timedOut,
    error: timedOut ? `timeout after ${Math.round(timeoutMs / 1000)}s` : r.error ? r.error.message : '',
  };
}

function killTree(child) {
  try {
    if (WIN) spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' });
    else process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // already gone
    }
  }
}

/**
 * Async variant for long-running reviewer calls: on timeout the whole process tree
 * is killed (npm .cmd shims and node wrappers otherwise leave the real CLI running).
 */
export function runCliAsync({ bin, args = [], input = '', cwd, timeoutMs = 180_000, env = {} }) {
  const p = plan(bin, args);
  if (p.error) return Promise.resolve({ code: -1, stdout: '', stderr: '', timedOut: false, error: p.error });
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let child;
    let timer = null;
    const done = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };
    try {
      child = spawn(p.file, p.args, {
        cwd: cwd || process.cwd(),
        windowsHide: true,
        windowsVerbatimArguments: p.verbatim,
        detached: !WIN,
        env: { ...process.env, ...env, HORUS_ACTIVE: '1' },
      });
    } catch (err) {
      return done({ code: -1, stdout: '', stderr: '', timedOut: false, error: err.message });
    }
    timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);
    const cap = 8 * 1024 * 1024;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => (stdout = (stdout + d).slice(-cap)));
    child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-cap)));
    child.on('error', (err) => done({ code: -1, stdout, stderr, timedOut: false, error: err.message }));
    child.on('close', (code) =>
      done({
        code: typeof code === 'number' ? code : -1,
        stdout,
        stderr,
        timedOut,
        error: timedOut ? `timeout after ${Math.round(timeoutMs / 1000)}s` : '',
      })
    );
    child.stdin.on('error', () => {});
    child.stdin.end(input || '');
  });
}
