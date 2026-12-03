import type { YamlMap } from '../foundation/yaml.ts';

// Every user-facing line about principles is rendered here, so every model
// says the same thing in the same words (R12). The agent pastes these strings
// verbatim. The marker regexes below are also what the Stop hook and the eval
// graders parse, so wording and parsing can't drift apart.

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

// Ids of principles the assistant cited in a message, in first-seen order.
export function citedPrincipleIds(message: string): string[] {
  const seen: string[] = [];
  const any = /\[(P-[0-9A-HJKMNP-TV-Z]{7})\]|Applying (P-[0-9A-HJKMNP-TV-Z]{7}):/g;
  for (const m of message.matchAll(any)) {
    const id = m[1] ?? m[2]!;
    if (!seen.includes(id)) seen.push(id);
  }
  return seen;
}

// ---------------------------------------------------------------- layout

const WIDTH = 72;
const LABEL_WIDTH = 11; // "Strength:  "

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
  const head = `  ${`${label}:`.padEnd(LABEL_WIDTH)}`;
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

function gloss<T extends Record<string, string>>(table: T, key: unknown): string {
  return typeof key === 'string' && key in table ? table[key as keyof T]! : '';
}

function dateOf(ts: string): string {
  return ts.slice(0, 10);
}

// ---------------------------------------------------------------- cards

export interface CardOptions {
  // Header label when the record has no id yet, e.g. "D-8KQ2".
  draftToken?: string;
  // Term records by id, so the card can name the terms it links.
  terms?: Map<string, YamlMap>;
}

export function renderPrincipleCard(p: YamlMap, opts: CardOptions = {}): string {
  const id = str(p.id);
  const maturity = str(p.maturity) || 'workshop';
  const what = p.kind === 'meta' ? 'Meta-principle' : 'Principle';
  const title = id !== '' ? `${what} ${id}` : `New ${what.toLowerCase()}${opts.draftToken ? ` (draft ${opts.draftToken})` : ''}`;
  const lines = [`${title} — ${maturity} (${gloss(GLOSS.maturity, maturity)})`];
  if (p.status !== undefined && p.status !== 'active') {
    lines.push(field('Status', `${str(p.status)} — ${gloss(GLOSS.status, p.status)}`));
  }
  lines.push(quoted(str(p.statement)));
  lines.push(field('Why', str(p.rationale)));
  lines.push(field('Strength', `${str(p.strength)} — ${gloss(GLOSS.strength, p.strength)}`));
  const scope = map(p.scope);
  lines.push(field('Scope', `${str(scope.level)} — ${gloss(GLOSS.scope, scope.level)}`));
  lines.push(field('Kind', p.kind === 'meta' ? `meta-principle (${GLOSS.kind.meta})` : 'principle'));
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
  const exceptions = list(p.exceptions).filter((e): e is string => typeof e === 'string');
  if (exceptions.length > 0) lines.push(field('Except', exceptions.join('; ')));
  lines.push(field('Source', sourceLine(map(p.provenance), str(p.created_at))));
  return lines.join('\n');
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
  // Mined principles cite the artifact they came from; quotes are only ever
  // the user's own words, so a mined record never says "your words".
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
  const title = id !== '' ? `Term ${id}` : `New term${opts.draftToken ? ` (draft ${opts.draftToken})` : ''}`;
  const lines = [`${title} — "${str(t.term)}"`, field('Means', str(t.definition))];
  const includes = list(t.includes).filter((x): x is string => typeof x === 'string');
  const excludes = list(t.excludes).filter((x): x is string => typeof x === 'string');
  const examples = list(t.examples).filter((x): x is string => typeof x === 'string');
  if (includes.length > 0) lines.push(field('Includes', includes.join('; ')));
  if (excludes.length > 0) lines.push(field('Excludes', excludes.join('; ')));
  if (examples.length > 0) lines.push(field('Examples', examples.join('; ')));
  return lines.join('\n');
}

