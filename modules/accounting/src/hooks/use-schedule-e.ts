'use client';

import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createClient,
  getScheduleEPropertyYears,
  getScheduleERawData,
  getScheduleESelections,
} from '@onereal/database';
import type { ActionResult, ScheduleEPropertyYear, ScheduleESelection } from '@onereal/types';
import { saveScheduleEPropertyYear, saveScheduleESelections } from '../actions/save-schedule-e';
import { applySelections, buildScheduleETransactions, selectionKey } from '../lib/schedule-e';

function unwrap(result: ActionResult) {
  if (!result.success) throw new Error(result.error);
}

export function useScheduleE(orgId: string | null, year: number, onSaveError: (error: Error) => void) {
  const queryClient = useQueryClient();
  const selectionsKey = ['schedule-e-selections', orgId];
  const propertiesKey = ['schedule-e-properties', orgId, year];

  const raw = useQuery({
    queryKey: ['schedule-e-transactions', orgId, year],
    queryFn: () => getScheduleERawData(createClient() as any, orgId!, year),
    enabled: !!orgId,
  });
  const selections = useQuery({
    queryKey: selectionsKey,
    queryFn: () => getScheduleESelections(createClient() as any, orgId!),
    enabled: !!orgId,
  });
  const propertyYears = useQuery({
    queryKey: propertiesKey,
    queryFn: () => getScheduleEPropertyYears(createClient() as any, orgId!, year),
    enabled: !!orgId,
  });

  const rows = useMemo(
    () =>
      raw.data && selections.data
        ? applySelections(buildScheduleETransactions(raw.data, year), selections.data)
        : undefined,
    [raw.data, selections.data, year],
  );

  // Both saves change the screen at once, then reload from the database (which
  // also undoes the change if the save failed). The scope keeps clicks in order,
  // and only the last pending save reloads, so quick clicks do not flicker.
  const scope = { id: `schedule-e-${orgId}` };
  const reload = (key: unknown[]) => {
    if (queryClient.isMutating({ mutationKey: key }) === 1) {
      return queryClient.invalidateQueries({ queryKey: key });
    }
  };

  const selectionsMutation = useMutation({
    mutationKey: selectionsKey,
    scope,
    mutationFn: async (items: ScheduleESelection[]) => unwrap(await saveScheduleESelections(orgId!, items)),
    onError: onSaveError,
    onSettled: () => reload(selectionsKey),
  });
  const propertyMutation = useMutation({
    mutationKey: propertiesKey,
    scope,
    mutationFn: async (value: ScheduleEPropertyYear) => unwrap(await saveScheduleEPropertyYear(orgId!, value)),
    onError: onSaveError,
    onSettled: () => reload(propertiesKey),
  });

  function saveSelections(items: ScheduleESelection[]) {
    void queryClient.cancelQueries({ queryKey: selectionsKey });
    queryClient.setQueryData<ScheduleESelection[]>(selectionsKey, (old = []) => {
      const changed = new Set(items.map((i) => selectionKey(i.source, i.source_id)));
      return [...old.filter((o) => !changed.has(selectionKey(o.source, o.source_id))), ...items];
    });
    selectionsMutation.mutate(items);
  }

  function savePropertyYear(value: ScheduleEPropertyYear) {
    void queryClient.cancelQueries({ queryKey: propertiesKey });
    queryClient.setQueryData<ScheduleEPropertyYear[]>(propertiesKey, (old = []) => [
      ...old.filter((o) => o.property_id !== value.property_id),
      value,
    ]);
    propertyMutation.mutate(value);
  }

  return {
    rows,
    propertyYears: propertyYears.data,
    isLoading: raw.isLoading || selections.isLoading || propertyYears.isLoading,
    error: raw.error ?? selections.error ?? propertyYears.error,
    saveSelections,
    savePropertyYear,
  };
}
