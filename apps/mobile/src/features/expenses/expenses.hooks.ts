import { useCallback } from 'react';
import { useQuery } from '../../hooks/useApi';
import { listExpenses, getExpenseSummary, getExpense, type ExpenseCategory, type ExpenseStatus } from '../../api/expenses';

/** The group's expenses (members get posted ones only), live as rows change. */
export function useExpenses(groupId: string, filters: { cycle_id?: string; category?: ExpenseCategory; status?: ExpenseStatus } = {}) {
  const fn = useCallback(() => listExpenses(groupId, filters), [groupId, filters.cycle_id, filters.category, filters.status]); // eslint-disable-line react-hooks/exhaustive-deps
  return useQuery(fn, [groupId, filters.cycle_id, filters.category, filters.status], { table: 'expenses', filter: `group_id=eq.${groupId}` });
}

export function useExpenseSummary(groupId: string, cycleId?: string) {
  const fn = useCallback(() => getExpenseSummary(groupId, cycleId), [groupId, cycleId]);
  return useQuery(fn, [groupId, cycleId], { table: 'expenses', filter: `group_id=eq.${groupId}` });
}

export function useExpense(groupId: string, id?: string) {
  const fn = useCallback(() => (id ? getExpense(groupId, id) : Promise.resolve(null)), [groupId, id]);
  return useQuery(fn, [groupId, id], id ? { table: 'expenses', filter: `id=eq.${id}` } : null);
}
