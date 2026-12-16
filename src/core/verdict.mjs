// Turns whatever the reviewer printed into { verdict, summary, findings }.
const VERDICTS = ['APPROVE', 'CHANGES_REQUESTED'];
const SEVERITIES = ['critical', 'important', 'minor'];

function isResult(obj) {
  return obj && typeof obj === 'object' && VERDICTS.includes(String(obj.verdict || '').toUpperCase());
}

/** Yields each balanced {...} substring, respecting JSON strings. */
function* jsonObjects(text) {
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          yield text.slice(start, i + 1);
          break;
        }
      }
    }
  }
}

/** The reviewer's own answer comes last; earlier objects may be echoed from the reviewed code. */
function findJson(text) {
  let last = null;
  for (const cand of jsonObjects(text)) {
    try {
      const obj = JSON.parse(cand);
      if (isResult(obj)) last = obj;
    } catch {
      // keep looking
    }
  }
  return last;
}

function normalizeFindings(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((f) => f && typeof f === 'object')
    .map((f) => ({
      severity: SEVERITIES.includes(String(f.severity).toLowerCase()) ? String(f.severity).toLowerCase() : 'important',
      file: String(f.file ?? ''),
      line: Number.isInteger(f.line) ? f.line : Number.parseInt(f.line, 10) || 0,
      issue: String(f.issue ?? ''),
      fix: String(f.fix ?? ''),
    }));
}

export function parseReviewOutput(rawText, json, blockOn = ['critical', 'important']) {
  const text = String(rawText || '');
  let obj = isResult(json) ? json : null;
  if (!obj && text) obj = findJson(text);

  if (obj) {
    const findings = normalizeFindings(obj.findings);
    let verdict = String(obj.verdict).toUpperCase();
    const blocking = findings.some((f) => blockOn.includes(f.severity));
    if (blocking) verdict = 'CHANGES_REQUESTED';
    else if (verdict === 'CHANGES_REQUESTED' && findings.length > 0) verdict = 'APPROVE'; // only non-blocking notes
    return { verdict, summary: String(obj.summary ?? ''), findings, parsed: 'json' };
  }

  const m = text.match(/VERDICT:\s*(CHANGES_REQUESTED|APPROVE)/i);
  if (m) {
    const summary = text.slice(m.index + m[0].length).trim();
    return { verdict: m[1].toUpperCase(), summary, findings: [], parsed: 'text' };
  }
  return { verdict: 'UNKNOWN', summary: text.trim().slice(0, 2000), findings: [], parsed: 'none' };
}

export function formatReport(result) {
  const lines = [`VERDICT: ${result.verdict}`];
  if (result.summary) lines.push('', result.summary);
  if (result.findings?.length) {
    lines.push('');
    for (const f of result.findings) {
      const where = f.line ? `${f.file}:${f.line}` : f.file;
      lines.push(`- [${f.severity}] ${where} — ${f.issue}${f.fix ? ` → ${f.fix}` : ''}`);
    }
  }
  return lines.join('\n');
}
