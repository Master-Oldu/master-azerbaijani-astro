import { mkdir, open, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function acquireRunLock(lockPath) {
  await mkdir(path.dirname(lockPath), { recursive: true });

  try {
    const handle = await open(lockPath, 'wx');
    await handle.writeFile(`${process.pid}\n`, 'utf8');
    await handle.close();
    return {
      path: lockPath,
      async release() {
        try {
          await unlink(lockPath);
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error;
        }
      },
    };
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
  }

  let existingPid = 0;
  try {
    existingPid = Number.parseInt((await readFile(lockPath, 'utf8')).trim(), 10);
  } catch {
    existingPid = 0;
  }

  if (isProcessAlive(existingPid)) {
    throw new Error('Another newsletter run is already in progress.');
  }

  await unlink(lockPath);
  return acquireRunLock(lockPath);
}
