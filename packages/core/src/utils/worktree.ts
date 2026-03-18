/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { execa } from 'execa';
import { debugLogger } from './debugLogger.js';

export async function getProjectRootForWorktree(cwd: string): Promise<string> {
  try {
    const { stdout } = await execa('git', ['rev-parse', '--git-common-dir'], {
      cwd,
    });
    const gitCommonDir = stdout.trim();
    const absoluteGitDir = path.isAbsolute(gitCommonDir)
      ? gitCommonDir
      : path.resolve(cwd, gitCommonDir);

    // The project root is the parent of the .git directory/file
    return path.dirname(absoluteGitDir);
  } catch (e: unknown) {
    debugLogger.debug(
      `Failed to get project root for worktree at ${cwd}: ${e instanceof Error ? e.message : String(e)}`,
    );
    return cwd;
  }
}

export function getWorktreePath(projectRoot: string, name: string): string {
  return path.join(projectRoot, '.gemini', 'worktrees', name);
}

export async function createWorktree(
  projectRoot: string,
  name: string,
): Promise<string> {
  const worktreePath = getWorktreePath(projectRoot, name);
  const branchName = `worktree-${name}`;

  await execa('git', ['worktree', 'add', worktreePath, '-b', branchName], {
    cwd: projectRoot,
  });

  return worktreePath;
}

export function isGeminiWorktree(
  dirPath: string,
  projectRoot: string,
): boolean {
  const worktreesBaseDir = path.join(projectRoot, '.gemini', 'worktrees');
  return dirPath.startsWith(worktreesBaseDir);
}

export async function hasWorktreeChanges(
  dirPath: string,
  baseSha?: string,
): Promise<boolean> {
  try {
    // 1. Check for uncommitted changes (index or working tree)
    const { stdout: status } = await execa('git', ['status', '--porcelain'], {
      cwd: dirPath,
    });
    if (status.trim() !== '') {
      return true;
    }

    // 2. Check if the current commit has moved from the base
    if (baseSha) {
      const { stdout: currentSha } = await execa('git', ['rev-parse', 'HEAD'], {
        cwd: dirPath,
      });
      if (currentSha.trim() !== baseSha) {
        return true;
      }
    }

    return false;
  } catch (e: unknown) {
    debugLogger.debug(
      `Failed to check worktree changes at ${dirPath}: ${e instanceof Error ? e.message : String(e)}`,
    );
    // If any git command fails, assume the worktree is dirty to be safe.
    return true;
  }
}

export async function cleanupWorktree(
  dirPath: string,
  projectRoot: string,
): Promise<void> {
  try {
    await fs.access(dirPath);
  } catch {
    return; // Worktree already gone
  }

  let branchName: string | undefined;

  try {
    // 1. Discover the branch name associated with this worktree path
    const { stdout } = await execa(
      'git',
      ['-C', dirPath, 'branch', '--show-current'],
      {
        cwd: projectRoot,
      },
    );
    branchName = stdout.trim() || undefined;

    // 2. Remove the worktree
    await execa('git', ['worktree', 'remove', dirPath, '--force'], {
      cwd: projectRoot,
    });
  } catch (e: unknown) {
    debugLogger.debug(
      `Failed to remove worktree ${dirPath}: ${e instanceof Error ? e.message : String(e)}`,
    );
  } finally {
    // 3. Delete the branch if we found it
    if (branchName) {
      try {
        await execa('git', ['branch', '-D', branchName], {
          cwd: projectRoot,
        });
      } catch (e: unknown) {
        debugLogger.debug(
          `Failed to delete branch ${branchName}: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
  }
}
