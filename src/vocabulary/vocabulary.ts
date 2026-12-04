import type { YamlMap } from '../foundation/yaml.ts';
import { PrinciplesError } from '../foundation/errors.ts';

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

const WIDTH = 72;
const LABEL_WIDTH = 11;

export function flat(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function wrap(text: string, width: number, indent: string): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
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
  const head = `  ${`${label}:`.padEnd(LABEL_WIDTH - 1)} `;
  return head + wrap(value, WIDTH - head.length, ' '.repeat(head.length)).join('\n');
}

function oneLine(label: string, value: string): string {
  return `  ${`${label}:`.padEnd(LABEL_WIDTH - 1)} ${flat(value)}`;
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
    for (const e of list(p.examples).map(map)) {
      if (str(e.text) !== '') lines.push(oneLine('Examples', `${str(e.polarity)}: ${str(e.text)}`));
    }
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

function truncate(s: string, n: number): string {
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

export const CHECKPOINT_OPTIONS = ['Looks right — save', "Something's wrong", 'Review later'] as const;

export interface CheckpointView {
  entries: Array<{ id: string; maturity: string; statement: string; where?: string }>;
  sinceLastReview: boolean;
  autoLogged: number;
  promotions: Array<{ id: string; confirmed: number; to: string; requiresSave: boolean }>;
  firmingOffers: string[];
  heldFromEarlierSessions: number;
}

export function renderCheckpoint(v: CheckpointView & { checkpointId: string }): string {
  const lines: string[] = [];
  if (v.entries.length > 0) {
    lines.push(`${MARKERS.checkpoint} — ${v.sinceLastReview ? 'since your last review' : 'this turn'}`);
    for (const e of v.entries) {
      lines.push(`  Applied  ${flat(e.id)}  (${flat(e.maturity)})`);
      lines.push(quoted(e.statement, '    '));
      if (e.where !== undefined && flat(e.where) !== '') lines.push(`    ${wrap(`where: ${e.where}`, WIDTH - 4, ' '.repeat(10)).join('\n')}`);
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
  askWhatWasWrong: (id: string, version: number) => `Ask the user what was wrong, then run: principles principle revise ${id} --expected-version ${version}`,
  showAgain: (tag: string) =>
    `Run principles checkpoint show --session ${tag} again before saving the rest: the corrected use is no longer pending, so the checkpoint id has changed`,
  pending: (held: number, drafts: number) => `Pending: ${held} held checkpoint entries; ${drafts} open drafts`,
  idLine: (id: string) => `Checkpoint ${id}`,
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
