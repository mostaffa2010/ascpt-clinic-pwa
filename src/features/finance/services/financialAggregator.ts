import type {
  FinancialTransaction,
  ClinicExpense,
  DoctorDueSummaryItem,
  DoctorDuesReport,
  MonthlyFinancialReport,
} from '../types/financeTypes';

/**
 * Aggregates Doctor Dues Report based strictly on immutable DoctorDueSnapshots.
 * Historical reporting remains 100% stable regardless of future doctor rate changes.
 */
export function aggregateDoctorDuesReport(
  transactions: FinancialTransaction[],
  options: {
    doctorId?: string;
    startDate: string;
    endDate: string;
  }
): DoctorDuesReport {
  const { doctorId, startDate, endDate } = options;

  const relevantTx = transactions.filter((t) => {
    if (t.status !== 'posted') return false;
    if (!t.doctorDueSnapshot) return false;
    if (t.date < startDate || t.date > endDate) return false;
    if (doctorId && t.doctorDueSnapshot.doctorId !== doctorId) return false;
    return true;
  });

  const doctorsMap: Record<string, DoctorDueSummaryItem> = {};
  let totalSessions = 0;
  let totalExaminations = 0;
  let totalDues = 0;

  for (const tx of relevantTx) {
    const snap = tx.doctorDueSnapshot!;
    if (!doctorsMap[snap.doctorId]) {
      doctorsMap[snap.doctorId] = {
        doctorId: snap.doctorId,
        doctorName: snap.doctorName,
        seniorityLevel: snap.seniorityLevel,
        sessionCount: 0,
        examinationCount: 0,
        totalDues: 0,
        programBreakdown: {},
      };
    }

    const docEntry = doctorsMap[snap.doctorId];
    if (!docEntry) continue;

    if (snap.entryType === 'examination') {
      docEntry.examinationCount += 1;
      totalExaminations += 1;
    } else {
      docEntry.sessionCount += 1;
      totalSessions += 1;
    }

    docEntry.totalDues += snap.calculatedDue;
    totalDues += snap.calculatedDue;

    const progKey = snap.programName || snap.programId;
    if (!docEntry.programBreakdown[progKey]) {
      docEntry.programBreakdown[progKey] = {
        count: 0,
        totalDues: 0,
      };
    }
    const progEntry = docEntry.programBreakdown[progKey];
    if (progEntry) {
      progEntry.count += 1;
      progEntry.totalDues += snap.calculatedDue;
    }
  }

  const doctorsList = Object.values(doctorsMap).sort((a, b) => b.totalDues - a.totalDues);

  return {
    doctorId,
    doctorName: doctorId && doctorsList[0] ? doctorsList[0].doctorName : undefined,
    startDate,
    endDate,
    totalSessions,
    totalExaminations,
    totalDues,
    doctors: doctorsList,
  };
}

/**
 * Aggregates Monthly Operational Financial Picture.
 * Computes income, expenses, doctor compensation, and net result.
 */
export function aggregateMonthlyFinancialReport(
  year: number,
  month: number,
  transactions: FinancialTransaction[],
  expenses: ClinicExpense[]
): MonthlyFinancialReport {
  const monthString = `${year}-${String(month).padStart(2, '0')}`;

  const monthTx = transactions.filter(
    (t) => t.date.startsWith(monthString) && t.status === 'posted'
  );

  let grossIncome = 0;
  let cashIncome = 0;
  let contractIncome = 0;
  let insuranceIncome = 0;
  let totalPaidSessions = 0;

  for (const tx of monthTx) {
    if (tx.type === 'patient_payment') {
      totalPaidSessions += 1;
      grossIncome += tx.amount;

      if (tx.paymentMethod === 'cash') {
        cashIncome += tx.amount;
      } else if (tx.paymentMethod === 'contract') {
        contractIncome += tx.amount;
      } else if (tx.paymentMethod === 'insurance') {
        insuranceIncome += tx.amount;
      }
    } else if (tx.type === 'insurance_settlement') {
      grossIncome += tx.amount;

      if (tx.paymentMethod === 'cash') {
        cashIncome += tx.amount;
      } else {
        insuranceIncome += tx.amount;
      }
    }
  }

  const monthExp = expenses.filter(
    (e) => e.date.startsWith(monthString) && e.status === 'posted'
  );

  let operationalExpensesTotal = 0;
  const expensesByCategory: Record<string, number> = {};

  for (const exp of monthExp) {
    operationalExpensesTotal += exp.amount;
    const cat = exp.category || 'أخرى';
    expensesByCategory[cat] = (expensesByCategory[cat] || 0) + exp.amount;
  }

  const doctorDuesReport = aggregateDoctorDuesReport(monthTx, {
    startDate: `${monthString}-01`,
    endDate: `${monthString}-31`,
  });

  const totalDoctorDues = doctorDuesReport.totalDues;
  const totalCombinedExpenses = operationalExpensesTotal + totalDoctorDues;
  const netOperationalResult = grossIncome - totalCombinedExpenses;

  return {
    year,
    month,
    monthString,
    grossIncome,
    cashIncome,
    contractIncome,
    insuranceIncome,
    totalPaidSessions,
    operationalExpensesTotal,
    expensesByCategory,
    totalDoctorDues,
    doctorDuesBreakdown: doctorDuesReport.doctors,
    totalCombinedExpenses,
    netOperationalResult,
  };
}
