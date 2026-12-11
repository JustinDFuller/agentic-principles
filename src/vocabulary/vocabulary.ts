import type { YamlMap } from '../foundation/yaml.ts';
import { PrinciplesError } from '../foundation/errors.ts';
import type { ProblemGroup } from '../problems/problems.ts';

export const GLOSS = {
  strength: {
    must: 'never deviate without asking you',
    should: 'deviate only with a stated reason',
    prefer: 'a tie-breaker when nothing else decides',
  },
  maturity: {
    workshop: 'new, still being shaped',
    tested: 'confirmed in a few uses',
    stable: 'settled; applied without review',
  },
  scope: {
    org: 'applies across your organization',
    user: 'applies in all your projects',
    project: "this repository's shared beliefs",
    project_local: 'this repository, only for you',
  },
  kind: {
    principle: 'a belief about how things should generally be done',
    meta: 'a rule about how principles are handled',
  },
  status: {
    active: 'in use',
    retired: 'no longer applied; kept for history',
    superseded: 'replaced by a newer principle with a different meaning',
    merged: 'folded into another principle; references forward to it',
    moved: 'moved to another scope; the id is unchanged',
  },
  relation: {
    precedes: 'wins over the other when both apply',
    refines: 'a more specific version of the other',
    tension: 'you decide between these case by case',
  },
} as const;

export const MARKERS = {
  citation: (id: string) => `[${id}]`,
  applying: (id: string, statement: string) => `Applying ${id}: "${statement}"`,
  principleCheck: 'Principle check:',
  recorded: (id: string, statement: string) => `Recorded ${id}: "${statement}"`,
  updated: (id: string, change: 'semantic' | 'editorial', summary: string) => `Updated ${id} (${change}): ${summary}`,
  conflict: (a: string, b: string) => `Conflict: ${a} vs ${b}`,
  resolved: (winner: string, loser: string, via: string) => `Resolved: ${winner} over ${loser} (via ${via})`,
  checkpoint: 'Principle checkpoint',
} as const;

export const AUTOMATED_PROMPT_MARKERS = {
  leading: [
    'Another Claude session sent a message',
    '[SYSTEM NOTIFICATION',
    '[Subagent hand-back]',
    '<agent-message',
    '<task-notification>',
    '<system-reminder>',
  ],
  anywhere: ['<task-notification>', '[SYSTEM NOTIFICATION - NOT USER INPUT]'],
} as const;

export function isAutomatedPrompt(text: string): boolean {
  return AUTOMATED_PROMPT_MARKERS.leading.some((m) => text.trim().startsWith(m)) || AUTOMATED_PROMPT_MARKERS.anywhere.some((m) => text.includes(m));
}

const ID = '[PTRC]-[0-9A-HJKMNP-TV-Z]{7}';
export const MARKER_PATTERNS = {
  citation: new RegExp(`\\[(P-[0-9A-HJKMNP-TV-Z]{7})\\]`, 'g'),
  applying: new RegExp(`Applying (P-[0-9A-HJKMNP-TV-Z]{7}):`, 'g'),
  principleCheck: /Principle check:/,
  recorded: new RegExp(`Recorded (${ID}):`, 'g'),
  conflict: new RegExp(`Conflict: (P-[0-9A-HJKMNP-TV-Z]{7}) vs (P-[0-9A-HJKMNP-TV-Z]{7})`, 'g'),
  resolved: new RegExp(`Resolved: (P-[0-9A-HJKMNP-TV-Z]{7}) over (P-[0-9A-HJKMNP-TV-Z]{7})`, 'g'),
  checkpoint: /Principle checkpoint/,
} as const;

export function citedPrincipleIds(message: string): string[] {
  const seen: string[] = [];
  const any = /\[(P-[0-9A-HJKMNP-TV-Z]{7})\]|Applying (P-[0-9A-HJKMNP-TV-Z]{7}):/g;
  for (const m of message.matchAll(any)) {
    const id = m[1] ?? m[2]!;
    if (!seen.includes(id)) seen.push(id);
  }
  return seen;
}

export function citationPassages(message: string): Record<string, string> {
  const paragraphs = message.split(/\n\s*\n/);
  const out: Record<string, string> = {};
  for (const id of citedPrincipleIds(message)) {
    const paragraph = paragraphs.find((p) => p.includes(MARKERS.citation(id)) || p.includes(`Applying ${id}:`));
    if (paragraph !== undefined) out[id] = truncate(flat(paragraph), 400);
  }
  return out;
}

const EFFECT_MAX = 240;
const EFFECT_MIN_WORDS = 3;
const CITATION_MARKER = /\[(P-[0-9A-HJKMNP-TV-Z]{7})\]|Applying (P-[0-9A-HJKMNP-TV-Z]{7}):(?: "[^"]*")?/g;
const CHANGED = /\bchanged:/i;
const SENTENCE_END = /[.!?](?=\s|$)/;

export function citationEffects(message: string): Record<string, string> {
  const paragraphs = message.split(/\n\s*\n/);
  const out: Record<string, string> = {};
  for (const id of citedPrincipleIds(message)) {
    const paragraph = paragraphs.find((p) => p.includes(MARKERS.citation(id)) || p.includes(`Applying ${id}:`));
    if (paragraph === undefined) continue;
    const effect = effectOf(paragraph, id);
    if (effect !== undefined) out[id] = effect;
  }
  return out;
}

