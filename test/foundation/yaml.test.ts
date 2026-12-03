import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontMatter, parseYaml, stringifyFrontMatter, stringifyYaml, type YamlMap } from '../../src/foundation/yaml.ts';
import { PrinciplesError } from '../../src/foundation/errors.ts';

function roundTrip(x: YamlMap): void {
  const text = stringifyYaml(x);
  const parsed = parseYaml(text);
  assert.deepEqual(parsed, x);
  assert.equal(stringifyYaml(parsed), text);
}

function yamlError(src: string, line?: number): PrinciplesError {
  try {
    parseYaml(src);
  } catch (e) {
    assert.ok(e instanceof PrinciplesError, 'expected PrinciplesError');
    assert.equal(e.code, 'E_YAML');
    assert.equal(typeof e.details.line, 'number', `no line number in: ${e.message}`);
    if (line !== undefined) assert.equal(e.details.line, line);
    return e;
  }
  assert.fail(`expected E_YAML for ${JSON.stringify(src)}`);
}

test('round trip: scalars, collections, nesting', () => {
  roundTrip({
    a: 'plain',
    n: 42,
    neg: -7,
    f: 1.5,
    t: true,
    fl: false,
    nul: null,
    emptyList: [],
    emptyMap: {},
    list: ['x', 'y', 3, true, null],
    nested: { a: { b: { c: 'deep' } }, l: [{ k: 1, j: 'two' }, { k: 3 }] },
    listOfLists: [['a', 'b'], []],
    listOfEmptyMaps: [{}],
    mapWithList: { items: [{ a: [1, 2], b: { c: [] } }] },
  });
});

test('round trip: tricky strings', () => {
  roundTrip({
    yes: 'yes',
    no: 'No',
    t: 'true',
    f: 'FALSE',
    nul: 'null',
    tilde: '~',
    num: '123',
    neg: '-5',
    flt: '1.5',
    colon: 'a: b',
    hash: 'a #b',
    trailingColon: 'abc:',
    empty: '',
    spaces: '  leading',
    dash: '- not a list',
    quote: 'say "hi"',
    single: "it's",
    backslash: 'a\\b',
    flow: '[x]',
    brace: '{x}',
    unicode: 'caf\u00e9 \u2713',
    ctrl: 'a\u0001b',
    tab: 'a\tb',
    path: 'src/foundation/x.ts',
  });
});

test('plain vs quoted choice in output', () => {
  const out = stringifyYaml({ a: 'plain', b: 'yes', c: 'true', d: 'null', e: '42', f: 'a: b', g: 'a #b', h: '' });
  const lines = out.trim().split('\n');
  assert.deepEqual(lines, ['a: plain', 'b: "yes"', 'c: "true"', 'd: "null"', 'e: "42"', 'f: "a: b"', 'g: "a #b"', 'h: ""']);
  assert.equal(parseYaml(out).c, 'true');
  assert.equal(parseYaml(out).d, 'null');
});

test('block scalars: | and |- with blank lines', () => {
  const x: YamlMap = {
    clip: 'line one\nline two\n',
    strip: 'line one\nline two',
    blank: 'para one\n\npara two\n',
    blankStrip: 'a\n\n\nb',
  };
  const text = stringifyYaml(x);
  assert.match(text, /clip: \|\n/);
  assert.match(text, /strip: \|-\n/);
  roundTrip(x);
  assert.deepEqual(parseYaml('k: |\n  a\n\n  b\nnext: 1\n'), { k: 'a\n\nb\n', next: 1 });
  assert.deepEqual(parseYaml('k: |-\n  a\n  b\n'), { k: 'a\nb' });
});

test('a string ending in two newlines is written double-quoted', () => {
  const x: YamlMap = { k: 'text\n\n' };
  const text = stringifyYaml(x);
  assert.equal(text, 'k: "text\\n\\n"\n');
  roundTrip(x);
});

test('same-indent sequence under a key', () => {
  assert.deepEqual(parseYaml('key:\n- a\n- b\nother: 1\n'), { key: ['a', 'b'], other: 1 });
  assert.deepEqual(parseYaml('key:\n- a: 1\n  b: 2\n- a: 3\n'), { key: [{ a: 1, b: 2 }, { a: 3 }] });
});

test('full-line comments are ignored', () => {
  const src = '# top\na: 1\n  # indented comment\nb:\n# between\n  - xx\n\n  - yy\n';
  assert.deepEqual(parseYaml(src), { a: 1, b: ['xx', 'yy'] });
});

test('single-quoted strings with doubled quote', () => {
  assert.deepEqual(parseYaml("a: 'it''s'\nb: 'x: y'\n"), { a: "it's", b: 'x: y' });
});

test('null, tilde and booleans parse', () => {
  assert.deepEqual(parseYaml('a: null\nb: ~\nc: true\nd: false\ne:\n'), { a: null, b: null, c: true, d: false, e: null });
});

test('rejected constructs throw E_YAML with a line number', () => {
  yamlError('a: 1\nb: {a: 1}\n', 2);
  yamlError('a: 1\nb: {x: 1}\n', 2);
  yamlError('a: &anchor 1\n', 1);
  yamlError('a: *alias\n', 1);
  yamlError('a: !!str 1\n', 1);
  yamlError('a: 1\nb: >\n  folded\n', 2);
  yamlError('a:\n\tb: 1\n', 2);
  yamlError('a: 1\nb: 2\na: 3\n', 3);
  yamlError('a: 1\nb: value # comment\n', 2);
  yamlError('a: 1\nb: "open\n', 2);
  yamlError("a: 1\nb: 'open\n", 2);
  yamlError('a: 1\nb: x: y\n', 2);
  yamlError('a: yes\n', 1);
});

test('flow lists of scalars parse; nested and trailing-comma forms are rejected', () => {
  assert.deepEqual(parseYaml('tags: [code, design]\n'), { tags: ['code', 'design'] });
  assert.deepEqual(parseYaml('x: ["a, b", \'c\', 3, true, null]\n'), { x: ['a, b', 'c', 3, true, null] });
  assert.equal(stringifyYaml({ tags: ['code'] }), 'tags:\n  - code\n');
  yamlError('x: [a, [b]]\n');
  yamlError('x: [a, b,]\n');
});

test('front matter keeps the body', () => {
  const doc = { data: { id: 'x', n: 1 } as YamlMap, body: 'Human notes.\n\nSecond paragraph.\n' };
  const text = stringifyFrontMatter(doc);
  assert.equal(text, '---\nid: x\nn: 1\n---\nHuman notes.\n\nSecond paragraph.\n');
  assert.deepEqual(parseFrontMatter(text), doc);
  assert.equal(stringifyFrontMatter({ data: { a: 1 }, body: '' }), '---\na: 1\n---\n');
  assert.deepEqual(parseFrontMatter('---\na: 1\n---\n'), { data: { a: 1 }, body: '' });
});

test('front matter errors report file-relative line numbers', () => {
  const text = '---\na: 1\nb: {bad: 1}\n---\nbody\n';
  assert.throws(
    () => parseFrontMatter(text),
    (e: unknown) => e instanceof PrinciplesError && e.code === 'E_YAML' && e.details.line === 3 && /line 3/.test(e.message),
  );
  assert.throws(() => parseFrontMatter('no front matter'), (e: unknown) => e instanceof PrinciplesError && e.details.line === 1);
  assert.throws(() => parseFrontMatter('---\na: 1\n'), (e: unknown) => e instanceof PrinciplesError && e.code === 'E_YAML');
});
