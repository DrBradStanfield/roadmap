import { expect, it } from 'vitest';
import { stripComments } from './source-code.mjs';

it('US-11 AC4c counts calls in code, including template expressions', () => {
  const source = [
    '// RecordSession.open()',
    'const url = "https://example.org/a//b"; /* ignored */ RecordSession.open(host)',
    "const s = ' // no'; const re = /[//]/; // ignored",
    'const t = `// ${/* ignored */ call()}`;',
  ].join('\n');
  const code = stripComments(source);
  expect(code.match(/RecordSession.open/g)).toHaveLength(1);
  expect(code).not.toContain('ignored');
  for (const text of ['https://example.org/a//b', "' // no'", '/[//]/', '`// ', 'call()']) expect(code).toContain(text);
  expect(stripComments('<p>// text</p> /* ignored */', 'test.tsx').trim()).toBe('<p>// text</p>');
});

it('US-25 AC11 keeps Swift strings and line numbers across nested comments', () => {
  const source = '/* Stamp /* nested */\n Stamp */ let x = #"a"//b"# // Stamp\nlet y = """\n// url\n"""';
  const code = stripComments(source, 'test.swift');
  expect(code).not.toContain('Stamp');
  expect(code.split('\n')[1]).toContain('let x = #"a"//b"#');
  expect(code).toContain('"""\n// url\n"""');
});

it('keeps shell arguments and parameter operators', () => {
  expect(stripComments('echo "#ok" ${x#prefix} // # ignored', 'test.sh').trim()).toBe('echo "#ok" ${x#prefix} //');
});

it('keeps nested Swift strings inside interpolation', () => {
  const source = String.raw`let link = "see \(make("https://example.org", /* Stamp */ id))" ; store.link(source)`;
  const code = stripComments(source, 'test.swift');
  expect(code).toContain('https://example.org');
  expect(code).not.toContain('Stamp');
  expect(code).toContain('store.link(source)');
});
