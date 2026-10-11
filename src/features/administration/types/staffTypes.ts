import type { UserRole, Permission } from '@/features/auth/types/permissions';
import type { DoctorScheduleConfig, DoctorRateConfig } from './doctorTypes';

/**
 * Canonical Staff Profile representation in ASCPT 2.0.
 * Decouples core identity and role permissions from doctor-specific configurations.
 */
export interface StaffProfile {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  clinicId?: string; // Optional metadata only (tenant isolation is per Firebase project)
  customPermissions: Permission[];
  createdAt?: unknown;
  createdBy?: string;
  createdByName?: string;
  // Doctor-specific metadata embedded on users/{uid} in legacy Firestore
  doctorSchedule?: DoctorScheduleConfig;
  doctorRateConfig?: DoctorRateConfig;
}

export interface StaffFilter {
  search?: string;
  role?: UserRole | 'all';
  activeOnly?: boolean;
}

export interface CreateStaffInput {
  name: string;
  email: string;
  password: string;
  role: 'doctor' | 'receptionist'; // Admin accounts cannot be provisioned via client UI
  // Doctor optional initial configuration
  shift?: 'sat_mon_wed' | 'sun_tue_thu' | 'all';
  seniorityLevel?: 'junior' | 'senior';
  canExamine?: boolean;
  examinationRate?: number;
  regularSessionRate?: number;
  scoliosisRate?: number;
  hemiplegiaRate?: number;
  quadriplegiaRate?: number;
}

export interface UpdateStaffStatusInput {
  targetUid: string;
  active: boolean;
}

export interface StaffPage {
  items: StaffProfile[];
  nextCursor: string | null;
  hasNextPage: boolean;
  totalFetched?: number;
}

export interface StaffPageOptions {
  pageSize?: number;
  cursor?: string | null;
  filter?: StaffFilter;
  role?: UserRole;
  activeOnly?: boolean;
}
