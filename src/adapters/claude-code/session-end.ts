import { endSession } from '../../checkpoints/checkpoint.ts';
import { isInitialized, openStoreFor, type HookCtx } from './common.ts';

export function sessionEnd({ paths, tag }: HookCtx): undefined {
  if (!isInitialized(paths)) return undefined;
  endSession(openStoreFor(paths), tag);
  return undefined;
}
