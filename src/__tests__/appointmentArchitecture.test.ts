import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('Appointment Feature Architecture Boundaries', () => {
  const appointmentsDir = path.resolve(__dirname, '../features/appointments');
  const pagesDir = path.resolve(__dirname, '../pages/appointments');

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

  const appointmentFiles = [...getTsFiles(appointmentsDir), ...getTsFiles(pagesDir)];

  it('ensures zero direct Firebase SDK imports in appointments feature', () => {
    const forbiddenImports = ['firebase/firestore', 'firebase/auth', 'firebase/app'];

    for (const filePath of appointmentFiles) {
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

  it('ensures zero legacy imports from /js or /css in appointments feature', () => {
    const legacyPatterns = [/from ['"].*\/js\//, /from ['"].*\/css\//, /window\.app/];

    for (const filePath of appointmentFiles) {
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

  it('ensures zero @ts-ignore or @ts-nocheck in appointments source code', () => {
    for (const filePath of appointmentFiles) {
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

  it('ensures zero native <input type="date"> in appointment components and pages', () => {
    for (const filePath of appointmentFiles) {
      const relativePath = path.relative(process.cwd(), filePath);
      const content = fs.readFileSync(filePath, 'utf-8');

      const nativeDatePickerRegex = /<input[^>]*type=['"]date['"]/g;
      expect(
        nativeDatePickerRegex.test(content),
        `Native <input type="date"> found in ${relativePath}. Custom DatePicker must be used to enforce Friday exclusion.`
      ).toBe(false);
    }
  });

  it('ensures appointmentApi does NOT introduce clinicId equality filter for tenant isolation', () => {
    const apiFilePath = path.resolve(__dirname, '../features/appointments/api/appointmentApi.ts');
    const content = fs.readFileSync(apiFilePath, 'utf-8');

    // Forbidden: where('clinicId', ...)
    const forbiddenFilterRegex = /where\(\s*['"]clinicId['"]\s*,/g;
    expect(
      forbiddenFilterRegex.test(content),
      'appointmentApi.ts must NOT use where("clinicId", ...) for tenant isolation. Firebase Project is the isolation boundary.'
    ).toBe(false);

    // Forbidden: default-clinic
    expect(
      content.includes('default-clinic'),
      'appointmentApi.ts must NOT use hardcoded default-clinic fallback'
    ).toBe(false);
  });

  it('ensures dynamic doctor sourcing with zero hardcoded CLINIC_DEFAULT_DOCTORS in appointments', () => {
    for (const filePath of appointmentFiles) {
      const relativePath = path.relative(process.cwd(), filePath);
      const content = fs.readFileSync(filePath, 'utf-8');

      expect(
        content.includes('CLINIC_DEFAULT_DOCTORS'),
        `Hardcoded CLINIC_DEFAULT_DOCTORS found in ${relativePath}. Doctors must be sourced dynamically from Firestore /users via useDoctors.`
      ).toBe(false);
    }
  });

  it('ensures zero arbitrary limit(100) in appointmentApi.ts daily occurrence queries', () => {
    const apiFilePath = path.resolve(__dirname, '../features/appointments/api/appointmentApi.ts');
    const content = fs.readFileSync(apiFilePath, 'utf-8');

    expect(
      content.includes('limit(100)'),
      'appointmentApi.ts must NOT use arbitrary limit(100) queries. Use bounded indexed queries (date and daysOfWeek).'
    ).toBe(false);
  });
});
