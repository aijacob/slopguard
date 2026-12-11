// A small POSIX-ish shell tokenizer. It does not evaluate anything; it only
// needs to find the words of each simple command well enough to spot package
// installs. Command substitutions ($(...) and backticks) are pulled out and
// returned so they can be parsed as commands of their own.

const OPERATORS = ['&&', '||', '|&', ';;', '&', '|', ';', '(', ')', '\n'];

export function tokenize(input) {
  const tokens = [];
  const subshells = [];
  let i = 0;
  const s = String(input);
  let word = null; // { value, quoted }
  const heredocs = [];

  const pushWord = () => {
    if (word !== null) tokens.push({ type: 'word', value: word.value, quoted: word.quoted });
    word = null;
  };
  const append = (ch, quoted = false) => {
    if (word === null) word = { value: '', quoted: false };
    word.value += ch;
    if (quoted) word.quoted = true;
  };

  const readSubstitution = (start, open, close) => {
    // returns index after the closing char; collects inner text
    let depth = 1;
    let j = start;
    let inS = false;
    let inD = false;
    while (j < s.length) {
      const c = s[j];
      if (c === '\\' && !inS) {
        j += 2;
        continue;
      }
      if (c === "'" && !inD) inS = !inS;
      else if (c === '"' && !inS) inD = !inD;
      else if (!inS && !inD) {
        if (open && s.startsWith(open, j)) depth++;
        else if (c === close) {
          depth--;
          if (depth === 0) {
            subshells.push(s.slice(start, j));
            return j + 1;
          }
        }
      }
      j++;
    }
    subshells.push(s.slice(start));
    return s.length;
  };

  while (i < s.length) {
    const c = s[i];
    if (c === '\\') {
      if (s[i + 1] === '\n') {
        i += 2;
        continue;
      }
      if (i + 1 < s.length) append(s[i + 1], true);
      i += 2;
      continue;
    }
    if (c === "'") {
      const end = s.indexOf("'", i + 1);
      const chunk = end === -1 ? s.slice(i + 1) : s.slice(i + 1, end);
      if (word === null) word = { value: '', quoted: true };
      word.value += chunk;
      word.quoted = true;
      i = end === -1 ? s.length : end + 1;
      continue;
    }
    if (c === '"') {
      if (word === null) word = { value: '', quoted: true };
      word.quoted = true;
      i++;
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && '"\\$`\n'.includes(s[i + 1] || '')) {
          if (s[i + 1] !== '\n') word.value += s[i + 1];
          i += 2;
          continue;
        }
        if (s[i] === '$' && s[i + 1] === '(') {
          const before = i;
          i = readSubstitution(i + 2, '(', ')');
          word.value += s.slice(before, i);
          continue;
        }
        if (s[i] === '`') {
          const before = i;
          i = readSubstitution(i + 1, null, '`');
          word.value += s.slice(before, i);
          continue;
        }
        word.value += s[i];
        i++;
      }
      i++;
      continue;
    }
    if (c === '$' && s[i + 1] === '(') {
      const before = i;
      i = readSubstitution(i + 2, '(', ')');
      append(s.slice(before, i));
      continue;
    }
    if (c === '`') {
      const before = i;
      i = readSubstitution(i + 1, null, '`');
      append(s.slice(before, i));
      continue;
    }
    if (c === '#' && word === null) {
      while (i < s.length && s[i] !== '\n') i++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      pushWord();
      i++;
      continue;
    }
    // Redirections: [n]>, >>, <, &>, >&, 2>&1, here-strings and here-docs.
    // As in a real shell, an unquoted > ends the current word (so
    // `pip install requests>=2` installs "requests"); the target is dropped.
    const redir = /^(&>>|&>|>>|>&|<&|<<<|<<-|<<|>\||>|<)/.exec(s.slice(i));
    if (redir && !(redir[1] === '<' && s[i + 1] === '(')) {
      if (word && /^\d+$/.test(word.value)) word = null;
      else pushWord();
      i += redir[0].length;
      while (s[i] === ' ' || s[i] === '\t') i++;
      const targetStart = i;
      let quote = null;
      while (i < s.length) {
        const ch = s[i];
        if (quote) {
          if (ch === quote) quote = null;
          i++;
          continue;
        }
        if (ch === "'" || ch === '"') {
          quote = ch;
          i++;
          continue;
        }
        if (' \t\n;|()<>'.includes(ch) || (ch === '&' && i > targetStart)) break;
        i++;
      }
      if (redir[1] === '<<' || redir[1] === '<<-') {
        heredocs.push({
          delimiter: s.slice(targetStart, i).replace(/['"\\]/g, ''),
          strip: redir[1] === '<<-',
          toShell: feedsShell(tokens, word),
        });
      }
      continue;
    }
    // A newline after a here-doc operator starts its body: skip it up to the
    // delimiter line so text written to files is not read as commands.
    if (c === '\n' && heredocs.length) {
      pushWord();
      tokens.push({ type: 'op', value: '\n' });
      i++;
      for (const doc of heredocs) {
        const body = [];
        for (;;) {
          if (i >= s.length) break;
          const nl = s.indexOf('\n', i);
          const line = nl === -1 ? s.slice(i) : s.slice(i, nl);
          i = nl === -1 ? s.length : nl + 1;
          if ((doc.strip ? line.replace(/^\t+/, '') : line) === doc.delimiter) break;
          body.push(line);
        }
        // `bash <<EOF ... EOF` runs its body, so that body is a script to check.
        if (doc.toShell) subshells.push(body.join('\n'));
      }
      heredocs.length = 0;
      continue;
    }
    const op = OPERATORS.find((o) => s.startsWith(o, i));
    if (op) {
      pushWord();
      tokens.push({ type: 'op', value: op });
      i += op.length;
      continue;
    }
    append(c);
    i++;
  }
  pushWord();
  return { tokens, subshells };
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell']);

// True when the command that owns a here-doc is a shell interpreter.
function feedsShell(tokens, word) {
  const words = [];
  for (let k = tokens.length - 1; k >= 0 && tokens[k].type === 'word'; k--) words.unshift(tokens[k].value);
  if (word) words.push(word.value);
  const prog = words.find((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) && w !== 'sudo' && w !== 'env' && !w.startsWith('-'));
  if (!prog) return false;
  return SHELLS.has(prog.split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, ''));
}

// Splits tokens into simple commands (arrays of word strings). Parentheses
// become { group: 'open' } / { group: 'close' } markers so callers can scope
// a `cd` inside a subshell.
export function splitCommands(tokens) {
  const commands = [];
  let cur = [];
  for (const t of tokens) {
    if (t.type === 'op') {
      if (cur.length) commands.push(cur);
      cur = [];
      if (t.value === '(') commands.push({ group: 'open' });
      if (t.value === ')') commands.push({ group: 'close' });
    } else {
      cur.push(t.value);
    }
  }
  if (cur.length) commands.push(cur);
  return commands;
}
