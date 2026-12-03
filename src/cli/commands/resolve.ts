import { PrinciplesError } from '../../foundation/errors.ts';
import { normalizeId } from '../../records/ids.ts';
import { TRIGGERS, runGate, type Trigger } from '../../gate/gate.ts';
import { resolveConflict } from '../../conflicts/resolve.ts';
import type { Paths } from '../../store/config.ts';
import { clearConflict, recordConflict } from '../../sessions/sessions.ts';
import { flag, openStore, parseCmd, readStdin, requireSession, sessionFlag, str, type CommandSpec } from '../common.ts';
import type { CommandResult } from '../envelope.ts';

function csv(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
}

export const resolveCmdSpec: CommandSpec = {
  usage: 'resolve <A> <B> [--tags a,b] [--paths p1,p2] [--project x] [--session S-…]',
  options: { tags: { type: 'string' }, paths: { type: 'string' }, project: { type: 'string' }, session: { type: 'string' } },
};

export function resolveCmd(args: string[]): CommandResult {
  const { values, positionals } = parseCmd(args, resolveCmdSpec, { min: 2, max: 2 });
  const session = sessionFlag(str(values, 'session'));
  const { paths, registry } = openStore();
  const project = str(values, 'project');
  const { data, next } = resolveConflict(registry, positionals[0]!, positionals[1]!, { tags: csv(str(values, 'tags')), paths: csv(str(values, 'paths')), ...(project !== undefined ? { project } : {}) });
  if (session !== undefined) trackConflict(paths, session, registry.get(positionals[0]!).entity.id as string, registry.get(positionals[1]!).entity.id as string, data.result);
  return { data: { ...data }, next };
}

function trackConflict(paths: Paths, session: string, a: string, b: string, result: string): void {
  if (result === 'resolved') clearConflict(paths, session, a, b);
  else recordConflict(paths, session, a, b);
}

export const gateSpec: CommandSpec = {
  usage: 'gate --trigger correction|preference|fork|default_mismatch|conflict|boundary --session S-… [--blocking yes|no] [--headless] [--kind-guess principle|requirement] [--between A,B] [--tags a,b] [--paths p1,p2] [--project x]',
  options: {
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
};

export function gate(args: string[]): CommandResult {
  const { values } = parseCmd(args, gateSpec);
  const trigger = str(values, 'trigger');
  if (trigger === undefined || !(TRIGGERS as readonly string[]).includes(trigger)) {
    throw new PrinciplesError('E_USAGE', `--trigger must be one of: ${TRIGGERS.join(', ')}`, { hint: `Usage: principles ${gateSpec.usage}` });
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
  const { paths, config, registry } = openStore();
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
  }, paths);
  if (between !== undefined && out.data.resolve !== undefined && out.data.action === 'resolve') {
    trackConflict(paths, session, String(registry.get(between[0]).entity.id), String(registry.get(between[1]).entity.id), out.data.resolve.result);
  }
  return { data: { ...out.data }, next: out.next };
}
