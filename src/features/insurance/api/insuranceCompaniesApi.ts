import {
  getDocument,
  createDocument,
  queryDocuments,
} from '@/shared/lib/firebase/firestoreAdapter';
import { normalizeError } from '@/shared/lib/errors';

export const COMPANIES_COLLECTION = 'insurance_companies';

const DEFAULT_INSURANCE_COMPANIES = [
  'نقابة المهندسين',
  'نقابة المحامين',
  'نقابة المعلمين',
  'مصر للتأمين',
  'جلوب ميد (GlobeMed)',
  'ميد نت (MedNet)',
  'اكسا للتأمين (AXA)',
  'الرعاية الصحية (Healthcare)',
  'نكست كير (NextCare)',
];

interface CompanyDoc {
  companies?: string[];
  items?: string[];
}

/**
 * Fetches all unique registered insurance companies and syndicates.
 */
export async function fetchInsuranceCompanies(): Promise<string[]> {
  try {
    const docs = await queryDocuments<CompanyDoc>(COMPANIES_COLLECTION);
    const set = new Set<string>();

    for (const doc of docs) {
      if (Array.isArray(doc.companies)) {
        doc.companies.forEach((c) => c && typeof c === 'string' && set.add(c.trim()));
      }
      if (Array.isArray(doc.items)) {
        doc.items.forEach((c) => c && typeof c === 'string' && set.add(c.trim()));
      }
    }

    if (set.size === 0) {
      DEFAULT_INSURANCE_COMPANIES.forEach((c) => set.add(c));
    }

    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
  } catch {
    // Non-fatal fallback
    return [...DEFAULT_INSURANCE_COMPANIES].sort((a, b) => a.localeCompare(b, 'ar'));
  }
}

/**
 * Adds a new company to the companies repository.
 */
export async function addInsuranceCompany(
  name: string,
  category: string = 'direct'
): Promise<string[]> {
  try {
    const cleanName = name.trim();
    if (!cleanName) return fetchInsuranceCompanies();

    const existing = await getDocument<CompanyDoc>(COMPANIES_COLLECTION, category);
    const currentList = Array.isArray(existing?.companies) ? existing.companies : [];

    if (!currentList.includes(cleanName)) {
      const updatedList = [...currentList, cleanName];
      await createDocument(COMPANIES_COLLECTION, { companies: updatedList, items: updatedList }, category);
    }

    return fetchInsuranceCompanies();
  } catch (error) {
    throw normalizeError(error);
  }
}
