'use server';

import { createServerSupabaseClient } from '@onereal/database/server';
import type { ActionResult, ScheduleEPropertyYear, ScheduleESelection } from '@onereal/types';
import { z } from 'zod';
import { scheduleEPropertyYearSchema, scheduleESelectionSchema } from '../schemas/schedule-e-schema';

export async function saveScheduleESelections(
  orgId: string,
  selections: ScheduleESelection[],
): Promise<ActionResult> {
  try {
    const parsed = z.array(scheduleESelectionSchema).min(1).safeParse(selections);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createServerSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    const { error } = await (supabase as any)
      .from('schedule_e_transactions')
      .upsert(
        parsed.data.map((s) => ({ ...s, org_id: orgId })),
        { onConflict: 'org_id,source,source_id' },
      );
    if (error) return { success: false, error: error.message };
    return { success: true, data: undefined };
  } catch {
    return { success: false, error: 'Failed to save the selection' };
  }
}

export async function saveScheduleEPropertyYear(
  orgId: string,
  values: ScheduleEPropertyYear,
): Promise<ActionResult> {
  try {
    const parsed = scheduleEPropertyYearSchema.safeParse(values);
    if (!parsed.success) return { success: false, error: parsed.error.errors[0].message };

    const supabase = await createServerSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    const { error } = await (supabase as any)
      .from('schedule_e_properties')
      .upsert({ ...parsed.data, org_id: orgId }, { onConflict: 'org_id,property_id,tax_year' });
    if (error) return { success: false, error: error.message };
    return { success: true, data: undefined };
  } catch {
    return { success: false, error: 'Failed to save the property details' };
  }
}
