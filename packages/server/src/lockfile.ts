import fsp from 'node:fs/promises';

const contents = (file: string): Promise<Buffer | null> =>
  fsp.readFile(file).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });

/** Whether both hold the same text; two missing files do. */
export async function sameLockfile(sourcePath: string, targetPath: string): Promise<boolean> {
  const [a, b] = await Promise.all([contents(sourcePath), contents(targetPath)]);
  return a && b ? a.equals(b) : a === b;
}
