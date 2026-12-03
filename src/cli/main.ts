import { runHook } from '../adapters/claude-code/hook.ts';
import { exitCodeFor, renderEnvelope } from './envelope.ts';

if (process.argv[2] === 'hook') {
  await runHook(process.argv.slice(3));
} else {
  const { run } = await import('./dispatch.ts');
  const { env, human } = await run(process.argv.slice(2));
  process.stdout.write(renderEnvelope(env, human));
  process.exitCode = exitCodeFor(env);
}
