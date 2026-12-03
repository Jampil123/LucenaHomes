import { Coffee, ArrowLeftRight, Printer, Building2, Bus, PartyPopper, Stamp, MoreHorizontal } from 'lucide-react-native';
import type { ExpenseCategory } from '@/api/expenses';

export const CATEGORY_ICON: Record<ExpenseCategory, any> = {
  meeting_supplies: Coffee,
  transfer_fees: ArrowLeftRight,
  printing_supplies: Printer,
  venue: Building2,
  transport: Bus,
  celebration: PartyPopper,
  admin_fees: Stamp,
  other: MoreHorizontal,
};
