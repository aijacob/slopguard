// Minimal, tolerant TOML reader: enough for pyproject.toml, Cargo.toml,
// Cargo.lock, poetry.lock and uv.lock. Unknown or broken constructs are
// skipped rather than thrown, because a half-written manifest during an edit
// must never crash the hook.

export function parseToml(text) {
  const root = {};
  let current = root;
  const src = String(text).replace(/\r\n?/g, '\n');
  let i = 0;

  const ws = () => {
    while (i < src.length && (src[i] === ' ' || src[i] === '\t')) i++;
  };
  const wsnl = () => {
    for (;;) {
      while (i < src.length && /[ \t\n]/.test(src[i])) i++;
      if (src[i] === '#') {
        while (i < src.length && src[i] !== '\n') i++;
        continue;
      }
      break;
    }
  };
  const skipLine = () => {
    while (i < src.length && src[i] !== '\n') i++;
  };

  function parseKey() {
    const parts = [];
    for (;;) {
      ws();
      if (src[i] === '"' || src[i] === "'") parts.push(parseString());
      else {
        const m = /^[A-Za-z0-9_-]+/.exec(src.slice(i));
        if (!m) throw new Error('bad key');
        parts.push(m[0]);
        i += m[0].length;
      }
      ws();
      if (src[i] === '.') {
        i++;
        continue;
      }
      return parts;
    }
  }

  function parseString() {
    if (src.startsWith('"""', i) || src.startsWith("'''", i)) {
      const q = src.slice(i, i + 3);
      i += 3;
      if (src[i] === '\n') i++;
      const end = src.indexOf(q, i);
      const raw = end === -1 ? src.slice(i) : src.slice(i, end);
      i = end === -1 ? src.length : end + 3;
      while (src[i] === q[0]) i++;
      return q === '"""' ? unescape(raw.replace(/\\\n\s*/g, '')) : raw;
    }
    const q = src[i];
    i++;
    let out = '';
    while (i < src.length && src[i] !== q && src[i] !== '\n') {
      if (q === '"' && src[i] === '\\') {
        out += src.slice(i, i + 2);
        i += 2;
        continue;
      }
      out += src[i];
      i++;
    }
    i++;
    return q === '"' ? unescape(out) : out;
  }

  function unescape(s) {
    return s.replace(/\\(u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|.)/g, (_, e) => {
      if (e[0] === 'u' || e[0] === 'U') return String.fromCodePoint(parseInt(e.slice(1), 16));
      return { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', '\\': '\\' }[e] ?? e;
    });
  }

  function parseValue() {
    ws();
    const c = src[i];
    if (c === '"' || c === "'") return parseString();
    if (c === '[') {
      i++;
      const arr = [];
      for (;;) {
        wsnl();
        if (src[i] === ']') {
          i++;
          return arr;
        }
        if (i >= src.length) return arr;
        arr.push(parseValue());
        wsnl();
        if (src[i] === ',') i++;
      }
    }
    if (c === '{') {
      i++;
      const obj = {};
      for (;;) {
        wsnl();
        if (src[i] === '}') {
          i++;
          return obj;
        }
        if (i >= src.length) return obj;
        const key = parseKey();
        ws();
        if (src[i] !== '=') throw new Error('expected =');
        i++;
        setPath(obj, key, parseValue());
        wsnl();
        if (src[i] === ',') i++;
      }
    }
    const m = /^[^\s,\]}#]+/.exec(src.slice(i));
    if (!m) throw new Error('bad value');
    i += m[0].length;
    const v = m[0];
    if (v === 'true') return true;
    if (v === 'false') return false;
    if (/^[+-]?\d[\d_]*$/.test(v)) return Number(v.replace(/_/g, ''));
    if (/^[+-]?\d[\d_]*(\.\d+)?([eE][+-]?\d+)?$/.test(v)) return Number(v.replace(/_/g, ''));
    return v;
  }

  function setPath(obj, keys, value) {
    let o = obj;
    for (const k of keys.slice(0, -1)) {
      if (typeof o[k] !== 'object' || o[k] === null) o[k] = {};
      o = Array.isArray(o[k]) ? o[k][o[k].length - 1] : o[k];
    }
    o[keys[keys.length - 1]] = value;
  }

  function tableAt(keys, isArray) {
    let o = root;
    keys.forEach((k, idx) => {
      const last = idx === keys.length - 1;
      if (last && isArray) {
        if (!Array.isArray(o[k])) o[k] = [];
        o[k].push({});
        o = o[k][o[k].length - 1];
        return;
      }
      if (o[k] === undefined || typeof o[k] !== 'object' || o[k] === null) o[k] = {};
      o = Array.isArray(o[k]) ? o[k][o[k].length - 1] : o[k];
    });
    return o;
  }

  while (i < src.length) {
    wsnl();
    if (i >= src.length) break;
    const lineStart = i;
    try {
      if (src[i] === '[') {
        const isArray = src[i + 1] === '[';
        i += isArray ? 2 : 1;
        const keys = parseKey();
        ws();
        i += isArray ? 2 : 1;
        current = tableAt(keys, isArray);
        skipLine();
        continue;
      }
      const key = parseKey();
      ws();
      if (src[i] !== '=') throw new Error('expected =');
      i++;
      setPath(current, key, parseValue());
      ws();
      if (src[i] === '#') skipLine();
    } catch {
      i = lineStart;
      skipLine();
    }
  }
  return root;
}
