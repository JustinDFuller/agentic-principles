import { PrinciplesError } from '../../core/errors.ts';
import { normalizeId } from '../../core/ids.ts';
import { TRIGGERS, runGate, type Trigger } from '../../core/gate.ts';
import { resolveConflict } from '../../core/resolve.ts';
import { flag, openStore, parseCmd, readStdin, requireSession, str } from '../common.ts';
import type { CommandResult } from '../envelope.ts';

function csv(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
}

export function resolveCmd(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(
    args,
    { tags: { type: 'string' }, paths: { type: 'string' }, project: { type: 'string' } },
    'resolve <A> <B> [--tags a,b] [--paths p1,p2] [--project x]',
    { min: 2, max: 2 },
  );
  const { registry } = openStore();
  const project = str(values, 'project');
  const { data, next } = resolveConflict(registry, positionals[0]!, positionals[1]!, { tags: csv(str(values, 'tags')), paths: csv(str(values, 'paths')), ...(project !== undefined ? { project } : {}) });
  return { data: { ...data }, next };
}

export function gate(args: string[]): CommandResult {
  const usage = 'gate --trigger correction|preference|fork|default_mismatch|conflict|boundary --session S-… [--blocking yes|no] [--headless] [--kind-guess principle|requirement] [--between A,B] [--tags a,b] [--paths p1,p2] [--project x]';
  const { values } = parseCmd(
    args,
    {
      trigger: { type: 'string' },
      session: { type: 'string' },
      blocking: { type: 'string' },
      headless: { type: 'boolean' },
      'kind-guess': { type: 'string' },
      between: { type: 'string' },
      tags: { type: 'string' },
      paths: { type: 'string' },
      project: { type: 'string' },
    },
    usage,
  );
  const trigger = str(values, 'trigger');
  if (trigger === undefined || !(TRIGGERS as readonly string[]).includes(trigger)) {
    throw new PrinciplesError('E_USAGE', `--trigger must be one of: ${TRIGGERS.join(', ')}`, { hint: `Usage: principles ${usage}` });
  }
  const session = requireSession(str(values, 'session'));
  const blocking = str(values, 'blocking');
  if (blocking !== undefined && blocking !== 'yes' && blocking !== 'no') throw new PrinciplesError('E_USAGE', '--blocking must be yes or no');
  const guess = str(values, 'kind-guess');
  if (guess !== undefined && guess !== 'principle' && guess !== 'requirement') throw new PrinciplesError('E_USAGE', '--kind-guess must be principle or requirement');
  let between: [string, string] | undefined;
  const rawBetween = str(values, 'between');
  if (rawBetween !== undefined) {
    const ids = csv(rawBetween).map((s) => normalizeId(s));
    if (ids.length !== 2 || ids.some((i) => i === null)) throw new PrinciplesError('E_USAGE', '--between needs exactly two ids: P-A,P-B');
    between = [ids[0]!, ids[1]!];
  }
  const project = str(values, 'project');
  const { config, registry } = openStore();
  const out = runGate(registry, config, {
    trigger: trigger as Trigger,
    session,
    text: readStdin(),
    ...(blocking !== undefined ? { blocking: blocking === 'yes' } : {}),
    headless: flag(values, 'headless'),
    ...(guess !== undefined ? { kindGuess: guess } : {}),
    ...(between !== undefined ? { between } : {}),
    tags: csv(str(values, 'tags')),
    paths: csv(str(values, 'paths')),
    ...(project !== undefined ? { project } : {}),
  });
  return { data: { ...out.data }, next: out.next };
}