export function renderRelationLine(r: YamlMap): string {
  const from = str(map(r.from).id);
  const to = str(map(r.to).id);
  const type = str(r.type);
  const when = map(r.when);
  const cond = [
    ...list(when.tags_any).map((t) => `#${String(t)}`),
    ...(str(when.note) !== '' ? [str(when.note)] : []),
  ];
  const condition = cond.length > 0 ? ` when ${cond.join(', ')}` : '';
  const label = str(r.id) !== '' ? str(r.id) : 'New relation';
  return `${label}: ${from} ${type} ${to}${condition} — ${gloss(GLOSS.relation, type)}`;
}

// One line per principle for the session-start index; budgeted by the caller.
export function renderIndexLine(p: YamlMap): string {
  const tags = list(map(p.applies_when).tags).map((t) => `#${String(t)}`).join(' ');
  const kind = p.kind === 'meta' ? 'meta/' : '';
  return `${str(p.id)} ${kind}${str(p.strength)}/${str(p.maturity)}${tags !== '' ? ` ${tags}` : ''} ${str(p.statement)}`;
}

export function renderCaseSummary(c: YamlMap, opts: { draftToken?: string } = {}): string {
  const id = str(c.id);
  const title = id !== '' ? `Case ${id}` : `New case${opts.draftToken ? ` (draft ${opts.draftToken})` : ''}`;
  const lines = [`${title} — ${str(c.outcome)}`, field('Situation', str(c.situation)), field('Decision', str(c.decision))];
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
  const tags = list(map(c.context).tags).map((t) => `#${String(t)}`);
  if (tags.length > 0) lines.push(field('Tags', tags.join(' ')));
  return lines.join('\n');
}

// ---------------------------------------------------------------- messages

export const MESSAGES = {
  notSetUp: "agentic-principles isn't set up — run /principles:onboard",
  retired: (id: string, reason: string) => `Retired ${id}: ${reason}`,
  merged: (id: string, into: string) => `Merged ${id} into ${into}`,
  indexHeader: (count: number) => `Principles index (${count}):`,
  indexMore: (n: number) => `… ${n} more; run: principles search "<words>"`,
} as const;

// One sentence describing what a revision changed; used in the history entry
// and in the "Updated …" message.
export function describeChange(change: 'semantic' | 'editorial' | 'firming', fields: string[], reason?: string): string {
  if (change === 'editorial') return reason ?? `wording only: ${fields.join(', ')}`;
  if (change === 'firming') return `firmer version approved: ${fields.join(', ')}`;
  return `meaning changed: ${fields.join(', ')}`;
}

// ---------------------------------------------------------------- legend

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

// ---------------------------------------------------------------- checkpoint

export const CHECKPOINT_OPTIONS = ['Looks right — save', "Something's wrong", 'Review later'] as const;

export interface CheckpointView {
  entries: Array<{ id: string; maturity: string; statement: string; where?: string }>;
  // True when any entry is from an earlier turn or session.
  sinceLastReview: boolean;
  autoLogged: number;
  promotions: Array<{ id: string; confirmed: number; to: string }>;
  firmingOffers: string[];
  heldFromEarlierSessions: number;
}

export function renderCheckpoint(v: CheckpointView): string {
  if (v.entries.length === 0 && v.autoLogged === 0 && v.promotions.length === 0 && v.heldFromEarlierSessions === 0) {
    return `${MARKERS.checkpoint} — nothing to review`;
  }
  const lines: string[] = [];
  if (v.entries.length === 0) lines.push(`${MARKERS.checkpoint} — nothing to review`);
  else {
    lines.push(`${MARKERS.checkpoint} — ${v.sinceLastReview ? 'since your last review' : 'this turn'}`);
    for (const e of v.entries) {
      lines.push(`  Applied  ${e.id}  (${e.maturity})`);
      lines.push(quoted(e.statement, '    '));
      if (e.where !== undefined && e.where !== '') lines.push(`    ${wrap(`where: ${e.where}`, WIDTH - 4, ' '.repeat(10)).join('\n')}`);
    }
  }
  if (v.autoLogged > 0) lines.push(`  Auto-logged: ${v.autoLogged} uses of stable principles`);
  for (const p of v.promotions) lines.push(`  Ready to promote: ${p.id} — ${p.confirmed} confirmed uses → ${p.to}`);
  for (const id of v.firmingOffers) lines.push(`  Firmer version available: ${id} — offer firmer wording when it becomes stable`);
  if (v.heldFromEarlierSessions > 0) lines.push(`  Held from earlier sessions: ${v.heldFromEarlierSessions} entries`);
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
  pending: (held: number, drafts: number) => `Pending: ${held} held checkpoint entries; ${drafts} open drafts`,
} as const;

