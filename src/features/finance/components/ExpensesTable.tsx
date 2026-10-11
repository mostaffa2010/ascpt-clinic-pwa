import React from 'react';
import { Card, CardHeader, CardTitle, CardContent } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Spinner } from '@/shared/components/ui/Spinner';
import type { ClinicExpense } from '../types/financeTypes';
import { Receipt, Ban } from 'lucide-react';

export interface ExpensesTableProps {
  expenses?: ClinicExpense[];
  isLoading: boolean;
  canManageExpenses?: boolean;
  onVoidExpense: (expense: ClinicExpense) => void;
}

export const ExpensesTable: React.FC<ExpensesTableProps> = ({
  expenses = [],
  isLoading,
  canManageExpenses = true,
  onVoidExpense,
}) => {
  if (isLoading) {
    return (
      <Card className="p-8 flex items-center justify-center">
        <Spinner size="lg" />
      </Card>
    );
  }

  return (
    <Card className="shadow-sm">
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <div className="flex items-center gap-2">
          <div className="p-2 bg-slate-100 text-slate-700 rounded-lg">
            <Receipt className="w-5 h-5" />
          </div>
          <div>
            <CardTitle className="text-base font-bold text-slate-800">
              سجل المصروفات التشغيلية
            </CardTitle>
            <p className="text-xs text-slate-500 mt-0.5">
              إجمالي المصروفات المعروضة: {expenses.length} مصروف
            </p>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {expenses.length === 0 ? (
          <div className="p-8 text-center text-slate-500 text-sm">
            لا توجد مصروفات مسجلة في هذه الفترة المحددة.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead className="bg-slate-50 text-slate-600 text-xs border-y border-slate-200">
                <tr>
                  <th className="py-3 px-4 font-semibold">التاريخ</th>
                  <th className="py-3 px-4 font-semibold">التصنيف</th>
                  <th className="py-3 px-4 font-semibold">البيان / الوصف</th>
                  <th className="py-3 px-4 font-semibold">طريقة الصرف</th>
                  <th className="py-3 px-4 font-semibold">المبلغ</th>
                  <th className="py-3 px-4 font-semibold">الحالة</th>
                  <th className="py-3 px-4 font-semibold">المسؤول</th>
                  {canManageExpenses && <th className="py-3 px-4 font-semibold text-center">إجراءات</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {expenses.map((expense) => {
                  const isVoided = expense.status === 'voided';

                  return (
                    <tr
                      key={expense.id}
                      className={isVoided ? 'bg-slate-50/60 opacity-60' : 'hover:bg-slate-50/50'}
                    >
                      <td className="py-3 px-4 font-mono text-xs">{expense.date}</td>
                      <td className="py-3 px-4">
                        <Badge variant="neutral" size="sm">
                          {expense.category}
                        </Badge>
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900">
                        {expense.description}
                        {expense.notes && (
                          <span className="block text-xs text-slate-400 mt-0.5">
                            {expense.notes}
                          </span>
                        )}
                        {isVoided && expense.voidReason && (
                          <span className="block text-xs text-rose-600 mt-0.5">
                            سبب الإلغاء: {expense.voidReason}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <Badge
                          variant={
                            expense.paymentMethod === 'cash'
                              ? 'warning'
                              : expense.paymentMethod === 'bank'
                              ? 'info'
                              : 'neutral'
                          }
                          size="sm"
                        >
                          {expense.paymentMethod === 'cash'
                            ? 'نقدي (الدرج)'
                            : expense.paymentMethod === 'bank'
                            ? 'تحويل بنكي'
                            : 'أخرى'}
                        </Badge>
                      </td>
                      <td className="py-3 px-4 font-bold font-mono text-slate-900">
                        {expense.amount.toLocaleString('ar-EG')} ج.م
                      </td>
                      <td className="py-3 px-4">
                        <Badge variant={isVoided ? 'danger' : 'success'} size="sm">
                          {isVoided ? 'ملغي' : 'معتمد'}
                        </Badge>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500">
                        {expense.createdByName || 'موظف'}
                      </td>
                      {canManageExpenses && (
                        <td className="py-3 px-4 text-center">
                          {!isVoided ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-rose-600 hover:text-rose-700 hover:bg-rose-50 h-8 px-2"
                              onClick={() => onVoidExpense(expense)}
                              title="إلغاء هذا المصروف"
                            >
                              <Ban className="w-4 h-4 ml-1" />
                              إلغاء
                            </Button>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
