// Development-only ring-buffer logger that flushes to modeler/debug.log via Canvas PUT /api/files/
const LOG_URL = '/api/files/modeler/debug.log';
const MAX_ENTRIES = 150;

const entries = [];
let stateProvider = null;
let flushTimer = null;
let flushing = false;
let pending = false;
let disabled = false;

function ts() {
  return new Date().toISOString().slice(11, 23); // HH:MM:SS.mmm
}

function safeStringify(obj) {
  if (obj === undefined) return '';
  if (typeof obj === 'string') return obj;
  try {
    return JSON.stringify(obj);
  } catch {
    return String(obj);
  }
}

export function devLog(level, event, detail) {
  const line = `[${ts()}] [${level}] ${event}` + (detail !== undefined ? ` ${safeStringify(detail)}` : '');
  entries.push(line);
  if (entries.length > MAX_ENTRIES) {
    entries.splice(0, entries.length - MAX_ENTRIES);
  }
  scheduleFlush(level === 'ERROR' ? 0 : 400);
}

function buildPayload() {
  const header = [];
  header.push(`# Modeler Dev Log (ring buffer max ${MAX_ENTRIES} entries)`);
  header.push(`# Updated: ${new Date().toISOString()}`);
  if (stateProvider) {
    try {
      header.push(`# State: ${safeStringify(stateProvider())}`);
    } catch (e) {
      header.push(`# State: <error: ${e.message}>`);
    }
  }
  header.push('---');
  return header.join('\n') + '\n' + entries.join('\n') + '\n';
}

function scheduleFlush(delayMs) {
  if (disabled) return;
  if (delayMs === 0) {
    clearTimeout(flushTimer);
    flushTimer = null;
    flushNow();
    return;
  }
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushNow();
  }, delayMs);
}

async function flushNow() {
  if (disabled) return;
  if (flushing) {
    pending = true;
    return;
  }
  flushing = true;
  pending = false;
  try {
    const resp = await fetch(LOG_URL, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain' },
      body: buildPayload()
    });
    if (!resp.ok && resp.status === 404) {
      disabled = true; // Not running under Canvas server
    }
  } catch {
    // Ignore network errors (e.g. opened offline)
  } finally {
    flushing = false;
    if (pending) scheduleFlush(300);
  }
}

export function initDevLog(getStateSummary) {
  stateProvider = getStateSummary;

  window.addEventListener('error', (ev) => {
    devLog('ERROR', 'window.error', {
      msg: ev.message,
      file: ev.filename,
      line: ev.lineno,
      col: ev.colno,
      stack: ev.error?.stack?.split('\n').slice(0, 4).join(' | ')
    });
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const r = ev.reason;
    devLog('ERROR', 'unhandledrejection', {
      msg: r?.message || String(r),
      stack: r?.stack?.split('\n').slice(0, 4).join(' | ')
    });
  });

  const origError = console.error.bind(console);
  console.error = (...args) => {
    origError(...args);
    devLog('ERROR', 'console.error', args.map(safeStringify).join(' '));
  };

  const origWarn = console.warn.bind(console);
  console.warn = (...args) => {
    origWarn(...args);
    devLog('WARN', 'console.warn', args.map(safeStringify).join(' '));
  };

  devLog('INFO', 'session.start', { url: location.href });
}