// ---------------------------------------------------------------- retrieval cue

// A prompt matching one of these (case-insensitive, at a word boundary) may be
// a correction or a stated preference.
export const CUE_PHRASES = [
  'no,', 'no.', 'instead', "don't", 'do not', 'always', 'never', 'i prefer', "i'd rather", 'why did you', 'stop ', 'please don\'t', "that's wrong",
] as const;

export const CUE_TEXT = 'Possible correction or preference: consider a principle check (run principles gate).';

export const REQUIREMENT_CUE =
  'Possible requirement for this project: if it is specific to this project or feature, say so, offer to add it to the plan or spec (ask first), and ask once why they want it. Run: principles gate --trigger preference --kind-guess requirement.';

// What a draft command shows when its stdin does not parse as YAML.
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
  return `${str(t.id)} ${str(t.term)} — ${str(t.definition)}`;
}

// ---------------------------------------------------------------- conflicts

export const CONFLICT_REASONS = {
  no_rule: 'no recorded relation or meta-principle decides this',
  edge_conflict: 'recorded relations point both ways',
  asked_by: (metaId: string) => `meta-principle ${metaId} asks you to decide`,
  meta_disagreement: 'meta-principles disagree',
  tension: 'you decide these case by case (tension); earlier cases are listed',
} as const;

export const CONFLICT_NEXT = (a: string, b: string): string[] => [
  `Ask the user with these options: ${a} this time; ${a} generally (record a relation); ${b} this time; ${b} generally; only under a condition; revise one of them`,
  'Record the outcome with: principles case draft, and principles relation draft if they chose "generally"',
];

// ---------------------------------------------------------------- gate

export const GATE_NEXT = {
  routeRequirement: [
    'Tell the user this looks like a requirement for this project, not a principle',
    'Offer to add it to the active plan or spec, and write it only if they agree (P-B)',
    'Then ask once why they want it; if the answer is a general belief, run principles gate again with --trigger preference',
  ],
  draft: (session: string) => `Draft it: principles principle draft --session ${session}`,
  revise: (target: string, version: number) => `Draft it: principles principle revise ${target} --expected-version ${version}`,
  present:
    'Present data.card as a Principle check with options: the hypothesis, an alternative, a narrower version, "It\'s a requirement for this project", "Just this case"',
  recommend: 'Mark an option (Recommended) only if a principle or quoted evidence supports it, and cite it (R9)',
  skill: 'Use the Skill tool now to run the principles:new skill, and follow its steps',
  halt: 'No one can answer you here: do not answer, decide or recommend on this question yourself. Draft the cards (next step), then make your whole reply the Principle check: the situation, each draft\'s data.card pasted verbatim in a code block, and numbered options. Stop there.',
  askAtEnd:
    'Do what the user explicitly asked for this case. Draft the cards (principles:new §2–3, including Terms for ambiguous words) but do not commit anything. End your reply with the Principle check about whether to keep this as a principle: the situation, each draft\'s data.card pasted verbatim in a code block, and numbered options.',
  applyExisting: 'Cite the principle in your reply exactly as data.matches[0].cite',
  rejected: 'The user rejected this before; do not propose it again',
} as const;
