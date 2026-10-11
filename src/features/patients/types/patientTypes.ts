import type {
  PatientDto,
  PatientBilling,
  PatientGender,
  ContractType,
  PatientFormValues,
} from '../schemas/patientSchemas';

export type {
  PatientDto,
  PatientBilling,
  PatientGender,
  ContractType,
  PatientFormValues,
};

/**
 * Domain Patient model
 */
export type Patient = PatientDto;

export interface PatientFilterState {
  search?: string;
  billing?: 'all' | PatientBilling;
  contractType?: 'all' | ContractType;
}

export interface PatientListResult {
  patients: Patient[];
  totalLoaded: number;
}
