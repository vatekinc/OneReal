'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  SCHEDULE_E_EXPENSE_LINES,
  SCHEDULE_E_INCOME_LINE,
  SCHEDULE_E_LINES,
  summarizeScheduleE,
  useScheduleE,
  type ScheduleERow,
  type ScheduleESummary,
} from '@onereal/accounting';
import type { ScheduleEPropertyYear, ScheduleESelection } from '@onereal/types';
import {
  Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Label, cn,
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@onereal/ui';
import { AlertTriangle, Download } from 'lucide-react';
import { toast } from 'sonner';
import { downloadCsv } from '@/lib/csv-export';

interface Property {
  id: string;
  name: string;
  address_line1?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
}

const ALL = 'all';

const FIGURES = [
  { field: 'mortgage_interest', label: 'Mortgage interest', hint: 'Form 1098, box 1. Line 12' },
  { field: 'escrow_taxes', label: 'Property tax paid from escrow', hint: 'From the lender’s year-end statement. Line 16' },
  { field: 'escrow_insurance', label: 'Insurance paid from escrow', hint: 'From the lender’s year-end statement. Line 9' },
  { field: 'depreciation', label: 'Depreciation', hint: 'From your accountant or Form 4562. Line 18' },
  { field: 'fair_rental_days', label: 'Days rented', hint: 'At a fair rent. Line 2' },
  { field: 'personal_use_days', label: 'Days of personal use', hint: 'Line 2' },
] as const;

function formatCurrency(n: number): string {
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? `-$${s}` : `$${s}`;
}

const amountOrDash = (n: number) => (n === 0 ? '—' : formatCurrency(n));

function formatDate(d: string): string {
  return new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

const formatCategory = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const address = (p: Property) =>
  [p.address_line1, p.city, [p.state, p.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');

/** Until May the return being prepared is last year's. */
function defaultTaxYear(): number {
  const now = new Date();
  return now.getMonth() < 4 ? now.getFullYear() - 1 : now.getFullYear();
}

const emptyYear = (property_id: string, tax_year: number): ScheduleEPropertyYear => ({
  property_id,
  tax_year,
  included: true,
  fair_rental_days: null,
  personal_use_days: null,
  mortgage_interest: null,
  escrow_taxes: null,
  escrow_insurance: null,
  depreciation: null,
});

/** Number box that saves when you leave it. Empty means "not entered". */
function NumberInput({
  id, value, max, whole, className, ariaLabel, onSave,
}: {
  id?: string;
  value: number | null;
  max?: number;
  whole?: boolean;
  className?: string;
  ariaLabel?: string;
  onSave: (value: number | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  function commit() {
    if (draft === null) return;
    setDraft(null);
    const text = draft.replace(/[$,\s]/g, '');
    if (text === '') {
      if (value !== null) onSave(null);
      return;
    }
    const n = Number(text);
    if (!Number.isFinite(n) || n < 0) {
      toast.error('Enter a number that is zero or more');
      return;
    }
    if (max !== undefined && n > max) {
      toast.error(`This cannot be more than ${max.toLocaleString('en-US')}`);
      return;
    }
    const next = whole ? Math.round(n) : Math.round(n * 100) / 100;
    if (next !== value) onSave(next);
  }

  return (
    <Input
      id={id}
      inputMode={whole ? 'numeric' : 'decimal'}
      aria-label={ariaLabel}
      className={className}
      value={draft ?? (value === null ? '' : whole ? String(value) : value.toFixed(2))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    />
  );
}

/** Checkbox that shows the click at once; the saved value arrives a moment later. */
function Check({
  checked, indeterminate = false, label, onChange,
}: {
  checked: boolean;
  indeterminate?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  const [clicked, setClicked] = useState<boolean | null>(null);
  useEffect(() => setClicked(null), [checked, indeterminate]);

  return (
    <input
      type="checkbox"
      className="h-4 w-4"
      checked={clicked ?? checked}
      ref={(el) => { if (el) el.indeterminate = clicked === null && indeterminate; }}
      onChange={(e) => {
        setClicked(e.target.checked);
        onChange(e.target.checked);
      }}
      aria-label={label}
    />
  );
}

export function ScheduleE({ orgId, properties }: { orgId: string | null; properties: Property[] }) {
  const [year, setYear] = useState(defaultTaxYear);
  const [propertyId, setPropertyId] = useState(ALL);
  const { rows, propertyYears, isLoading, error, saveSelections, savePropertyYear } = useScheduleE(
    orgId, year, (e) => toast.error(`Not saved: ${e.message}`),
  );

  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: 7 }, (_, i) => thisYear - i);

  const reports = useMemo(() => {
    if (!rows || !propertyYears) return [];
    return properties.map((property) => {
      const propertyRows = rows.filter((r) => r.property_id === property.id);
      const info = propertyYears.find((p) => p.property_id === property.id);
      return {
        property,
        rows: propertyRows,
        info: info ?? emptyYear(property.id, year),
        hasData: propertyRows.length > 0 || !!info,
        summary: summarizeScheduleE(propertyRows, info),
      };
    });
  }, [rows, propertyYears, properties, year]);

  // A switched organization can leave a property selected that is not in the list.
  const selected = reports.find((r) => r.property.id === propertyId);
  const shown = selected ? [selected] : reports.filter((r) => r.hasData);
  const counted = selected ? [selected] : shown.filter((r) => r.info.included);

  function saveRows(items: ScheduleERow[], change: Partial<Pick<ScheduleERow, 'included' | 'line' | 'used_amount'>>) {
    const selections: ScheduleESelection[] = items.map((row) => {
      const next = { ...row, ...change };
      return {
        source: row.source,
        source_id: row.source_id,
        included: next.included,
        line: next.line === row.default_line ? null : next.line,
        amount: next.used_amount === row.amount ? null : next.used_amount,
      };
    });
    if (selections.length > 0) saveSelections(selections);
  }

  function saveInfo(info: ScheduleEPropertyYear, change: Partial<ScheduleEPropertyYear>) {
    savePropertyYear({ ...info, ...change });
  }

  function exportSummary() {
    const total = (pick: (s: ScheduleESummary) => number) =>
      counted.reduce((sum, r) => sum + pick(r.summary), 0).toFixed(2);
    const line = (no: string, label: string, pick: (s: ScheduleESummary) => number) =>
      [no, label, ...counted.map((r) => pick(r.summary).toFixed(2)), total(pick)];
    downloadCsv(
      `schedule-e-${year}.csv`,
      ['Line', 'Description', ...counted.map((r) => r.property.name), 'Total'],
      [
        ['1a', 'Address', ...counted.map((r) => address(r.property)), ''],
        ['2', 'Fair rental days', ...counted.map((r) => String(r.info.fair_rental_days ?? '')), ''],
        ['2', 'Personal use days', ...counted.map((r) => String(r.info.personal_use_days ?? '')), ''],
        ...SCHEDULE_E_LINES.map((l) => line(String(l.line), l.label, (s) => s.lines[l.line])),
        line('20', 'Total expenses', (s) => s.total_expenses),
        line('21', 'Income or (loss)', (s) => s.net),
      ],
    );
  }

  function exportTransactions() {
    downloadCsv(
      `schedule-e-${year}-transactions.csv`,
      ['Property', 'Date', 'Included', 'Line', 'Category', 'Tenant/Vendor', 'Description', 'Amount', 'Amount Used', 'Note'],
      counted.flatMap((r) =>
        r.rows.map((t) => [
          r.property.name, t.date, t.included ? 'Yes' : 'No', t.included ? String(t.line) : '',
          formatCategory(t.category), t.party ?? '', t.description,
          t.amount.toFixed(2), (t.included ? t.used_amount : 0).toFixed(2), t.note ?? '',
        ])),
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between flex-wrap gap-4">
        <div className="space-y-1">
          <CardTitle>Schedule E</CardTitle>
          <p className="text-sm text-muted-foreground">
            Rental income and expenses by tax line, counted on the date paid. A worksheet for your tax preparer, not a filed form.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={exportSummary} disabled={counted.length === 0}>
            <Download className="h-4 w-4 mr-1" /> Summary CSV
          </Button>
          <Button variant="outline" size="sm" onClick={exportTransactions} disabled={counted.length === 0}>
            <Download className="h-4 w-4 mr-1" /> Transactions CSV
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex flex-wrap gap-3">
          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="w-[140px]" aria-label="Tax year"><SelectValue /></SelectTrigger>
            <SelectContent>
              {years.map((y) => <SelectItem key={y} value={String(y)}>Tax year {y}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={selected ? propertyId : ALL} onValueChange={setPropertyId}>
            <SelectTrigger className="w-[220px]" aria-label="Property"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All properties</SelectItem>
              {properties.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        {error ? (
          <p className="py-8 text-center text-sm text-red-600">Could not load Schedule E: {error.message}</p>
        ) : isLoading || !rows || !propertyYears ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Loading...</p>
        ) : shown.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">No transactions in {year}.</p>
        ) : (
          <>
            <ReviewList
              reports={counted}
              onOpen={selected ? undefined : setPropertyId}
            />
            {selected && (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {FIGURES.map(({ field, label, hint }) => {
                  const whole = field === 'fair_rental_days' || field === 'personal_use_days';
                  return (
                    <div key={field} className="space-y-1">
                      <Label htmlFor={`se-${field}`}>{label}</Label>
                      <NumberInput
                        key={`${selected.property.id}-${year}`}
                        id={`se-${field}`}
                        value={selected.info[field]}
                        whole={whole}
                        max={whole ? 366 : undefined}
                        onSave={(value) => saveInfo(selected.info, { [field]: value })}
                      />
                      <p className="text-xs text-muted-foreground">{hint}</p>
                    </div>
                  );
                })}
              </div>
            )}
            <SummaryTable
              reports={shown}
              counted={counted}
              onOpen={selected ? undefined : setPropertyId}
              onToggle={selected ? undefined : (info, included) => saveInfo(info, { included })}
            />
            {selected ? (
              <TransactionsTable key={`${selected.property.id}-${year}`} rows={selected.rows} onSave={saveRows} />
            ) : (
              <p className="text-sm text-muted-foreground">
                Select a property to choose which of its transactions are included.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

interface Report {
  property: Property;
  rows: ScheduleERow[];
  info: ScheduleEPropertyYear;
  summary: ScheduleESummary;
}

function ReviewList({ reports, onOpen }: { reports: Report[]; onOpen?: (id: string) => void }) {
  const items = reports.flatMap(({ property, rows, info }) => {
    const messages: string[] = [];
    const toCheck = rows.filter((r) => r.needs_review).length;
    if (toCheck > 0) messages.push(`${toCheck} transaction${toCheck === 1 ? '' : 's'} marked “Check”`);
    const mortgage = rows.filter((r) => r.category === 'mortgage');
    if (mortgage.length > 0 && info.mortgage_interest === null && !mortgage.some((r) => r.included)) {
      messages.push('mortgage interest not entered');
    }
    if (info.mortgage_interest && mortgage.some((r) => r.included && r.line === 12)) {
      messages.push('mortgage interest is counted twice: untick the mortgage payments or clear the Form 1098 amount');
    }
    return messages.length > 0 ? [{ property, text: messages.join('; ') }] : [];
  });
  if (items.length === 0) return null;

  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <p className="flex items-center gap-2 font-medium">
        <AlertTriangle className="h-4 w-4" /> Check before you file
      </p>
      <ul className="mt-1 space-y-0.5 pl-6">
        {items.map(({ property, text }) => (
          <li key={property.id}>
            {onOpen ? (
              <button type="button" className="font-medium underline" onClick={() => onOpen(property.id)}>
                {property.name}
              </button>
            ) : (
              <span className="font-medium">{property.name}</span>
            )}
            : {text}
          </li>
        ))}
      </ul>
    </div>
  );
}

function SummaryTable({
  reports, counted, onOpen, onToggle,
}: {
  reports: Report[];
  counted: Report[];
  onOpen?: (id: string) => void;
  onToggle?: (info: ScheduleEPropertyYear, included: boolean) => void;
}) {
  const multi = !!onToggle;
  const total = (pick: (s: ScheduleESummary) => number) => counted.reduce((sum, r) => sum + pick(r.summary), 0);

  function row(no: number, label: string, pick: (s: ScheduleESummary) => number, className?: string) {
    return (
      <TableRow key={no} className={className}>
        <TableCell className="w-12 text-muted-foreground">{no}</TableCell>
        <TableCell className="whitespace-nowrap">{label}</TableCell>
        {reports.map((r) => (
          <TableCell
            key={r.property.id}
            className={cn('whitespace-nowrap text-right', multi && !r.info.included && 'text-muted-foreground line-through')}
          >
            {amountOrDash(pick(r.summary))}
          </TableCell>
        ))}
        {multi && <TableCell className="whitespace-nowrap text-right font-semibold">{amountOrDash(total(pick))}</TableCell>}
      </TableRow>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Line</TableHead>
          <TableHead>Description</TableHead>
          {reports.map(({ property, info }) => (
            <TableHead key={property.id} className="whitespace-nowrap text-right">
              {multi ? (
                <span className="inline-flex items-center gap-2">
                  <Check
                    checked={info.included}
                    onChange={(included) => onToggle(info, included)}
                    label={`Include ${property.name} in Schedule E`}
                  />
                  <button type="button" className="underline" onClick={() => onOpen?.(property.id)}>{property.name}</button>
                </span>
              ) : 'Amount'}
            </TableHead>
          ))}
          {multi && <TableHead className="text-right">Total</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {row(SCHEDULE_E_INCOME_LINE, 'Rents received', (s) => s.lines[SCHEDULE_E_INCOME_LINE], 'font-semibold')}
        {SCHEDULE_E_EXPENSE_LINES.map((l) => row(l.line, l.label, (s) => s.lines[l.line]))}
        {row(20, 'Total expenses', (s) => s.total_expenses, 'border-t-2 font-semibold')}
        {row(21, 'Income or loss', (s) => s.net, 'font-bold')}
      </TableBody>
    </Table>
  );
}

function TransactionsTable({
  rows, onSave,
}: {
  rows: ScheduleERow[];
  onSave: (rows: ScheduleERow[], change: Partial<Pick<ScheduleERow, 'included' | 'line' | 'used_amount'>>) => void;
}) {
  if (rows.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">No transactions for this property.</p>;
  }
  const includedCount = rows.filter((r) => r.included).length;

  return (
    <div className="space-y-2">
      <h3 className="font-semibold">Transactions</h3>
      <p className="text-sm text-muted-foreground">
        {includedCount} of {rows.length} included. Tick a row to include it, change its line, or lower the amount to use only part of it. Changes are saved as you make them.
      </p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">
              <Check
                checked={includedCount === rows.length}
                indeterminate={includedCount > 0 && includedCount < rows.length}
                onChange={(included) => onSave(rows.filter((r) => r.included !== included), { included })}
                label="Include all transactions"
              />
            </TableHead>
            <TableHead>Date</TableHead>
            <TableHead>Category</TableHead>
            <TableHead>Tenant/Vendor</TableHead>
            <TableHead>Description</TableHead>
            <TableHead>Line</TableHead>
            <TableHead className="text-right">Amount</TableHead>
            <TableHead className="text-right">Amount used</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const name = `${formatCategory(r.category)} ${formatDate(r.date)}`;
            return (
              <TableRow key={r.key} className={cn(!r.included && 'text-muted-foreground')}>
                <TableCell>
                  <Check
                    checked={r.included}
                    onChange={(included) => onSave([r], { included })}
                    label={`Include ${name}`}
                  />
                </TableCell>
                <TableCell className="whitespace-nowrap">{formatDate(r.date)}</TableCell>
                <TableCell className="whitespace-nowrap">
                  <Badge className={r.kind === 'income' ? 'bg-emerald-100 text-emerald-800' : 'bg-orange-100 text-orange-800'}>
                    {formatCategory(r.category)}
                  </Badge>
                </TableCell>
                <TableCell>{r.party ?? '—'}</TableCell>
                <TableCell className="max-w-[360px]">
                  {r.description || '—'}
                  {r.note && (
                    <p className="text-xs text-muted-foreground">
                      {r.needs_review && <span className="font-semibold text-amber-700">Check: </span>}
                      {r.note}
                    </p>
                  )}
                </TableCell>
                <TableCell>
                  {r.kind === 'income' ? (
                    <span className="whitespace-nowrap text-sm">3 Rents received</span>
                  ) : (
                    <select
                      className="h-8 w-[180px] rounded-md border bg-background px-2 text-sm disabled:opacity-50"
                      value={r.line}
                      disabled={!r.included}
                      onChange={(e) => onSave([r], { line: Number(e.target.value) })}
                      aria-label={`Schedule E line for ${name}`}
                    >
                      {SCHEDULE_E_EXPENSE_LINES.map((l) => (
                        <option key={l.line} value={l.line}>{l.line} {l.label}</option>
                      ))}
                    </select>
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap text-right">{formatCurrency(r.amount)}</TableCell>
                <TableCell className="text-right">
                  {r.included ? (
                    <NumberInput
                      className="ml-auto h-8 w-[110px] text-right"
                      value={r.used_amount}
                      max={r.amount}
                      ariaLabel={`Amount used for ${name}`}
                      onSave={(value) => onSave([r], { used_amount: value ?? r.amount })}
                    />
                  ) : '—'}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