function effectOf(paragraph: string, id: string): string | undefined {
  const markers = [...paragraph.matchAll(CITATION_MARKER)].map((m) => ({
    id: (m[1] ?? m[2])!,
    start: m.index!,
    end: m.index! + m[0].length,
  }));
  const own = markers.find((m) => m.id === id);
  if (own === undefined) return undefined;
  const next = markers.find((m) => m.start > own.start && m.id !== id);
  const span = paragraph.slice(own.end, next?.start ?? paragraph.length);
  const changed = CHANGED.exec(span);
  if (changed === null) return undefined;
  const rest = span.slice(changed.index + changed[0].length);
  const cuts = [rest.length];
  const sentence = SENTENCE_END.exec(rest);
  if (sentence !== null) cuts.push(sentence.index + 1);
  const close = closingParen(span.slice(0, changed.index), rest);
  if (close !== undefined) cuts.push(close);
  const cut = truncate(flat(rest.slice(0, Math.min(...cuts))), EFFECT_MAX);
  return cut.split(/\s+/).filter((w) => w !== '').length >= EFFECT_MIN_WORDS ? cut : undefined;
}

function closingParen(before: string, after: string): number | undefined {
  let depth = 0;
  for (const ch of before) {
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
  }
  if (depth === 0) return undefined;
  for (let i = 0; i < after.length; i++) {
    if (after[i] === '(') depth++;
    else if (after[i] === ')' && --depth === 0) return i;
  }
  return undefined;
}

const WIDTH = 72;
const LABEL_WIDTH = 11;

export function flat(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function wrap(text: string, width: number, indent: string): string[] {
  const words = text
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .flatMap((w) => Array.from({ length: Math.ceil(w.length / width) }, (_, i) => w.slice(i * width, (i + 1) * width)));
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if (line === '') line = w;
    else if (line.length + 1 + w.length <= width) line += ` ${w}`;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line !== '') lines.push(line);
  return lines.map((l, i) => (i === 0 ? l : `${indent}${l}`));
}

function field(label: string, value: string): string {
  const head = `  ${(label === '' ? '' : `${label}:`).padEnd(LABEL_WIDTH - 1)} `;
  return head + wrap(value, WIDTH - head.length, ' '.repeat(head.length)).join('\n');
}

function quoted(statement: string, head = '  '): string {
  return head + wrap(`"${statement}"`, WIDTH - head.length - 1, `${head} `).join('\n');
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function map(v: unknown): YamlMap {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as YamlMap) : {};
}

function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function strings(v: unknown): string[] {
  return list(v).filter((x): x is string => typeof x === 'string');
}

function gloss<T extends Record<string, string>>(table: T, key: unknown): string {
  return typeof key === 'string' && key in table ? table[key as keyof T]! : '';
}

function dateOf(ts: string): string {
  return ts.slice(0, 10);
}

export interface CardOptions {
  draftToken?: string;
  terms?: Map<string, YamlMap>;
}

export function renderPrincipleCard(p: YamlMap, opts: CardOptions = {}): string {
  const id = str(p.id);
  const maturity = str(p.maturity) || 'workshop';
  const what = p.kind === 'meta' ? 'Meta-principle' : 'Principle';
  const title = `${id !== '' ? `${what} ${id}` : `New ${what.toLowerCase()}`}${opts.draftToken ? ` (draft ${opts.draftToken})` : ''}`;
  const lines = [`${title} — ${maturity} (${gloss(GLOSS.maturity, maturity)})`];
  if (p.status !== undefined && p.status !== 'active') {
    lines.push(field('Status', `${str(p.status)} — ${gloss(GLOSS.status, p.status)}`));
  }
  const successor = str(map(p.successor).id);
  if (p.status === 'merged' && successor !== '') lines.push(field('Merged into', successor));
  lines.push(quoted(str(p.statement)));
  lines.push(field('Why', str(p.rationale)));
  lines.push(field('Strength', `${str(p.strength)} — ${gloss(GLOSS.strength, p.strength)}`));
  const scope = map(p.scope);
  lines.push(field('Scope', `${str(scope.level)} — ${gloss(GLOSS.scope, scope.level)}`));
  lines.push(field('Kind', p.kind === 'meta' ? `meta-principle (${GLOSS.kind.meta})` : 'principle'));
  if (p.kind === 'meta' && str(map(p.resolver).type) !== '') lines.push(field('Resolver', resolverText(map(p.resolver))));
  const termIds = list(p.terms).filter((t): t is string => typeof t === 'string');
  if (termIds.length > 0) {
    const names = termIds.map((t) => {
      const term = opts.terms?.get(t);
      return term !== undefined ? `${str(term.term)} (${t})` : t;
    });
    lines.push(field('Terms', names.join('; ')));
  }
  const applies = map(p.applies_when);
  if (str(applies.summary) !== '') lines.push(field('Applies', str(applies.summary)));
  if (opts.draftToken !== undefined) {
    const tags = strings(applies.tags);
    const keywords = strings(applies.keywords);
    const paths = strings(applies.paths);
    if (tags.length > 0) lines.push(field('Tags', tags.join(', ')));
    if (keywords.length > 0) lines.push(field('Keywords', keywords.join(', ')));
    if (paths.length > 0) lines.push(field('Paths', paths.join(', ')));
  }
  const exceptions = list(p.exceptions).filter((e): e is string => typeof e === 'string');
  if (exceptions.length > 0) lines.push(field('Except', exceptions.join('; ')));
  if (opts.draftToken !== undefined) {
    const examples = list(p.examples).map(map).filter((e) => str(e.text) !== '');
    examples.forEach((e, i) => lines.push(field(i === 0 ? 'Examples' : '', `${str(e.polarity)}: ${str(e.text)}`)));
  }
  lines.push(field('Source', sourceLine(map(p.provenance), str(p.created_at))));
  return lines.join('\n');
}

export function renderChangedLine(fields: string[]): string {
  return field('Changed', fields.join(', '));
}

