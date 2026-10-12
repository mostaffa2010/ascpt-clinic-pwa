import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  fetchInsuranceCompanies,
  addInsuranceCompany,
} from '../api/insuranceCompaniesApi';

export const insuranceCompaniesQueryKeys = {
  all: ['insurance', 'companies'] as const,
};

/**
 * Hook to retrieve registered insurance companies list.
 */
export function useInsuranceCompanies() {
  return useQuery({
    queryKey: insuranceCompaniesQueryKeys.all,
    queryFn: () => fetchInsuranceCompanies(),
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * Hook to add a new insurance company.
 */
export function useAddInsuranceCompany() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ name, category }: { name: string; category?: string }) =>
      addInsuranceCompany(name, category),
    onSuccess: (updatedList) => {
      queryClient.setQueryData(insuranceCompaniesQueryKeys.all, updatedList);
    },
  });
}
