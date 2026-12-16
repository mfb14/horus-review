#!/usr/bin/env node
// Fake reviewer CLI for tests. Behaviour is chosen by FAKE_MODE:
//   echo-stdin            -> {"result": <stdin length>, "argv": [...]}
//   json:<file>           -> prints the file's content
//   by-content:<a>,<b>    -> prints file a unless stdin contains "if (!nums.length)", then file b
//   sleep                 -> sleeps 60s
//   exit:<n>              -> writes "boom" to stderr and exits n
//   env                   -> prints HORUS_ACTIVE
//   mutate                -> appends a line to the first file in cwd, then prints an APPROVE result
//   version               -> prints "fake 1.0.0"
// Always writes argv as JSON to FAKE_ARGV_OUT when set. If argv has "-o <path>",
// the output is also written to that path.
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
if (process.env.FAKE_ARGV_OUT) fs.writeFileSync(process.env.FAKE_ARGV_OUT, JSON.stringify(argv));
if (process.env.FAKE_CALLS_OUT) fs.appendFileSync(process.env.FAKE_CALLS_OUT, 'call\n');
const mode = process.env.FAKE_MODE || 'echo-stdin';

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function emit(text) {
  const oi = argv.indexOf('-o');
  if (oi !== -1 && argv[oi + 1]) fs.writeFileSync(argv[oi + 1], text);
  process.stdout.write(text);
}

if (argv.includes('--version') || argv[0] === 'version' || mode === 'version') {
  process.stdout.write('fake 1.0.0\n');
  process.exit(0);
}

const APPROVE = JSON.stringify({ verdict: 'APPROVE', summary: 'ok', findings: [] });

if (mode === 'echo-stdin') {
  const input = readStdin();
  emit(JSON.stringify({ result: String(input.length), argv }));
} else if (mode.startsWith('json:')) {
  readStdin();
  emit(fs.readFileSync(mode.slice(5), 'utf8'));
} else if (mode.startsWith('by-content:')) {
  const [a, b] = mode.slice(11).split(',');
  const input = readStdin();
  emit(fs.readFileSync(input.includes('if (!nums.length)') ? b : a, 'utf8'));
} else if (mode === 'sleep') {
  setTimeout(() => {}, 60_000);
} else if (mode.startsWith('exit:')) {
  process.stderr.write('boom\n');
  process.exit(Number(mode.slice(5)));
} else if (mode === 'env') {
  readStdin();
  emit(String(process.env.HORUS_ACTIVE));
} else if (mode === 'mutate') {
  readStdin();
  const files = fs.readdirSync(process.cwd()).filter((f) => fs.statSync(path.join(process.cwd(), f)).isFile());
  if (files[0]) fs.appendFileSync(path.join(process.cwd(), files[0]), '\n// mutated\n');
  emit(APPROVE);
}

// spawn-sleep:<marker> -> starts a grandchild that writes <marker> after 3s, then waits 60s.
if (mode.startsWith('spawn-sleep:')) {
  const { spawn } = await import('node:child_process');
  const marker = mode.slice(12);
  spawn(process.execPath, ['-e', `setTimeout(()=>require('fs').writeFileSync(${JSON.stringify(marker)},'x'),3000)`], { stdio: 'ignore' });
  setTimeout(() => {}, 60_000);
}
