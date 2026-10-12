import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Spinner } from '@/shared/components/ui/Spinner';
import { Alert } from '@/shared/components/ui/Alert';
import {
  useInsuranceClaim,
  useVoidInsuranceClaim,
} from '@/features/insurance/hooks/useInsuranceClaims';
import { useInsuranceSettlements } from '@/features/insurance/hooks/useInsuranceSettlements';
import { ClaimDetailsCard } from '@/features/insurance/components/ClaimDetailsCard';
import { RecordSettlementModal } from '@/features/insurance/components/RecordSettlementModal';
import { VoidConfirmModal } from '@/features/insurance/components/VoidConfirmModal';

export function ClaimDetailPage() {
  const { claimId } = useParams<{ claimId: string }>();
  const navigate = useNavigate();

  const { data: claim, isLoading: isClaimLoading, error: claimError, refetch } = useInsuranceClaim(
    claimId || ''
  );

  const { data: settlementsData } = useInsuranceSettlements({
    companyName: claim?.companyName,
  });

  const voidMutation = useVoidInsuranceClaim();

  const [isRecordSettlementOpen, setIsRecordSettlementOpen] = useState(false);
  const [isVoidModalOpen, setIsVoidModalOpen] = useState(false);

  if (isClaimLoading) {
    return (
      <div className="py-20 flex justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  if (claimError || !claim) {
    return (
      <div className="space-y-4">
        <Alert variant="error">
          لم يتم العثور على مطالبة التأمين المطلوبة، أو حدث خطأ أثناء التحميل.
        </Alert>
        <button
          onClick={() => navigate('/insurance')}
          className="text-sm text-primary-600 hover:underline"
        >
          العودة لقائمة المطالبات
        </button>
      </div>
    );
  }

  // Filter settlements for this claim
  const claimSettlements = (settlementsData?.settlements || []).filter(
    (s) => s.claimId === claim.id || (claim.settlementIds && claim.settlementIds.includes(s.id))
  );

  const handleConfirmVoid = async (reason: string) => {
    await voidMutation.mutateAsync({
      claimId: claim.id,
      reason,
    });
    refetch();
  };

  return (
    <div className="space-y-6">
      <ClaimDetailsCard
        claim={claim}
        settlements={claimSettlements}
        onBack={() => navigate('/insurance')}
        onRecordSettlement={() => setIsRecordSettlementOpen(true)}
        onVoidClaim={() => setIsVoidModalOpen(true)}
      />

      <RecordSettlementModal
        isOpen={isRecordSettlementOpen}
        onClose={() => setIsRecordSettlementOpen(false)}
        preselectedClaim={claim}
        onSuccess={() => refetch()}
      />

      <VoidConfirmModal
        isOpen={isVoidModalOpen}
        onClose={() => setIsVoidModalOpen(false)}
        title="إلغاء مطالبة التأمين"
        description="إلغاء المطالبة وإخراجها من الاستحقاق"
        itemName={`المطالبة رقم ${claim.claimCode}`}
        onConfirm={handleConfirmVoid}
      />
    </div>
  );
}
