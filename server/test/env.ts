// Imported first by every test file: a throwaway data and stacks folder, and no Docker to talk to by accident.
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const root = mkdtempSync(join(tmpdir(), 'trinity-test-'));
export const stacksDir = join(root, 'stacks');
mkdirSync(stacksDir);
process.env.TRINITY_DATA_DIR = join(root, 'data');
process.env.TRINITY_STACKS_DIR = stacksDir;
process.env.DOCKER_HOST ??= 'tcp://127.0.0.1:1';
process.on('exit', () => { try { rmSync(root, { recursive: true, force: true }); } catch { /* the database is still open on Windows */ } });
