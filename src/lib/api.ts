export interface User {
  id: number;
  email: string;
  full_name: string;
  phone: string;
  role: 'admin' | 'coach' | 'parent';
  coach_id: number | null;
}

export interface ClubSettings {
  club_name: string;
  tagline: string;
  address: string;
  city_province: string;
  phone: string;
  contact_email: string;
  interac_email: string;
  interac_instructions: string;
  hold_minutes: number;
  timezone: string;
  policy_version: string;
  payment_policy: string;
  cancellation_policy: string;
  refund_policy: string;
  privacy_policy: string;
}

export interface Coach {
  id: number;
  full_name: string;
  title: string;
  nccp_level: string;
  bio: string;
  specialties: string;
  hourly_rate_cad: number;
  email: string;
  phone: string;
  avatar_hue: number;
  image_url: string;
  active: number;
}

export interface Program {
  id: number;
  slug: string;
  name: string;
  category: 'individual' | 'seasonal' | 'competitive' | 'summer';
  summary: string;
  description: string;
  skill_range: string;
  sessions_included: number;
  fee_cad: number;
  allow_installments: number;
  installment_count: number;
  active: number;
}

export interface BatchCapacity {
  batch_id: number;
  max_capacity: number;
  confirmed_count: number;
  pending_verification_count: number;
  active_holds: number;
  waitlist_count: number;
  occupied: number;
  available_spots: number;
  is_full: boolean;
}

export interface Batch {
  id: number;
  program_id: number;
  program_name: string;
  program_category: string;
  allow_installments: number;
  installment_count: number;
  sessions_included: number;
  season_name: string;
  name: string;
  lead_coach_id: number;
  lead_coach_name: string;
  assistant_coach_id: number | null;
  assistant_coach_name: string | null;
  court_name: string;
  day_of_week: string;
  start_time: string;
  end_time: string;
  start_date: string;
  end_date: string;
  max_capacity: number;
  fee_cad: number;
  status: 'open' | 'full' | 'archived';
  capacity: BatchCapacity;
}

export interface Achievement {
  id: number;
  year: number;
  title: string;
  event_name: string;
  athlete_or_team: string;
  result: string;
  summary: string;
}

export interface NewsPost {
  id: number;
  title: string;
  category: string;
  published_date: string;
  summary: string;
  body: string;
  published: number;
}

export interface PublicOverview {
  settings: ClubSettings;
  coaches: Coach[];
  programs: Program[];
  batches: Batch[];
  achievements: Achievement[];
  news: NewsPost[];
  timezone: string;
  tzAbbr: string;
  todayYmd: string;
}

export async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const isFormData = options?.body instanceof FormData;
  const res = await fetch(url, {
    credentials: 'include',
    ...options,
    headers: isFormData
      ? options?.headers
      : {
          'Content-Type': 'application/json',
          ...(options?.headers || {}),
        },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function formatPhp(amount: number): string {
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatMoncton(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(iso));
}

export function statusPillClass(status: string): string {
  switch (status) {
    case 'confirmed':
    case 'verified':
    case 'present':
    case 'completed':
    case 'open':
    case 'sent':
    case 'logged_local':
      return 'pill pill-pos';
    case 'hold':
    case 'pending_verification':
    case 'pending_payment':
    case 'waitlisted':
    case 'full':
    case 'excused':
      return 'pill pill-warn';
    case 'rejected':
    case 'overdue':
    case 'cancelled':
    case 'expired':
    case 'absent':
    case 'failed':
      return 'pill pill-neg';
    default:
      return 'pill pill-neu';
  }
}

export function formatStatusLabel(status: string): string {
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