function resolverText(resolver: YamlMap): string {
  const params = map(resolver.params);
  const value = (v: unknown): string => (Array.isArray(v) ? v.map(String).join('/') : String(v));
  const pairs = Object.keys(params)
    .sort()
    .map((k) => `${k}=${value(params[k])}`);
  return flat(`${str(resolver.type)}${pairs.length > 0 ? ` ${pairs.join(', ')}` : ''}`);
}

function sourceLine(prov: YamlMap, createdAt: string): string {
  const quotes = list(prov.quotes).map(map);
  const first = quotes[0];
  const origin = str(prov.origin);
  const describe: Record<string, string> = {
    user_stated: 'stated by you',
    elicited: 'worked out with you',
    inferred_from_correction: 'from your correction',
    mined: 'found in your existing work',
    imported: 'imported',
  };
  if (origin === 'mined') {
    const evidence = list(prov.evidence).map(map)[0];
    const where = evidence !== undefined && str(evidence.source) !== '' ? `: ${str(evidence.source)}${str(evidence.locator) !== '' ? ` (${str(evidence.locator)})` : ''}` : '';
    return `${describe.mined}${where}`;
  }
  if (first !== undefined && str(first.text) !== '') {
    return `your words, ${dateOf(str(first.at))}: "${truncate(str(first.text), 120)}"`;
  }
  const when = createdAt !== '' ? `, ${dateOf(createdAt)}` : '';
  return `${describe[origin] ?? origin}${when}`;
}

