import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

function getAllFiles(dirPath: string, arrayOfFiles: string[] = []): string[] {
  const files = fs.readdirSync(dirPath);

  files.forEach((file) => {
    const fullPath = path.join(dirPath, file);
    if (fs.statSync(fullPath).isDirectory()) {
      arrayOfFiles = getAllFiles(fullPath, arrayOfFiles);
    } else if (file.endsWith('.ts') || file.endsWith('.tsx')) {
      arrayOfFiles.push(fullPath);
    }
  });

  return arrayOfFiles;
}

const srcDir = path.resolve(__dirname, '../');
// Scan production source files (excluding tests for architectural assertion strings)
const allSrcFiles = getAllFiles(srcDir);
const prodSrcFiles = allSrcFiles.filter(
  (file) => !path.relative(srcDir, file).includes('__tests__')
);

describe('Architectural Boundary Guards', () => {
  it('strictly forbids importing firebase-admin anywhere inside src/**', () => {
    const offendingFiles: string[] = [];

    prodSrcFiles.forEach((file) => {
      const content = fs.readFileSync(file, 'utf8');
      if (content.includes("from 'firebase-admin") || content.includes('from "firebase-admin')) {
        offendingFiles.push(path.relative(srcDir, file));
      }
    });

    expect(offendingFiles).toEqual([]);
  });

  it('strictly forbids direct firebase SDK imports in UI components and feature hooks', () => {
    const uiAndHooksFiles = prodSrcFiles.filter((file) => {
      const rel = path.relative(srcDir, file).replace(/\\/g, '/');
      return (
        rel.startsWith('pages/') ||
        rel.startsWith('shared/components/') ||
        rel.includes('/components/') ||
        rel.includes('/hooks/')
      );
    });

    const offendingFiles: string[] = [];

    uiAndHooksFiles.forEach((file) => {
      const content = fs.readFileSync(file, 'utf8');
      if (
        content.includes("from 'firebase/") ||
        content.includes('from "firebase/') ||
        content.includes("from 'firebase'") ||
        content.includes('from "firebase"')
      ) {
        offendingFiles.push(path.relative(srcDir, file));
      }
    });

    expect(offendingFiles).toEqual([]);
  });

  it('strictly forbids legacy application imports escaping src/**', () => {
    const offendingFiles: string[] = [];
    const importRegex = /from\s+['"]([^'"]+)['"]/g;

    allSrcFiles.forEach((file) => {
      const content = fs.readFileSync(file, 'utf8');
      let match;
      while ((match = importRegex.exec(content)) !== null) {
        const importPath = match[1];
        if (importPath && importPath.startsWith('.')) {
          const resolved = path.resolve(path.dirname(file), importPath);
          if (!resolved.startsWith(srcDir)) {
            offendingFiles.push(`${path.relative(srcDir, file)} -> ${importPath}`);
          }
        }
      }
    });

    expect(offendingFiles).toEqual([]);
  });

  it('strictly forbids unsafe "as Permission[]" casts in production code', () => {
    const offendingFiles: string[] = [];

    prodSrcFiles.forEach((file) => {
      const content = fs.readFileSync(file, 'utf8');
      if (content.includes('as Permission[]') || content.includes('as Permission')) {
        offendingFiles.push(path.relative(srcDir, file));
      }
    });

    expect(offendingFiles).toEqual([]);
  });

  it('strictly forbids TypeScript suppressions in production code', () => {
    const offendingFiles: string[] = [];

    prodSrcFiles.forEach((file) => {
      const content = fs.readFileSync(file, 'utf8');
      if (content.includes('@ts-ignore') || content.includes('@ts-nocheck')) {
        offendingFiles.push(path.relative(srcDir, file));
      }
    });

    expect(offendingFiles).toEqual([]);
  });
});
