#!/usr/bin/env node
// Fake engram for tests. Appends argv to FAKE_ENGRAM_LOG (one JSON line per call).
// `version` -> "engram 9.9.9"; `context` -> FAKE_ENGRAM_CONTEXT or "No previous sessions".
import fs from 'node:fs';

const argv = process.argv.slice(2);
if (process.env.FAKE_ENGRAM_LOG) fs.appendFileSync(process.env.FAKE_ENGRAM_LOG, JSON.stringify(argv) + '\n');
if (argv[0] === 'version') process.stdout.write('engram 9.9.9\n');
else if (argv[0] === 'context') process.stdout.write(process.env.FAKE_ENGRAM_CONTEXT || 'No previous sessions found.\n');
else if (argv[0] === 'save') process.stdout.write('Saved\n');
