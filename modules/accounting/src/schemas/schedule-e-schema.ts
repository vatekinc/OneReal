import { z } from 'zod';

export const scheduleESelectionSchema = z.object({
  source: z.enum(['income', 'expense', 'credit']),
  source_id: z.string().uuid(),
  included: z.boolean(),
  line: z.number().int().min(3).max(19).refine((n) => n !== 4, 'Unknown Schedule E line').nullable(),
  amount: z.number().min(0, 'Amount cannot be negative').max(99_999_999).nullable(),
});

const money = z.number().min(0, 'Amount cannot be negative').max(9_999_999_999).nullable();
const days = z.number().int('Days must be a whole number').min(0).max(366, 'Days cannot be more than 366').nullable();

export const scheduleEPropertyYearSchema = z.object({
  property_id: z.string().uuid(),
  tax_year: z.number().int().min(2000).max(2100),
  included: z.boolean(),
  fair_rental_days: days,
  personal_use_days: days,
  mortgage_interest: money,
  escrow_taxes: money,
  escrow_insurance: money,
  depreciation: money,
});
