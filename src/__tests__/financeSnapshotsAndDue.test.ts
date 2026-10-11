import { describe, it, expect } from 'vitest';
import { calculateDoctorDue } from '@/features/finance/services/doctorDueCalculator';
import { capturePricingSnapshot } from '@/features/finance/services/pricingSnapshotService';
import type { TherapeuticProgram } from '@/features/programs/types/programTypes';

describe('Finance Snapshots & Doctor Due Invariants', () => {
  const sampleCatalog: TherapeuticProgram[] = [
    {
      id: 'regular',
      name: 'جلسة عادية',
      defaultPatientPrice: 150,
      juniorDoctorRate: 40,
      seniorDoctorRate: 55,
      isBuiltIn: true,
      isActive: true,
    },
    {
      id: 'scoliosis',
      name: 'برنامج الجنف',
      defaultPatientPrice: 300,
      juniorDoctorRate: 70,
      seniorDoctorRate: 90,
      isBuiltIn: false,
      isActive: true,
    },
  ];

  describe('Doctor Due Calculator', () => {
    it('calculates flat examination due regardless of body parts', () => {
      const due = calculateDoctorDue({
        session: {
          entryType: 'examination',
          bodyPartsCount: 3,
        },
        doctor: {
          id: 'doc-1',
          name: 'د. أحمد',
          rateConfig: {
            seniorityLevel: 'senior',
            canExamine: true,
            examinationRate: 100,
          },
        },
        catalog: sampleCatalog,
      });

      expect(due.entryType).toBe('examination');
      expect(due.calculatedDue).toBe(100);
      expect(due.bodyPartsCount).toBe(1);
      expect(due.rateSource).toBe('custom_program_rate');
      expect(due.capturedAt).toBeDefined();
    });

    it('calculates junior doctor session rate multiplied by single body part', () => {
      const due = calculateDoctorDue({
        session: {
          entryType: 'session',
          programId: 'regular',
          bodyPartsCount: 1,
        },
        doctor: {
          id: 'doc-junior',
          name: 'د. سارة',
          rateConfig: {
            seniorityLevel: 'junior',
          },
        },
        catalog: sampleCatalog,
      });

      expect(due.entryType).toBe('session');
      expect(due.seniorityLevel).toBe('junior');
      expect(due.baseRate).toBe(40);
      expect(due.bodyPartsCount).toBe(1);
      expect(due.calculatedDue).toBe(40);
    });

    it('multiplies base rate by multiple body parts correctly', () => {
      const due = calculateDoctorDue({
        session: {
          entryType: 'session',
          programId: 'scoliosis',
          bodyPartsCount: 2,
        },
        doctor: {
          id: 'doc-senior',
          name: 'د. خالد',
          rateConfig: {
            seniorityLevel: 'senior',
          },
        },
        catalog: sampleCatalog,
      });

      expect(due.seniorityLevel).toBe('senior');
      expect(due.baseRate).toBe(90);
      expect(due.bodyPartsCount).toBe(2);
      expect(due.calculatedDue).toBe(180); // 90 * 2
    });

    it('safely clamps 0 or negative body parts to 1', () => {
      const due = calculateDoctorDue({
        session: {
          entryType: 'session',
          programId: 'regular',
          bodyPartsCount: 0,
        },
        doctor: {
          id: 'doc-junior',
          name: 'د. سارة',
          rateConfig: {
            seniorityLevel: 'junior',
          },
        },
        catalog: sampleCatalog,
      });

      expect(due.bodyPartsCount).toBe(1);
      expect(due.calculatedDue).toBe(40);
    });

    it('applies custom doctor program rate override when specified', () => {
      const due = calculateDoctorDue({
        session: {
          entryType: 'session',
          programId: 'scoliosis',
          bodyPartsCount: 1,
        },
        doctor: {
          id: 'doc-custom',
          name: 'د. استشاري',
          rateConfig: {
            seniorityLevel: 'senior',
            customProgramRates: {
              scoliosis: 120, // Custom override over 90
            },
          },
        },
        catalog: sampleCatalog,
      });

      expect(due.rateSource).toBe('custom_program_rate');
      expect(due.baseRate).toBe(120);
      expect(due.calculatedDue).toBe(120);
    });
  });

  describe('Pricing Snapshot Service', () => {
    it('captures pricing snapshot matching catalog default price as program_catalog', () => {
      const snapshot = capturePricingSnapshot({
        programId: 'scoliosis',
        catalog: sampleCatalog,
        amount: 300,
        payType: 'cash',
      });

      expect(snapshot.programId).toBe('scoliosis');
      expect(snapshot.programName).toBe('برنامج الجنف');
      expect(snapshot.patientPrice).toBe(300);
      expect(snapshot.pricingSource).toBe('program_catalog');
      expect(snapshot.capturedAt).toBeDefined();
    });

    it('flags manual override when charged amount differs from catalog default', () => {
      const snapshot = capturePricingSnapshot({
        programId: 'scoliosis',
        catalog: sampleCatalog,
        amount: 250, // Discounted from 300
        payType: 'cash',
      });

      expect(snapshot.patientPrice).toBe(250);
      expect(snapshot.pricingSource).toBe('manual_override');
    });

    it('gracefully falls back to built-in regular program when program is unknown', () => {
      const snapshot = capturePricingSnapshot({
        programId: 'unknown-program',
        catalog: sampleCatalog,
        amount: 150,
      });

      expect(snapshot.programId).toBe('regular');
      expect(snapshot.programName).toBe('جلسة عادية');
      expect(snapshot.patientPrice).toBe(150);
    });
  });

  describe('Historical Immutability Verification', () => {
    it('guarantees past snapshots remain strictly immutable when doctor rates change in future', () => {
      // 1. Transaction captured today with doctor rate = 55
      const doctorProfileDay1 = {
        id: 'doc-1',
        name: 'د. حسام',
        rateConfig: {
          seniorityLevel: 'senior' as const,
          customProgramRates: { regular: 55 },
        },
      };

      const originalSnapshot = calculateDoctorDue({
        session: { entryType: 'session', programId: 'regular', bodyPartsCount: 1 },
        doctor: doctorProfileDay1,
        catalog: sampleCatalog,
        capturedAt: '2026-05-01T10:00:00Z',
      });

      expect(originalSnapshot.baseRate).toBe(55);
      expect(originalSnapshot.calculatedDue).toBe(55);
      expect(originalSnapshot.capturedAt).toBe('2026-05-01T10:00:00Z');

      // 2. Next month: Admin raises doctor rate to 75
      const doctorProfileDay2 = {
        id: 'doc-1',
        name: 'د. حسام',
        rateConfig: {
          seniorityLevel: 'senior' as const,
          customProgramRates: { regular: 75 },
        },
      };

      // 3. New session uses the new rate
      const newSnapshot = calculateDoctorDue({
        session: { entryType: 'session', programId: 'regular', bodyPartsCount: 1 },
        doctor: doctorProfileDay2,
        catalog: sampleCatalog,
        capturedAt: '2026-06-01T10:00:00Z',
      });

      expect(newSnapshot.baseRate).toBe(75);
      expect(newSnapshot.calculatedDue).toBe(75);

      // 4. Assert that the original historical snapshot is completely unchanged
      expect(originalSnapshot.baseRate).toBe(55);
      expect(originalSnapshot.calculatedDue).toBe(55);
      expect(originalSnapshot.capturedAt).toBe('2026-05-01T10:00:00Z');
    });
  });
});
