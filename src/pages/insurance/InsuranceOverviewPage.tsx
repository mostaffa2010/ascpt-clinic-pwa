import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Spinner } from '@/shared/components/ui/Spinner';
import { Plus, Receipt, ShieldCheck, DollarSign, FileText } from 'lucide-react';
import {
  useInsuranceClaims,
  useVoidInsuranceClaim,
} from '@/features/insurance/hooks/useInsuranceClaims';
import {
  useInsuranceSettlements,
  useVoidInsuranceSettlement,
} from '@/features/insurance/hooks/useInsuranceSettlements';
import { useInsuranceCompanies } from '@/features/insurance/hooks/useInsuranceCompanies';
import { ClaimsListTable } from '@/features/insurance/components/ClaimsListTable';
import { SettlementsListTable } from '@/features/insurance/components/SettlementsListTable';
import { CreateClaimModal } from '@/features/insurance/components/CreateClaimModal';
import { RecordSettlementModal } from '@/features/insurance/components/RecordSettlementModal';
import { VoidConfirmModal } from '@/features/insurance/components/VoidConfirmModal';
import type { InsuranceClaim, ClaimStatus } from '@/features/insurance/types/insuranceClaimTypes';
import type { InsuranceSettlement } from '@/features/insurance/types/insuranceSettlementTypes';

