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
    // Redirections: [n]>, >>, <, <<, &>, >&, 2>&1. The target word is dropped.
    const redir = /^(\d*)(&>>|&>|>>|>&|<&|<<<|<<|>\||>|<)/.exec(s.slice(i));
    if (redir && (word === null || /^\d+$/.test(word.value)) && !(redir[2] === '<' && s[i + 1] === '(')) {
      if (word && /^\d+$/.test(word.value)) word = null;
      i += redir[0].length;
      while (s[i] === ' ' || s[i] === '\t') i++;
      // skip the target word (may be &1, a path, a quoted string)
      let depthQuote = null;
      while (i < s.length) {
        const ch = s[i];
        if (depthQuote) {
          if (ch === depthQuote) depthQuote = null;
          i++;
          continue;
        }
        if (ch === "'" || ch === '"') {
          depthQuote = ch;
          i++;
          continue;
        }
        if (' \t\n;&|()'.includes(ch) && !(ch === '&' && i > 0 && s[i - 1] === '>')) break;
        i++;
      }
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

// Splits tokens into simple commands (arrays of word strings).
export function splitCommands(tokens) {
  const commands = [];
  let cur = [];
  for (const t of tokens) {
    if (t.type === 'op') {
      if (cur.length) commands.push(cur);
      cur = [];
    } else {
      cur.push(t.value);
    }
  }
  if (cur.length) commands.push(cur);
  return commands;
}
