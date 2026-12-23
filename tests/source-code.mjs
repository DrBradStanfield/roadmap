import { readFileSync } from 'node:fs';
import ts from 'typescript';

const blank = text => text.replace(/[^\r\n]+/g, ' ');

// Only scan trivia between parsed tokens. Regexes, JSX text and template
// literals can all contain comment delimiters.
function typescript(source, file) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  let result = '', end = 0;
  function visit(node) {
    if (ts.isJSDoc(node)) return;
    if (!ts.isToken(node)) {
      node.getChildren(tree).forEach(visit);
      return;
    }
    const start = node.getStart(tree);
    if (start > end) {
      result += source.slice(end, start).replace(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, blank);
    }
    result += source.slice(start, node.end);
    end = node.end;
  }
  visit(tree);
  return result + source.slice(end);
}

function swift(source) {
  const tokens = /(#*)("""|")|\/\/[^\r\n]*|\/\*|[()]/g;
  const interpolations = [];
  let result = '', end = 0, token;
  function string(quote, hashes) {
    const close = quote + hashes;
    const escape = '\\' + hashes;
    while (tokens.lastIndex < source.length) {
      const i = tokens.lastIndex;
      if (source.startsWith(close, i)) {
        tokens.lastIndex += close.length;
        return;
      }
      if (source.startsWith(escape + '(', i)) {
        tokens.lastIndex += escape.length + 1;
        interpolations.push({ quote, hashes, depth: 1 });
        return;
      }
      tokens.lastIndex += source.startsWith(escape, i) ? escape.length + 1 : 1;
    }
  }
  while ((token = tokens.exec(source))) {
    if (token[2]) {
      string(token[2], token[1]);
      continue;
    }
    if (token[0] === '(' || token[0] === ')') {
      const current = interpolations.at(-1);
      if (current) {
        current.depth += token[0] === '(' ? 1 : -1;
        if (!current.depth) {
          interpolations.pop();
          string(current.quote, current.hashes);
        }
      }
      continue;
    }
    if (token[0] === '/*') {
      let depth = 1;
      while (depth && tokens.lastIndex < source.length) {
        const pair = source.slice(tokens.lastIndex, tokens.lastIndex + 2);
        if (pair === '/*') depth++;
        if (pair === '*/') depth--;
        tokens.lastIndex += pair === '/*' || pair === '*/' ? 2 : 1;
      }
    }
    result += source.slice(end, token.index) + blank(source.slice(token.index, tokens.lastIndex));
    end = tokens.lastIndex;
  }
  return result + source.slice(end);
}

export function stripComments(source, file = 'source.ts') {
  if (file.endsWith('.swift')) return swift(source);
  if (file.endsWith('.sh')) {
    return source.replace(/'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\.|(?<![^\s;|&()])#[^\n]*/g,
      token => token.startsWith('#') ? blank(token) : token);
  }
  return /\.[cm]?[jt]sx?$/.test(file) ? typescript(source, file) : source;
}

export function readCode(file) {
  const code = stripComments(readFileSync(file, 'utf8'), String(file));
  if (!code.trim() && !String(file).endsWith('.d.ts')) throw new Error(`no code in ${file}`);
  return code;
}
