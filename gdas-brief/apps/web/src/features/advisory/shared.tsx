import { NavLink, Outlet } from 'react-router';
import { Role } from '@gdas/shared';
import { Badge, Select } from '@/components/ui/form';
import { NbBadge } from '@/components/ui/nb';
import { useAuth } from '@/lib/auth';
import { label } from '@/lib/format';
import { type Page, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';

export const linkClass = 'font-medium text-primary underline-offset-4 hover:underline';

/** Admin and Operations Manager edit the knowledge base; advisors read it and can raise a flag. */
export const useIsEditor = (): boolean => {
  const { me } = useAuth();
  return me?.role === Role.ADMIN || me?.role === Role.OPS_MANAGER;
};

// ------------------------------------------------------------------------------------------------ shapes the API returns

export interface Named {
  id: string;
  name: string;
}
export interface Crop extends Named {
  botanicalName: string | null;
  isActive: boolean;
  stages: (Named & { sortOrder: number })[];
}
export interface AnimalClass extends Named {
  minWeightKg: string | null;
  maxWeightKg: string | null;
  minAgeDays: number | null;
  maxAgeDays: number | null;
}
export interface Species extends Named {
  isActive: boolean;
  classes: AnimalClass[];
}
export interface Symptom {
  id: string;
  description: string;
  subject: Subject;
  isActive: boolean;
}
export type Subject = 'CROP' | 'ANIMAL';
export interface Problem {
  id: string;
  name: string;
  kind: string;
  subject: Subject;
  description: string | null;
  isActive: boolean;
  isDemo: boolean;
  hosts: { id: string; cropId: string | null; speciesId: string | null; name: string }[];
  symptoms: { symptomId: string; description: string; weight: number }[];
  protocolCount: number;
}
export interface Outcomes {
  prescribed: number;
  resolved: number;
  improved: number;
  noChange: number;
  worse: number;
  skipped: number;
  recorded: number;
  percentResolved: number | null;
  percentImproved: number | null;
  percentGood: number | null;
}
export interface Protocol {
  id: string;
  problemId: string;
  problemName: string;
  subject: Subject;
  cropId: string | null;
  speciesId: string | null;
  hostName: string;
  stageIds: string[];
  animalClassIds: string[];
  productId: string;
  productName: string;
  productSku: string;
  productBaseUom: string;
  productIsRestricted: boolean;
  efficacyRating: number;
  isFirstLine: boolean;
  dosePerKnapsack: string | null;
  dosePerKnapsackUom: string | null;
  knapsackLitres: string | null;
  sprayVolumeLitresPerHa: string | null;
  dosePerHa: string | null;
  dosePerHaUom: string | null;
  dosePerKgBw: string | null;
  dosePerKgBwUom: string | null;
  dosePerHead: string | null;
  dosePerHeadUom: string | null;
  route: string | null;
  durationDays: number | null;
  intervalDays: number | null;
  roundsRecommended: number | null;
  maxApplicationsPerSeason: number | null;
  phiDays: number | null;
  reiHours: number | null;
  withdrawalDaysMeat: number | null;
  withdrawalDaysMilk: number | null;
  withdrawalDaysEggs: number | null;
  method: string | null;
  ppe: string | null;
  warnings: string | null;
  notes: string | null;
  sourceRef: string | null;
  isActive: boolean;
  isDemo: boolean;
  reviewedAt: string | null;
  nextReviewDue: string | null;
  reviewOverdue: boolean;
  version: number;
  openFlags?: number;
  outcomes?: Outcomes;
}
export interface Warning {
  code: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  message: string;
  acknowledgedById?: string;
}

// ------------------------------------------------------------------------------------------------ words

const TONES: Record<string, 'neutral' | 'good' | 'warn' | 'bad' | 'info'> = {
  DRAFT: 'neutral',
  PRESCRIBED: 'good',
  CLOSED_NO_PRESCRIPTION: 'neutral',
  CANCELLED: 'neutral',
  AWAITING_CONFIRMATION: 'warn',
  ISSUED: 'good',
  DUE: 'info',
  DONE: 'good',
  SKIPPED: 'neutral',
  FULL: 'good',
  PARTIAL: 'warn',
  NONE: 'bad',
  OPEN: 'warn',
  RESOLVED: 'good',
  DISMISSED: 'neutral',
};
const WORDS: Record<string, string> = {
  CLOSED_NO_PRESCRIPTION: 'Closed, no prescription',
  AWAITING_CONFIRMATION: 'Waiting for the Admin',
  FULL: 'In stock',
  PARTIAL: 'Part in stock',
  NONE: 'Out of stock',
  NO_CHANGE: 'No change',
};
export const Status = ({ value }: { value: string }) => (
  <Badge tone={TONES[value] ?? 'neutral'}>{WORDS[value] ?? label(value)}</Badge>
);
export const OUTCOME_WORDS: Record<string, string> = {
  RESOLVED: 'Resolved',
  IMPROVED: 'Improved',
  NO_CHANGE: 'No change',
  WORSE: 'Worse',
  NOT_RECORDED: 'Not recorded',
};

/** Demonstration content is always marked, so nobody mistakes made-up doses for advice (docs/modules/advisory.md §2). */
export const DemoBadge = ({ show }: { show: boolean | undefined }) =>
  show ? <NbBadge tone="demo">DEMO: not for use</NbBadge> : null;

export const SEVERITY_WORD: Record<Warning['severity'], string> = {
  INFO: 'For your information',
  WARNING: 'Read and tick',
  CRITICAL: 'Needs the Admin',
};

// ------------------------------------------------------------------------------------------------ pickers

export function CropSelect({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  const q = useGet<Page<Crop>>('/advisory/crops', { pageSize: 200 });
  return (
    <Select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose a crop…</option>
      {q.data?.items.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </Select>
  );
}

export function SpeciesSelect({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  const q = useGet<Page<Species>>('/advisory/species', { pageSize: 200 });
  return (
    <Select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose an animal…</option>
      {q.data?.items.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </Select>
  );
}

// ------------------------------------------------------------------------------------------------ layout

const TABS: {
  to: string;
  label: string;
  end?: boolean;
  ability?: [string, string];
  editors?: boolean;
}[] = [
  { to: '/advisory', label: 'Overview', end: true },
  { to: '/advisory/consultations', label: 'Consultations', ability: ['read', 'Consultation'] },
  { to: '/advisory/prescriptions', label: 'Prescriptions', ability: ['read', 'Consultation'] },
  { to: '/advisory/follow-ups', label: 'Follow-ups', ability: ['read', 'Consultation'] },
  { to: '/advisory/protocols', label: 'Protocols', ability: ['read', 'KnowledgeBase'] },
  { to: '/advisory/problems', label: 'Problems', ability: ['read', 'KnowledgeBase'] },
  { to: '/advisory/symptoms', label: 'Symptoms', ability: ['read', 'KnowledgeBase'] },
  { to: '/advisory/crops-animals', label: 'Crops and animals', ability: ['read', 'KnowledgeBase'] },
  { to: '/advisory/ingredients', label: 'Ingredients', ability: ['read', 'KnowledgeBase'] },
  { to: '/advisory/review', label: 'Review queue', editors: true },
  { to: '/advisory/import', label: 'Import', editors: true },
];

/** A tab strip above whichever advisory page is open. Each person sees only the tabs they can use. */
export function AdvisoryLayout() {
  const { can } = useAuth();
  const editor = useIsEditor();
  return (
    <div>
      <nav
        aria-label="Advisory sections"
        className="-mx-1 mb-5 flex gap-1 overflow-x-auto border-b px-1"
      >
        {TABS.filter((t) => (t.editors ? editor : t.ability ? can(...t.ability) : true)).map(
          (t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.end}
              className={({ isActive }) =>
                cn(
                  'flex min-h-11 items-center whitespace-nowrap border-b-[3px] px-3 text-sm font-bold',
                  isActive
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )
              }
            >
              {t.label}
            </NavLink>
          ),
        )}
      </nav>
      <Outlet />
    </div>
  );
}

/** A number typed by a person: digits with up to `dp` decimals, more than zero. */
export const isQty = (v: string, dp = 3): boolean =>
  new RegExp(`^\\d{1,15}(\\.\\d{1,${dp}})?$`).test(v) && Number(v) > 0;