export function InsuranceOverviewPage() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<'claims' | 'settlements'>('claims');

  // Filters for Claims
  const [claimCompanyFilter, setClaimCompanyFilter] = useState('');
  const [claimStatusFilter, setClaimStatusFilter] = useState<ClaimStatus | 'all'>('all');
  const [claimSearch, setClaimSearch] = useState('');

  // Filters for Settlements
  const [settlementCompanyFilter, setSettlementCompanyFilter] = useState('');
  const [settlementStatusFilter, setSettlementStatusFilter] = useState<'all' | 'posted' | 'voided'>('all');

  // Queries
  const { data: claimsData, isLoading: claimsLoading, refetch: refetchClaims } = useInsuranceClaims({
    companyName: claimCompanyFilter || undefined,
    status: claimStatusFilter,
  });

  const {
    data: settlementsData,
    isLoading: settlementsLoading,
    refetch: refetchSettlements,
  } = useInsuranceSettlements({
    companyName: settlementCompanyFilter || undefined,
    status: settlementStatusFilter,
  });

  const { data: companies = [] } = useInsuranceCompanies();

  // Mutations
  const voidClaimMutation = useVoidInsuranceClaim();
  const voidSettlementMutation = useVoidInsuranceSettlement();

  // Modal States
  const [isCreateClaimOpen, setIsCreateClaimOpen] = useState(false);
  const [isRecordSettlementOpen, setIsRecordSettlementOpen] = useState(false);
  const [targetClaimForSettlement, setTargetClaimForSettlement] = useState<InsuranceClaim | null>(null);

  const [claimToVoid, setClaimToVoid] = useState<InsuranceClaim | null>(null);
  const [settlementToVoid, setSettlementToVoid] = useState<InsuranceSettlement | null>(null);

  const claims = useMemo(() => claimsData?.claims || [], [claimsData?.claims]);
  const settlements = useMemo(() => settlementsData?.settlements || [], [settlementsData?.settlements]);

  // Filtered claims with text search
  const filteredClaims = useMemo(() => {
    if (!claimSearch.trim()) return claims;
    const q = claimSearch.trim().toLowerCase();
    return claims.filter(
      (c) =>
        c.claimCode.toLowerCase().includes(q) ||
        c.companyName.toLowerCase().includes(q) ||
        (c.patientsData && c.patientsData.some((p) => p.patientName.toLowerCase().includes(q)))
    );
  }, [claims, claimSearch]);

  // Aggregate KPI Calculations
  const kpiStats = useMemo(() => {
    let totalBilled = 0;
    let totalSettled = 0;
    let totalRemaining = 0;
    let totalDeductions = 0;

    for (const c of claims) {
      if (c.status !== 'voided') {
        totalBilled += c.totalAmount || 0;
        totalSettled += c.settledAmount || 0;
        totalRemaining += c.remainingAmount || 0;
        totalDeductions += c.deductions || 0;
      }
    }

    return {
      totalBilled,
      totalSettled,
      totalRemaining,
      totalDeductions,
      activeClaimsCount: claims.filter((c) => c.status !== 'voided').length,
    };
  }, [claims]);

  const handleOpenSettlementForClaim = (claim: InsuranceClaim) => {
    setTargetClaimForSettlement(claim);
    setIsRecordSettlementOpen(true);
  };

  const handleConfirmVoidClaim = async (reason: string) => {
    if (!claimToVoid) return;
    await voidClaimMutation.mutateAsync({
      claimId: claimToVoid.id,
      reason,
    });
    setClaimToVoid(null);
    refetchClaims();
  };

  const handleConfirmVoidSettlement = async (reason: string) => {
    if (!settlementToVoid) return;
    await voidSettlementMutation.mutateAsync({
      settlementId: settlementToVoid.id,
      reason,
    });
    setSettlementToVoid(null);
    refetchSettlements();
    refetchClaims();
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-7 h-7 text-primary-600" />
            إدارة التأمين والمطالبات وسندات التحصيل
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            إصدار مطالبات الهيئات والنقابات، متابعة الاستحقاقات، وتسجيل سندات التحصيل
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setTargetClaimForSettlement(null);
              setIsRecordSettlementOpen(true);
            }}
            className="flex items-center gap-1.5 text-emerald-700 hover:bg-emerald-50 border-emerald-300"
          >
            <DollarSign className="w-4 h-4" />
            تسجيل سند تحصيل
          </Button>

          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => setIsCreateClaimOpen(true)}
            className="flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            إنشاء مطالبة تأمين جديدة
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="p-4 bg-slate-50 border-slate-200">
          <span className="text-xs font-semibold text-slate-500 block mb-1">
            إجمالي المطالبات الصادرة
          </span>
          <span className="text-xl font-bold font-mono text-slate-900">
            {kpiStats.totalBilled.toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م
          </span>
          <span className="text-xs text-slate-500 block mt-1">
            {kpiStats.activeClaimsCount} مطالبة نشطة
          </span>
        </Card>

        <Card className="p-4 bg-emerald-50/60 border-emerald-200">
          <span className="text-xs font-semibold text-emerald-800 block mb-1">
            المبالغ المحصلة فعلياً
          </span>
          <span className="text-xl font-bold font-mono text-emerald-700">
            {kpiStats.totalSettled.toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م
          </span>
          <span className="text-xs text-emerald-600 block mt-1">مقيدة بالخزينة والحسابات</span>
        </Card>

        <Card className="p-4 bg-amber-50/60 border-amber-200">
          <span className="text-xs font-semibold text-amber-800 block mb-1">المتبقي غير المحصل</span>
          <span className="text-xl font-bold font-mono text-amber-700">
            {kpiStats.totalRemaining.toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م
          </span>
          <span className="text-xs text-amber-600 block mt-1">رصيد قيد الاستحقاق</span>
        </Card>

        <Card className="p-4 bg-rose-50/60 border-rose-200">
          <span className="text-xs font-semibold text-rose-800 block mb-1">إجمالي الخصومات التأمينية</span>
          <span className="text-xl font-bold font-mono text-rose-700">
            {kpiStats.totalDeductions.toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م
          </span>
          <span className="text-xs text-rose-600 block mt-1">استقطاعات وفروقات</span>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-200 gap-4">
        <button
          type="button"
          onClick={() => setActiveTab('claims')}
          className={`pb-3 text-sm font-semibold flex items-center gap-2 border-b-2 transition-colors ${
            activeTab === 'claims'
              ? 'border-primary-600 text-primary-600'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <FileText className="w-4 h-4" />
          مطالبات التأمين ({claims.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('settlements')}
          className={`pb-3 text-sm font-semibold flex items-center gap-2 border-b-2 transition-colors ${
            activeTab === 'settlements'
              ? 'border-primary-600 text-primary-600'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Receipt className="w-4 h-4" />
          سندات التحصيل ({settlements.length})
        </button>
      </div>

      {/* Tab 1: Claims */}
      {activeTab === 'claims' && (
        <div className="space-y-4">
          {/* Filters Bar */}
          <div className="bg-white p-3 rounded-lg border border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              type="text"
              placeholder="بحث بكود المطالبة أو الشركة أو المريض..."
              value={claimSearch}
              onChange={(e) => setClaimSearch(e.target.value)}
              className="text-xs"
            />

            <select
              value={claimCompanyFilter}
              onChange={(e) => setClaimCompanyFilter(e.target.value)}
              className="text-xs rounded-md border border-slate-300 p-2 bg-white text-slate-900"
            >
              <option value="">جميع شركات التأمين</option>
              {companies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={claimStatusFilter}
              onChange={(e) => setClaimStatusFilter(e.target.value as ClaimStatus | 'all')}
              className="text-xs rounded-md border border-slate-300 p-2 bg-white text-slate-900"
            >
              <option value="all">جميع الحالات</option>
              <option value="submitted">مرفوعة للشركة</option>
              <option value="approved">معتمدة</option>
              <option value="partially_settled">محصلة جزئياً</option>
              <option value="settled">مسددة بالكامل</option>
              <option value="draft">مسودة</option>
              <option value="rejected">مرفوضة</option>
              <option value="voided">ملغاة</option>
            </select>
          </div>

          {claimsLoading ? (
            <div className="py-12 flex justify-center">
              <Spinner size="lg" />
            </div>
          ) : (
            <ClaimsListTable
              claims={filteredClaims}
              onViewDetail={(id) => navigate(`/insurance/claims/${id}`)}
              onRecordSettlement={handleOpenSettlementForClaim}
              onVoidClaim={(c) => setClaimToVoid(c)}
            />
          )}
        </div>
      )}

      {/* Tab 2: Settlements */}
      {activeTab === 'settlements' && (
        <div className="space-y-4">
          {/* Filters Bar */}
          <div className="bg-white p-3 rounded-lg border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <select
              value={settlementCompanyFilter}
              onChange={(e) => setSettlementCompanyFilter(e.target.value)}
              className="text-xs rounded-md border border-slate-300 p-2 bg-white text-slate-900"
            >
              <option value="">جميع شركات التأمين</option>
              {companies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={settlementStatusFilter}
              onChange={(e) =>
                setSettlementStatusFilter(e.target.value as 'all' | 'posted' | 'voided')
              }
              className="text-xs rounded-md border border-slate-300 p-2 bg-white text-slate-900"
            >
              <option value="all">جميع الحالات</option>
              <option value="posted">معتمد فقط</option>
              <option value="voided">ملغي فقط</option>
            </select>
          </div>

          {settlementsLoading ? (
            <div className="py-12 flex justify-center">
              <Spinner size="lg" />
            </div>
          ) : (
            <SettlementsListTable
              settlements={settlements}
              onVoidSettlement={(s) => setSettlementToVoid(s)}
            />
          )}
        </div>
      )}

      {/* Create Claim Modal */}
      <CreateClaimModal
        isOpen={isCreateClaimOpen}
        onClose={() => setIsCreateClaimOpen(false)}
        onSuccess={() => refetchClaims()}
      />

      {/* Record Settlement Modal */}
      <RecordSettlementModal
        isOpen={isRecordSettlementOpen}
        onClose={() => {
          setIsRecordSettlementOpen(false);
          setTargetClaimForSettlement(null);
        }}
        preselectedClaim={targetClaimForSettlement}
        onSuccess={() => {
          refetchSettlements();
          refetchClaims();
        }}
      />

      {/* Void Claim Confirmation Modal */}
      {claimToVoid && (
        <VoidConfirmModal
          isOpen={Boolean(claimToVoid)}
          onClose={() => setClaimToVoid(null)}
          title="إلغاء مطالبة تأمين"
          description="إلغاء المطالبة وإخراجها من الاستحقاق"
          itemName={`المطالبة رقم ${claimToVoid.claimCode}`}
          onConfirm={handleConfirmVoidClaim}
        />
      )}

      {/* Void Settlement Confirmation Modal */}
      {settlementToVoid && (
        <VoidConfirmModal
          isOpen={Boolean(settlementToVoid)}
          onClose={() => setSettlementToVoid(null)}
          title="إلغاء سند تحصيل تأمين"
          description="إلغاء السند وعكس المعاملة المالية المرتبطة به"
          itemName={`سند التحصيل بمبلغ ${settlementToVoid.netAmount} ج.م لشركة ${settlementToVoid.companyName}`}
          onConfirm={handleConfirmVoidSettlement}
        />
      )}
    </div>
  );
}
