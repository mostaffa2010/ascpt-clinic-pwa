import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('Clinical Feature Architecture Boundaries', () => {
  const clinicalDir = path.resolve(__dirname, '../features/clinical');
  const pagesDir = path.resolve(__dirname, '../pages/clinical');

  function getTsFiles(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...getTsFiles(fullPath));
      } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
        files.push(fullPath);
      }
    }
    return files;
  }

  const clinicalFiles = [...getTsFiles(clinicalDir), ...getTsFiles(pagesDir)];

  it('ensures zero direct Firebase SDK imports in clinical feature and pages', () => {
    const forbiddenImports = ['firebase/firestore', 'firebase/auth', 'firebase/app'];

    for (const filePath of clinicalFiles) {
      const relativePath = path.relative(process.cwd(), filePath);
      const content = fs.readFileSync(filePath, 'utf-8');

      for (const forbidden of forbiddenImports) {
        const regex = new RegExp(`from ['"]${forbidden}['"]`, 'g');
        expect(
          regex.test(content),
          `Direct Firebase import '${forbidden}' found in ${relativePath}. Infrastructure must be accessed via shared adapter.`
        ).toBe(false);
      }
    }
  });

  it('ensures zero legacy imports from /js or /css in clinical feature', () => {
    const legacyPatterns = [/from ['"].*\/js\//, /from ['"].*\/css\//, /window\.app/];

    for (const filePath of clinicalFiles) {
      const relativePath = path.relative(process.cwd(), filePath);
      const content = fs.readFileSync(filePath, 'utf-8');

      for (const pattern of legacyPatterns) {
        expect(
          pattern.test(content),
          `Forbidden legacy reference matching ${pattern.toString()} found in ${relativePath}`
        ).toBe(false);
      }
    }
  });

  it('ensures zero @ts-ignore or @ts-nocheck in clinical source code', () => {
    for (const filePath of clinicalFiles) {
      const relativePath = path.relative(process.cwd(), filePath);
      const content = fs.readFileSync(filePath, 'utf-8');

      expect(
        content.includes('@ts-ignore'),
        `@ts-ignore found in ${relativePath}. Code must be strictly typed.`
      ).toBe(false);

      expect(
        content.includes('@ts-nocheck'),
        `@ts-nocheck found in ${relativePath}. Code must be strictly typed.`
      ).toBe(false);
    }
  });

  it('ensures zero clinicId query filters in clinical API layer', () => {
    const apiFiles = [
      path.resolve(clinicalDir, 'api/clinicalSessionApi.ts'),
      path.resolve(clinicalDir, 'api/clinicalProfileApi.ts'),
    ];

    for (const filePath of apiFiles) {
      if (fs.existsSync(filePath)) {
        const relativePath = path.relative(process.cwd(), filePath);
        const content = fs.readFileSync(filePath, 'utf-8');

        expect(
          content.includes("'clinicId'"),
          `clinicId filter found in ${relativePath}. Firebase project is the tenant boundary.`
        ).toBe(false);

        expect(
          content.includes('"clinicId"'),
          `clinicId filter found in ${relativePath}. Firebase project is the tenant boundary.`
        ).toBe(false);
      }
    }
  });

  it('ensures zero hardcoded doctor lists in clinical feature', () => {
    const hardcodedNames = ['د. سمير صبري', 'د. محمد كمال', 'د. ياسمين', 'د. فاطمة'];

    for (const filePath of clinicalFiles) {
      const relativePath = path.relative(process.cwd(), filePath);
      // Skip test files
      if (relativePath.includes('test')) continue;

      const content = fs.readFileSync(filePath, 'utf-8');

      for (const name of hardcodedNames) {
        expect(
          content.includes(name),
          `Hardcoded doctor name '${name}' found in ${relativePath}. Doctors must be loaded dynamically.`
        ).toBe(false);
      }
    }
  });

  it('ensures bounded daily queries and cursor pagination in clinicalSessionApi', () => {
    const apiPath = path.resolve(clinicalDir, 'api/clinicalSessionApi.ts');
    const content = fs.readFileSync(apiPath, 'utf-8');

    // Bounded queries
    expect(content.includes('MAX_DAILY_CLINICAL_SESSIONS')).toBe(true);
    expect(content.includes('limit(MAX_DAILY_CLINICAL_SESSIONS)')).toBe(true);

    // Cursor pagination completeness
    expect(content.includes('fetchAllPatientTherapySessions')).toBe(true);
    expect(content.includes('queryDocumentsWithCursor')).toBe(true);

    // Single source of truth for sequence resolution
    expect(content.includes('resolvePatientSessionSequence')).toBe(true);
  });
});
