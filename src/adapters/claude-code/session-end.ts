import { openStore } from '../../cli/common.ts';
import { endSession } from '../../checkpoints/checkpoint.ts';
import { isInitialized, type HookCtx } from './common.ts';

export function sessionEnd({ paths, tag }: HookCtx): undefined {
  if (!isInitialized(paths)) return undefined;
  endSession(openStore(paths), tag);
  return undefined;
}
