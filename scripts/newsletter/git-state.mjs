import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PRODUCTION_STATE_BRANCH } from './constants.mjs';

const execFileAsync = promisify(execFile);

async function git(args, cwd) {
  await execFileAsync('git', args, { cwd });
}

export async function persistProductionState({
  stateDir,
  message,
  branch = PRODUCTION_STATE_BRANCH,
} = {}) {
  if (!stateDir) {
    throw new Error('Production state directory is missing.');
  }

  try {
    await git(['config', 'user.name'], stateDir);
  } catch {
    await git(['config', 'user.name', 'github-actions[bot]'], stateDir);
    await git(['config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com'], stateDir);
  }

  await git(['add', 'ledger.json'], stateDir);
  try {
    await git(['diff', '--cached', '--quiet'], stateDir);
    return { persisted: false };
  } catch {
    // Changes are staged and need a commit.
  }

  await git(['commit', '-m', message || 'Update newsletter production state'], stateDir);
  await git(['push', 'origin', `HEAD:${branch}`], stateDir);
  return { persisted: true };
}