export function truncate(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

export function renderTermCard(t: YamlMap, opts: { draftToken?: string } = {}): string {
  const id = str(t.id);
  const title = `${id !== '' ? `Term ${id}` : 'New term'}${opts.draftToken ? ` (draft ${opts.draftToken})` : ''}`;
  const lines = [`${title} — "${flat(str(t.term))}"`, field('Means', str(t.definition))];
  const includes = list(t.includes).filter((x): x is string => typeof x === 'string');
  const excludes = list(t.excludes).filter((x): x is string => typeof x === 'string');
  const examples = list(t.examples).filter((x): x is string => typeof x === 'string');
  if (includes.length > 0) lines.push(field('Includes', includes.join('; ')));
  if (excludes.length > 0) lines.push(field('Excludes', excludes.join('; ')));
  if (examples.length > 0) lines.push(field('Examples', examples.join('; ')));
  return lines.join('\n');
}

export function renderRelationLine(r: YamlMap, draftToken?: string): string {
  const from = flat(str(map(r.from).id));
  const to = flat(str(map(r.to).id));
  const type = flat(str(r.type));
  const when = map(r.when);
  const anyTags = list(when.tags_any).map((t) => `#${flat(String(t))}`);
  const allTags = list(when.tags_all).map((t) => `#${flat(String(t))}`);
  const projects = list(when.projects).map((p) => flat(String(p)));
  const cond = [
    ...(anyTags.length > 0 ? [`${anyTags.join(' ')} (any)`] : []),
    ...(allTags.length > 0 ? [`all of ${allTags.join(' ')}`] : []),
    ...(projects.length > 0 ? [`in projects ${projects.join(', ')}`] : []),
    ...(flat(str(when.note)) !== '' ? [`note: ${flat(str(when.note))}`] : []),
  ];
  const condition = cond.length > 0 ? ` when ${cond.join(', ')}` : '';
  const label = str(r.id) !== '' ? flat(str(r.id)) : 'New relation';
  return `${label}: ${from} ${type} ${to}${condition} — ${gloss(GLOSS.relation, type)}${draftToken !== undefined ? ` (draft ${draftToken})` : ''}`;
}

export function renderRelationCard(r: YamlMap, draftToken?: string): string {
  const line = renderRelationLine(r, draftToken);
  const rationale = str(r.rationale);
  return rationale !== '' ? `${line}\n${field('Why', rationale)}` : line;
}

export function renderIndexLine(p: YamlMap): string {
  const tags = list(map(p.applies_when).tags).map((t) => `#${flat(String(t))}`).join(' ');
  const kind = p.kind === 'meta' ? 'meta/' : '';
  return flat(`${str(p.id)} ${kind}${str(p.strength)}/${str(p.maturity)}${tags !== '' ? ` ${tags}` : ''} ${str(p.statement)}`);
}

export function renderCaseSummary(c: YamlMap, opts: { draftToken?: string } = {}): string {
  const id = str(c.id);
  const title = id !== '' ? `Case ${id}` : `New case${opts.draftToken ? ` (draft ${opts.draftToken})` : ''}`;
  const lines = [`${title} — ${flat(str(c.outcome))}`, field('Situation', str(c.situation)), field('Decision', str(c.decision))];
  const principles = list(c.principles).map(map).map((p) => `${str(p.id)} (${str(p.role)})`);
  if (principles.length > 0) lines.push(field('Principles', principles.join('; ')));
  const resolution = map(c.resolution);
  if (str(resolution.method) !== '') {
    const via = str(resolution.via) !== '' ? ` via ${str(resolution.via)}` : '';
    const note = str(resolution.note) !== '' ? `: ${str(resolution.note)}` : '';
    lines.push(field('Resolved', `${str(resolution.method)}${via}${note}`));
  }
  if (str(c.feedback_quote) !== '') lines.push(field('Feedback', `"${truncate(str(c.feedback_quote), 160)}"`));
  const produced = list(c.produced).filter((x): x is string => typeof x === 'string');
  if (produced.length > 0) lines.push(field('Produced', produced.join('; ')));
  const tags = list(map(c.context).tags).map((t) => `#${flat(String(t))}`);
  if (tags.length > 0) lines.push(field('Tags', tags.join(' ')));
  return lines.join('\n');
}

export const MESSAGES = {
  problemsNudge: (id: string, open: number, threshold: number): string =>
    `${id} now has ${open} recorded problems at its current wording (the bar is ${threshold}). Offer to look at them together: run the principles:review skill and choose "Problems to look at"`,
  notSetUp: "agentic-principles isn't set up — run /principles:onboard",
  retired: (id: string, reason: string) => `Retired ${id}: ${reason}`,
  merged: (id: string, into: string) => `Merged ${id} into ${into}`,
  alsoPoints: (ids: string[], into: string, merged: string) => `Also points ${ids.join(', ')} at ${into}, since they were merged into ${merged}`,
  successorMoved: (into: string, merged: string) => `successor moved to ${into} by merging ${merged}`,
  indexHeader: (count: number) => `Principles index (${count}):`,
  indexMore: (n: number) => `… ${n} more; run: principles search "<words>"`,
  staleRelation: (rule: string, principle: string) => `rule ${rule} was recorded before ${principle} changed meaning`,
  staleMerged: (rule: string, principle: string) => `rule ${rule} was recorded for ${principle}, which has since been merged`,
  staleEndpoint: (rule: string, endpoint: { id: string; reason: string }): string =>
    endpoint.reason === 'merged' ? MESSAGES.staleMerged(rule, endpoint.id) : MESSAGES.staleRelation(rule, endpoint.id),
  staleSuffix: (endpoint: { id: string; reason: string }): string =>
    endpoint.reason === 'merged' ? ` (stale: ${endpoint.id} was merged)` : ` (stale: recorded before ${endpoint.id} changed)`,
  notRecorded: (ids: readonly string[]): string => `agentic-principles: not recorded, not active principles: ${ids.join(', ')}`,
  hookStopped: (event: string, e: unknown): string => {
    const message = e instanceof Error ? e.message : String(e);
    const hint = e instanceof PrinciplesError && e.hint !== undefined ? ` (${e.hint})` : '';
    return `agentic-principles: the ${event} hook stopped: ${message}${hint}`.replace(/\s+/g, ' ').trim();
  },
} as const;

export function describeChange(change: 'semantic' | 'editorial' | 'firming', fields: string[], reason?: string): string {
  if (change === 'editorial') return reason ?? `wording only: ${fields.join(', ')}`;
  if (change === 'firming') return `firmer version approved: ${fields.join(', ')}`;
  return `meaning changed: ${fields.join(', ')}`;
}

export function renderProblems(groups: ProblemGroup[]): string {
  if (groups.length === 0) return 'No recorded problems.';
  return groups
    .map((g) => {
      const count = `${g.open.length} open ${g.open.length === 1 ? 'problem' : 'problems'}`;
      const earlier = g.earlier > 0 ? ` (${g.earlier} earlier)` : '';
      const lines = [`${g.id} — ${count}${earlier}`, quoted(flat(g.statement), '  ')];
      for (const e of g.open) lines.push(`  ${e.case}  ${truncate(flat(e.situation), 60)} → ${truncate(flat(e.decision), 60)}`);
      return lines.join('\n');
    })
    .join('\n\n');
}

export function renderLegend(): string {
  const section = (title: string, table: Record<string, string>): string =>
    [`${title}`, ...Object.entries(table).map(([k, v]) => `  ${k.padEnd(14)} ${v}`)].join('\n');
  return [
    'How to read a principle card',
    '',
    '  The quoted sentence is the principle itself, in the exact words you approved.',
    '  "Why" is the belief behind it; it guides new situations the wording never anticipated.',
    '',
    section('Maturity — how settled it is', GLOSS.maturity),
    '',
    section('Strength — how firmly it applies', GLOSS.strength),
    '',
    section('Scope — where it applies', GLOSS.scope),
    '',
    section('Kind', GLOSS.kind),
    '',
    'Resolver — how a meta-principle decides a conflict: ask, strength, maturity, recency, scope_order or specificity',
    '',
    section('Status', GLOSS.status),
    '',
    section('Relations between principles', GLOSS.relation),
    '',
    'Markers you will see in replies',
    ...([
      [MARKERS.citation('P-…'), 'a principle was applied (tested or stable)'],
      ['Applying P-…:', 'a workshop principle was applied; tell me if it was wrong'],
      [MARKERS.principleCheck, "I'm asking you to approve, adjust, or reject a principle"],
      ['Recorded P-…:', 'a principle you approved was saved'],
      ['Conflict:', 'two principles disagree and nothing recorded decides'],
      ['Resolved:', 'a recorded relation or meta-principle decided a conflict'],
      [MARKERS.checkpoint, 'what I logged this turn, for you to confirm'],
    ] as const).map(([m, d]) => `  ${m.padEnd(22)} ${d}`),
  ].join('\n');
}

export const GUIDE_LINES = [
  'How this works',
  '',
  '  As you work, I watch for two things: you correcting me, or telling me what you prefer.',
  '  When I notice one, I ask you a "principle check". It is a short card with the belief I think you hold, and some choices.',
  '  Nothing is saved unless you pick it.',
  '  Later, when I use a saved principle, I name it in my reply, like [P-…].',
  '  At a "checkpoint" I list the principles I used and ask whether I used them well.',
  '  A new principle starts as "workshop": I use it, and you check every use.',
  '  Each use you confirm builds trust. It becomes "tested", then "stable".',
  '  A stable principle is used without asking each time. You can still change or retire it.',
  '',
  'Setup asks a few questions about how much to ask and when. Each one starts with what it controls.',
] as const;

export function renderGuide(): string {
  return GUIDE_LINES.flatMap((l) => {
    const lead = l.slice(0, l.length - l.trimStart().length);
    return l === '' ? [''] : wrap(l, WIDTH - lead.length, '').map((x) => `${lead}${x}`);
  }).join('\n');
}

export interface SettingOption {
  label: string;
  value: string;
  description: string;
}

export interface SettingQuestion {
  question: string;
  header: string;
  explain: string;
  options: SettingOption[];
}

export const SETTING_QUESTIONS: Record<string, SettingQuestion> = {
  'ask.policy': {
    question: 'When I notice a correction or a preference, when should I ask you about it?',
    header: 'When to ask',
    explain:
      'When you correct me or tell me what you prefer, I can ask about turning it into a principle. Asking right away interrupts your work more, but you answer while it is fresh.',
    options: [
      { label: 'Right away', value: 'immediate', description: 'I stop and ask as soon as I notice.' },
      { label: "Only if I'm stuck", value: 'reversibility', description: "I ask right away only when I can't go on without your answer. Otherwise I keep working and ask later." },
      { label: 'At the end', value: 'batch', description: 'I keep working and ask my questions together when I am done.' },
    ],
  },
  'checkpoint.review': {
    question: 'Which of my uses of your principles should I ask you to check?',
    header: 'Checkpoints',
    explain:
      'At a checkpoint I list the principles I used and ask whether I used them right. Your answers are how a principle earns trust. Checking fewer uses is quieter. Checking every use gives you the most control.',
    options: [
      { label: 'New and tested ones', value: 'by_maturity', description: 'I ask about workshop and tested principles. Stable ones are logged without asking.' },
      { label: 'Every use', value: 'all', description: 'I ask about every use, even of stable principles.' },
      { label: 'All at once, next session', value: 'session_end', description: 'I don\'t ask during the session. When it ends, I keep the uses, and you review them together at the start of your next session.' },
    ],
  },
  'checkpoint.unreviewed_at_session_end': {
    question: 'If a session ends before you review my uses, what should happen to them?',
    header: 'Unreviewed',
    explain: 'Sometimes you close a session before answering a checkpoint. This decides what happens to those uses. Only confirmed uses count toward trust.',
    options: [
      { label: 'Keep for next time', value: 'hold', description: 'I hold them and ask again in a later session.' },
      { label: 'Count them as right', value: 'commit', description: 'I count them as confirmed without asking. A wrong use can then earn trust unnoticed.' },
      { label: 'Throw them away', value: 'discard', description: 'I forget them. They do not count toward trust.' },
    ],
  },
  'maturity.promotion': {
    question: 'When a principle has earned trust, should I move it up on my own?',
    header: 'Promotion',
    explain:
      'A principle moves from workshop to tested to stable after enough uses you confirmed. A higher level means I check it with you less. I can wait for your yes, or move it up myself.',
    options: [
      { label: 'Ask me first', value: 'propose', description: 'I tell you at a checkpoint when a principle is ready, and you decide.' },
      { label: 'Do it automatically', value: 'auto', description: 'It moves up when you save a checkpoint that reaches the bar.' },
    ],
  },
  'ask.headless': {
    question: 'When no one is there to answer, what should I do?',
    header: 'Unattended',
    explain: "Sometimes I run with nobody watching, such as a background job. I can't ask a question then. This decides what I do instead. It does not affect normal chats.",
    options: [
      { label: 'Stop and show the question', value: 'halt', description: 'I stop at the decision and put the question in my reply, so you can answer later.' },
      { label: 'Guess and flag it', value: 'assume_and_flag', description: 'I go on with my best guess and mark it as an assumption for you to check.' },
      { label: 'Only use what is saved', value: 'apply_only', description: 'I use principles you already approved and raise no new questions.' },
    ],
  },
  'maturity.thresholds.tested.confirmed_uses': {
    question: 'How many confirmed uses should a new principle need to become tested?',
    header: 'To tested',
    explain: 'A new principle starts in workshop. Each use you confirm at a checkpoint counts. Fewer uses means trust arrives sooner, on less proof.',
    options: [
      { label: '2 uses', value: '2', description: 'Trusted sooner, on less proof.' },
      { label: '3 uses', value: '3', description: 'A middle path.' },
      { label: '5 uses', value: '5', description: 'Trusted later, on more proof.' },
    ],
  },
  'review.problem_threshold': {
    question: 'How many recorded problems with a principle before I suggest looking at them together?',
    header: 'Problems',
    explain:
      'When a use of a principle is marked wrong and you choose to keep the example for later, I save it. When a principle has this many examples at its current wording, I suggest looking at them together. A lower number means I raise it sooner.',
    options: [
      { label: '2 examples', value: '2', description: 'Raised sooner, on less evidence.' },
      { label: '3 examples', value: '3', description: 'A middle path.' },
      { label: '5 examples', value: '5', description: 'Raised later, on more evidence.' },
    ],
  },
  'maturity.thresholds.stable.confirmed_uses': {
    question: 'How many confirmed uses should a tested principle need to become stable?',
    header: 'To stable',
    explain: 'Stable principles are used without checking each time, so this is the bar for trusting one fully.',
    options: [
      { label: '5 uses', value: '5', description: 'Fully trusted sooner, on less proof.' },
      { label: '10 uses', value: '10', description: 'A middle path.' },
      { label: '20 uses', value: '20', description: 'Fully trusted later, on more proof.' },
    ],
  },
  'maturity.thresholds.stable.sessions': {
    question: 'How many separate sessions should those uses be spread over?',
    header: 'Sessions',
    explain: 'Uses spread over several sessions show a principle holds up in different work, not just one afternoon.',
    options: [
      { label: '2 sessions', value: '2', description: 'Less spread needed.' },
      { label: '3 sessions', value: '3', description: 'A middle path.' },
      { label: '5 sessions', value: '5', description: 'More spread needed.' },
    ],
  },
  'strength.firming': {
    question: 'Once a principle is trusted, should I offer to make its wording firmer?',
    header: 'Firmer words',
    explain:
      'New principles are worded softly, such as "prefer" instead of "always", even if you spoke strongly. Once trusted, I can offer a firmer version. You approve or decline it.',
    options: [
      { label: 'When it is stable', value: 'at_stable', description: 'I offer a firmer version once the principle is stable.' },
      { label: 'When it is tested', value: 'at_tested', description: 'I offer a firmer version sooner, once it is tested.' },
      { label: 'Never', value: 'never_offer', description: 'I keep the wording as it is.' },
    ],
  },
  'inject.prompt_min_score': {
    question: 'How readily should I bring up your principles?',
    header: 'Relevance',
    explain:
      'Each time you send a message, I look for saved principles that relate to it. This sets how closely one must match before I bring it up. You cannot judge this before you have seen it work, so it is fine to keep it and change it later.',
    options: [
      { label: 'Only when clearly related', value: '3.5', description: 'I bring up fewer principles, only close matches (match score 3.5).' },
      { label: 'When fairly related', value: '2.5', description: 'A middle path (match score 2.5).' },
      { label: 'When loosely related', value: '2.0', description: 'I bring up more principles, even loose matches (match score 2.0).' },
    ],
  },
};

export function settingQuestions(current: Record<string, string | number>): Record<string, SettingQuestion> {
  const out: Record<string, SettingQuestion> = {};
  for (const [key, q] of Object.entries(SETTING_QUESTIONS)) {
    const now = current[key];
    const isNow = (o: SettingOption): boolean => now !== undefined && (o.value === String(now) || Number(o.value) === now);
    const matched = q.options.some(isNow);
    out[key] = {
      ...q,
      explain: matched || now === undefined ? q.explain : `${q.explain} It is currently set to ${now}.`,
      options: q.options.map((o) => (isNow(o) ? { ...o, description: `Current value. ${o.description}` } : o)),
    };
  }
  return out;
}

export const CHECKPOINT_OPTIONS = ['Looks right — save', "Something's wrong", 'Review later'] as const;

export interface CheckpointView {
  entries: Array<{ id: string; maturity: string; statement: string; where?: string; request?: string; automated?: boolean; passage?: string; effect?: string; rationale?: string }>;
  sinceLastReview: boolean;
  autoLogged: number;
  promotions: Array<{ id: string; confirmed: number; to: string; requiresSave: boolean }>;
  firmingOffers: string[];
  heldFromEarlierSessions: number;
}

const CONTEXT_LABEL_WIDTH = 14;

function contextField(label: string, value: string | undefined, quote: boolean): string {
  const head = `    ${`${label}:`.padEnd(CONTEXT_LABEL_WIDTH)} `;
  const text = value === undefined || flat(value) === '' ? '(not recorded)' : quote ? `"${flat(value)}"` : flat(value);
  return head + wrap(text, WIDTH - head.length, ' '.repeat(head.length)).join('\n');
}

export function renderCheckpoint(v: CheckpointView & { checkpointId: string }): string {
  const lines: string[] = [];
  if (v.entries.length > 0) {
    lines.push(`${MARKERS.checkpoint} — ${v.sinceLastReview ? 'since your last review' : 'this turn'}`);
    for (const e of v.entries) {
      lines.push(`  Applied  ${flat(e.id)}  (${flat(e.maturity)})`);
      lines.push(quoted(e.statement, '    '));
      lines.push(contextField('Your message', e.request, true));
      if (e.automated === true) lines.push(contextField('This turn', CHECKPOINT_MESSAGES.automatedTurn, false));
      lines.push(contextField('I wrote', e.passage, true));
      lines.push(contextField('What changed', e.passage === undefined ? undefined : (e.effect ?? CHECKPOINT_MESSAGES.noEffectStated), false));
      if (e.rationale !== undefined && flat(e.rationale) !== '') lines.push(contextField('Reason', e.rationale, false));
      if (e.where !== undefined && flat(e.where) !== '') lines.push(`    ${wrap(`where: ${e.where}`, WIDTH - 10, ' '.repeat(10)).join('\n')}`);
    }
  } else if (v.promotions.length > 0) lines.push(`${MARKERS.checkpoint} — promotions ready`);
  else lines.push(`${MARKERS.checkpoint} — nothing to review`);
  if (v.autoLogged > 0) lines.push(`  Auto-logged: ${v.autoLogged} uses of stable principles`);
  for (const p of v.promotions) lines.push(`  Ready to promote: ${p.id} — ${p.confirmed} confirmed uses → ${p.to}${p.requiresSave ? ', if you save this checkpoint' : ''}`);
  for (const id of v.firmingOffers) lines.push(`  Firmer version available: ${id} — offer firmer wording when it becomes stable`);
  if (v.heldFromEarlierSessions > 0) lines.push(`  ${v.heldFromEarlierSessions} of these ${v.heldFromEarlierSessions === 1 ? 'is' : 'are'} held from earlier sessions`);
  lines.push(CHECKPOINT_MESSAGES.idLine(v.checkpointId));
  return lines.join('\n');
}

export const CHECKPOINT_MESSAGES = {
  saved: (confirmed: number, promoted: Array<{ id: string; to: string }>) =>
    `Checkpoint saved: ${confirmed} uses confirmed${promoted.map((p) => `; promoted ${p.id} to ${p.to}`).join('')}`,
  correctedWasReset: (id: string) => `Noted: ${id} was wrong here; it is back to workshop`,
  corrected: (id: string) => `Noted: ${id} was wrong here`,
  deferred: 'Kept for later review',
  correctionSummary: (note: string | undefined) => `correction: ${note !== undefined && note !== '' ? note : 'user said this use was wrong'}`,
  promotionSummary: (from: string, to: string, uses: number, sessions: number) => `${from} → ${to} (${uses} confirmed uses, ${sessions} sessions)`,
  askWhatWasWrong: (id: string, version: number) =>
    `Ask the user whether the wording of ${id} needs a change. Offer three choices: change the wording now (run: principles principle revise ${id} --expected-version ${version}); keep this example for later (draft it with principles case draft, outcome corrected, as the checkpoint skill describes); or leave the wording as it is.`,
  showAgain: (tag: string) =>
    `Run principles checkpoint show --session ${tag} again before saving the rest: the corrected use is no longer pending, so the checkpoint id has changed`,
  pending: (held: number, drafts: number) => `Pending: ${held} held checkpoint entries; ${drafts} open drafts`,
  idLine: (id: string) => `Checkpoint ${id}`,
  noEffectStated: '(none stated: this may be a name-drop)',
  automatedTurn: 'started by an automated report, not by you',
  ambiguous: (id: string, keys: string[]) => `${id} is in this checkpoint more than once; name the entry by its key: ${keys.join(', ')}`,
  ambiguousHint: 'Use the key of one entry from data.entries, written as session:principle, for example S-XXXXXXX:P-XXXXXXX',
  unknownEntry: (raw: string) => `${raw} is not in this checkpoint`,
  notAKey: (raw: string) => `${raw} is not a principle id or an entry key`,
  notAKeyHint: 'Use a principle id, or a key from data.entries written as session:principle',
  exceptNotInCheckpoint: (raw: string) => `--except names principles that are not in this checkpoint: ${raw}`,
  exceptNotInCheckpointHint: 'Use only principle ids or entry keys listed in data.entries of principles checkpoint show',
} as const;

export const CHECKPOINT_NEXT = {
  show: (tag: string, id: string): string[] => [
    'Paste data.text to the user, then ask with the options in data.options',
    `On "Looks right — save" run: principles checkpoint commit --session ${tag} --checkpoint ${id} --approved`,
  ],
  nothing: ['Nothing to review; do not mention the checkpoint'],
} as const;

export const CUE_PHRASES = [
  'no,', 'no.', 'instead', "don't", 'do not', 'always', 'never', 'i prefer', "i'd rather", 'why did you', 'stop ', 'please don\'t', "that's wrong",
] as const;

export const cueText = (tag: string): string =>
  `Possible correction or preference: consider a principle check (run principles gate --trigger correction|preference --session ${tag}).`;

export const requirementCue = (tag: string): string =>
  `Possible requirement for this project: if it is specific to this project or feature, say so, offer to add it to the plan or spec (ask first), and ask once why they want it. Run: principles gate --trigger preference --kind-guess requirement --session ${tag}.`;

export const STDIN_EXAMPLES = {
  principle: [
    'stdin must be YAML, for example:',
    'statement: "Prefer …"',
    'rationale: "Because …"',
    'applies_when:',
    '  summary: "…"',
    '  tags: [tag-one]',
    'quotes:',
    '  - text: "<the user\'s words>"',
  ].join('\n'),
  term: ['stdin must be YAML, for example:', 'term: "…"', 'definition: "…"', 'includes: […]', 'excludes: […]'].join('\n'),
  relation: ['stdin must be YAML, for example:', 'type: precedes', 'from: P-…', 'to: P-…', 'rationale: "…"'].join('\n'),
  case: ['stdin must be YAML, for example:', 'situation: "…"', 'principles: []', 'decision: "…"', 'outcome: rejected'].join('\n'),
} as const;

export function renderTermIndexLine(t: YamlMap): string {
  return flat(`${str(t.id)} ${str(t.term)} — ${str(t.definition)}`);
}

export const CONFLICT_REASONS = {
  no_rule: 'no recorded relation or meta-principle decides this',
  edge_conflict: 'recorded relations point both ways',
  asked_by: (metaId: string) => `meta-principle ${metaId} asks you to decide`,
  meta_disagreement: 'meta-principles disagree',
  tension: 'you decide these case by case (tension); earlier cases are listed',
  stale_rule: (rule: string, endpoint: { id: string; reason: string }) => `${MESSAGES.staleEndpoint(rule, endpoint)}; ask whether it still applies`,
} as const;

export const CONFLICT_NEXT = (a: string, b: string): string[] => [
  `Ask the user with these options: ${a} this time; ${a} generally (record a relation); ${b} this time; ${b} generally; only under a condition; revise one of them`,
  'Record the outcome with: principles case draft, and principles relation draft if they chose "generally"',
];

export const GATE_NEXT = {
  routeRequirement: [
    'Tell the user this looks like a requirement for this project, not a principle',
    'Offer to add it to the active plan or spec, and write it only if they agree (P-B)',
    'Then ask once why they want it; if the answer is a general belief, run principles gate again with --trigger preference and the same --session',
  ],
  compare: (cite: string, target: string, version: number): string[] => [
    `Compare the user's words with ${cite}.`,
    'If they agree, cite it as shown and record nothing new.',
    `If they differ, this is a revision: use the Skill tool to run principles:new with principles principle revise ${target} --expected-version ${version}.`,
  ],
  draft: (session: string) => `Draft it: principles principle draft --session ${session}`,
  revise: (target: string, version: number) => `Draft it: principles principle revise ${target} --expected-version ${version}`,
  present:
    'Present data.card as a Principle check with options: the hypothesis, an alternative, a narrower version, "It\'s a requirement for this project", "Just this case"',
  recommend: {
    cited_only: 'Mark an option (Recommended) only if a principle or quoted evidence supports it, and cite it (R9)',
    labeled:
      'You may mark one option (Recommended) from your own judgment, but label it "(Recommended, model default)" unless a principle or quoted evidence supports it, in which case cite that',
    free: 'You may mark one option (Recommended)',
  },
  confirm: {
    single_step: 'When the user picks a card, that approves its wording: commit it',
    two_step: 'After the user picks a card, show it once more and ask "Save this exact wording?" (Yes / Change it) before committing',
  },
  skill: 'Use the Skill tool now to run the principles:new skill, and follow its steps',
  halt: 'No one can answer you here: do not answer, decide or recommend on this question yourself. Draft the cards (next step), then make your whole reply the Principle check: the situation, each draft\'s data.card pasted verbatim in a code block, and numbered options. Stop there.',
  askAtEnd:
    'Do what the user explicitly asked for this case. Draft the cards (principles:new §2–3, including Terms for ambiguous words) but do not commit anything. End your reply with the Principle check about whether to keep this as a principle: the situation, each draft\'s data.card pasted verbatim in a code block, and numbered options.',
  applyExisting: 'Cite the principle in your reply exactly as data.matches[0].cite',
  rejected: 'The user rejected this before; do not propose it again',
} as const;

export const YAML_MESSAGES = {
  rawLineSeparator: 'raw U+2028/U+2029 is not allowed; write it as \\u2028',
} as const;

export const RECORD_MESSAGES = {
  whenShape: 'must be a mapping whose only keys are tags_any, tags_all, projects and note',
  multiline: 'must be on one line: no line breaks, carriage returns, U+2028 or U+2029',
  multilineHint: 'Write it on one line; the agent reads it as one line',
} as const;

export const STORE_MESSAGES = {
  belongsToAnother: (locator: string) => `${locator} belongs to another record`,
  belongsToAnotherHint: 'Run principles doctor --fix to put files back under their own names',
  invalidSource: (field: string, problem: string) => `SOURCE.yaml ${field} ${problem}`,
  sourceProblems: {
    schema: 'must be "principles/source@1"',
    storeId: 'must look like st_XXXXXXXX',
    formatVersion: 'must be 1',
    scopeLevel: (levels: readonly string[]) => `must be one of: ${levels.join(', ')}`,
    scopeKey: 'must be a non-empty string',
    createdAt: 'must be an RFC3339 UTC timestamp',
  },
  successorCycle: (id: string) => `${id} follows merge successors into a loop, or more than 5 hops`,
  ledgerLine: (locator: string, line: number, problem: string) => `${locator} line ${line} ${problem}`,
  ledgerProblems: {
    notJson: 'is not valid JSON',
    notObject: 'is not a JSON object',
    at: 'needs a string "at"',
    id: 'needs a string "id"',
    mv: 'needs a number "mv"',
    outcome: 'needs an outcome of confirmed, corrected or unchallenged',
  },
  ledgerNotRegular: (locator: string) => `${locator} is not a regular .jsonl file; ledger/ holds only YYYY-MM.jsonl files`,
} as const;

export const LOCK_MESSAGES = {
  targets: { store: 'the store', state: 'the session state', config: 'the settings' },
  held: (what: string, holder: { host: string; pid: number } | null): string =>
    holder === null
      ? `Another principles command is changing ${what} (holder unknown)`
      : `Another principles command is changing ${what} (pid ${holder.pid} on ${holder.host})`,
  lockedHint: (path: string) => `Try again; if no principles command is running, delete ${path}`,
  noHardLinks: (dir: string) => `${dir} does not support hard links, which the lock needs`,
  noHardLinksHint: 'Put the store on a local filesystem',
  notRegular: (path: string) => `${path} is not a regular file`,
  notRegularHint: 'Remove it; no principles command is using it',
} as const;

export const DRAFT_MESSAGES = {
  problems: {
    notObject: 'is not a JSON object',
    tokenName: 'token must equal the file name',
    tokenFormat: 'token must look like D-XXXXXXX',
    op: 'op must be one of: create, revise, retire, merge',
    kind: 'kind must be one of: principle, term, relation, case',
    entity: 'entity must be an object',
    times: 'created_at and expires_at must be strings',
    committed: 'committed must be an object with a string id',
    pending: 'pending must be an object with a string id and a string at',
    target: 'a revise, retire or merge draft needs a target_id and a base_version',
    repoints: 'a merge draft needs a repoints list of record ids',
  },
  notActive: (id: string) => `${id} is no longer active`,
  notActiveHint: 'Only active records can be changed; draft again from the current record',
  hasSuccessor: (id: string) => `${id} was merged into another principle, so it cannot take a merge`,
  hasSuccessorHint: 'Merge into the principle it points to instead',
  versionChanged: (id: string, current: number, base: number) => `${id} is at version ${current}, not ${base}`,
  versionChangedHint: (current: number) => `The record changed after this draft was built; rebuild the draft against version ${current}`,
} as const;

export const SESSION_MESSAGES = {
  unattended: 'This session is unattended, so no one can approve this',
  unattendedHint: 'Show the card or checkpoint as your reply and stop; the user can approve it in an attended session',
} as const;

export const DOCTOR_MESSAGES = {
  multilineText: (field: string) => `${field} has a line break or U+2028/U+2029; it is shown to the agent on one line`,
  symlinked: (locator: string) => `${locator} is a symbolic link; the store is read and written through it`,
  lockNotIgnored: '.gitignore does not ignore the lock files (.principles.lock*); a lock file could be committed',
  lockLeftover: (name: string) => `${name} was left by an interrupted principles command`,
  lockFixed: (name: string) => `removed ${name}`,
  lockIgnoreAdded: (pattern: string) => `added ${pattern} to .gitignore`,
} as const;
