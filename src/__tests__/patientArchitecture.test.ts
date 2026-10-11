import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('Patient Feature Architecture Boundaries', () => {
  const patientsDir = path.resolve(__dirname, '../features/patients');
  const pagesDir = path.resolve(__dirname, '../pages/patients');

  function getTsFiles(dir: string): string[] {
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

  const patientFeatureFiles = [...getTsFiles(patientsDir), ...getTsFiles(pagesDir)];

  it('ensures zero direct Firebase SDK imports from UI components and hooks', () => {
    const forbiddenImports = ['firebase/firestore', 'firebase/auth', 'firebase/app'];

    for (const filePath of patientFeatureFiles) {
      const relativePath = path.relative(process.cwd(), filePath);
      // Skip api layer which is allowed to import from shared firestoreAdapter (not directly from firebase SDK)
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

  it('ensures zero legacy imports from /js or /css in patient feature files', () => {
    const legacyPatterns = [/from ['"].*\/js\//, /from ['"].*\/css\//, /window\.app/];

    for (const filePath of patientFeatureFiles) {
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

  it('ensures zero @ts-ignore or @ts-nocheck in patient feature source code', () => {
    for (const filePath of patientFeatureFiles) {
      const relativePath = path.relative(process.cwd(), filePath);
      const content = fs.readFileSync(filePath, 'utf-8');

      expect(
        content.includes('@ts-ignore'),
        `@ts-ignore found in ${relativePath}`
      ).toBe(false);

      expect(
        content.includes('@ts-nocheck'),
        `@ts-nocheck found in ${relativePath}`
      ).toBe(false);
    }
  });

  it('Test 5: prevents Patient queries from introducing a clinicId equality filter for tenant isolation', () => {
    const apiFilePath = path.resolve(__dirname, '../features/patients/api/patientApi.ts');
    const content = fs.readFileSync(apiFilePath, 'utf-8');

    // Forbidden: where('clinicId', ...)
    const forbiddenFilterRegex = /where\(\s*['"]clinicId['"]\s*,/g;
    expect(
      forbiddenFilterRegex.test(content),
      'patientApi.ts must NOT use where("clinicId", ...) for tenant isolation. Firebase Project is the isolation boundary.'
    ).toBe(false);

    // Forbidden: default-clinic
    expect(
      content.includes('default-clinic'),
      'patientApi.ts must NOT use hardcoded default-clinic fallback'
    ).toBe(false);
  });
});
