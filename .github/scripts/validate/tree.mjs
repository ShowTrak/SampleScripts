// Reads the repository as a list of entries: { path, kind, size, read() }.
// `kind` is "file", "symlink" or "submodule", and read() returns the exact
// bytes. `count` is the number of files and folders, which is what GitHub
// counts when it lists the repository for a Server.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const GIT_OUTPUT_LIMIT = 256 * 1024 * 1024;

// Returns a function that runs git in the repository and returns what it
// printed, as bytes. When git fails the error carries what git said, in one
// line, and nothing is printed.
function gitIn(root) {
  return (...args) => {
    const result = spawnSync('git', ['-C', root, ...args], { maxBuffer: GIT_OUTPUT_LIMIT });
    if (result.error?.code === 'ENOENT') throw new Error('git is not installed');
    if (result.error) throw result.error;
    if (result.status !== 0) {
      const said = result.stderr.toString().trim().split('\n')[0] || `exit code ${result.status}`;
      throw new Error(`git ${args[0]} failed: ${said}`);
    }
    return result.stdout;
  };
}

// A commit, exactly as GitHub stores and serves it. git can change line
// endings when it writes files to disk, so the files on disk are not always
// what a Server downloads. These bytes are.
export function readCommit(root, revision) {
  const git = gitIn(root);
  let commit;
  try {
    commit = git('rev-parse', '--verify', `${revision}^{commit}`).toString().trim();
  } catch (error) {
    throw new Error(`cannot find the commit "${revision}" in ${root} (${error.message})`);
  }
  const entries = [];
  let count = 0;
  for (const record of git('ls-tree', '-r', '-t', '-z', '--long', commit).toString().split('\0')) {
    if (!record) continue;
    count++;
    const tab = record.indexOf('\t');
    const [mode, type, object, size] = record.slice(0, tab).split(/ +/);
    if (type === 'tree') continue;
    entries.push({
      path: record.slice(tab + 1),
      kind: type === 'commit' ? 'submodule' : mode === '120000' ? 'symlink' : 'file',
      size: type === 'blob' ? Number(size) : 0,
      read: () => git('cat-file', 'blob', object),
    });
  }
  return { entries, count, label: `commit ${commit.slice(0, 7)}` };
}

// In a git checkout, look at what git would commit: tracked files and new files
// that are not ignored. A .DS_Store that Finder dropped into a script folder is
// ignored by git, can never reach a Server, and is not worth an error.
function listFilesKnownToGit(root) {
  const git = gitIn(root);
  try {
    const top = git('rev-parse', '--show-toplevel').toString().trim();
    if (fs.realpathSync(top) !== fs.realpathSync(root)) return null;
    const listed = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').toString();
    return [...new Set(listed.split('\0').filter(Boolean))];
  } catch {
    return null; // not a git checkout, or git is not installed
  }
}

function listFilesOnDisk(root) {
  const found = [];
  const visit = (folder) => {
    for (const item of fs.readdirSync(path.join(root, folder), { withFileTypes: true })) {
      const itemPath = folder ? `${folder}/${item.name}` : item.name;
      if (itemPath === '.git') continue;
      if (item.isDirectory()) visit(itemPath);
      else found.push(itemPath);
    }
  };
  visit('');
  return found;
}

// The files on disk, for checking work that is not committed yet.
export function readDisk(root) {
  const entries = [];
  const folders = new Set();
  for (const filePath of listFilesKnownToGit(root) ?? listFilesOnDisk(root)) {
    const full = path.join(root, filePath);
    let stat;
    try {
      stat = fs.lstatSync(full);
    } catch {
      continue; // deleted on disk but not yet in git
    }
    const parts = filePath.split('/');
    for (let depth = 1; depth < parts.length; depth++) folders.add(parts.slice(0, depth).join('/'));
    entries.push({
      path: filePath,
      // git lists a submodule as one path, which is a folder on disk.
      kind: stat.isSymbolicLink() ? 'symlink' : stat.isDirectory() ? 'submodule' : 'file',
      size: stat.size,
      read: () => fs.readFileSync(full),
    });
  }
  return { entries, count: entries.length + folders.size, label: 'the files on disk' };
}
