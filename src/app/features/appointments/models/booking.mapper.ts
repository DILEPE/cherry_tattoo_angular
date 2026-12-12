import { Appointment } from './appointment.model';
import {
  BOOKING_WORK_KIND_META,
  BookingWorkKind,
  ScheduleKind,
} from './booking.model';

export function workKindToAssigneeRole(workKind: BookingWorkKind): string {
  if (workKind === 'tatuaje') return 'tatuador';
  return 'perforador';
}

const ASSIGNEE_ROLE_NOUN: Record<string, string> = {
  tatuador: 'tatuador',
  perforador: 'perforador',
  vendedor: 'vendedor',
};

export function assigneeRoleNoun(role: string): string {
  return ASSIGNEE_ROLE_NOUN[role] ?? 'profesional';
}

export function workKindToScheduleKind(workKind: BookingWorkKind): ScheduleKind {
  return workKind === 'tatuaje' ? 'tattoo' : 'piercing';
}

const SERVICE_LABEL_BY_TOKEN: Record<string, string> = {
  tattoo: 'Tatuaje',
  piercing: 'Piercing',
  limpieza: 'Limpieza',
  cambio: 'Cambio',
};

export function serviceAndDetailForWorkKind(
  kind: BookingWorkKind,
  userDetail: string,
): { service: string; detail: string | null } {
  const meta = BOOKING_WORK_KIND_META[kind] ?? BOOKING_WORK_KIND_META.piercing;
  // Literales alineados con `SERVICE_TYPE_ENUM_VALUES` / `resolve_service_type` en la API.
  // Limpieza y Cambio no usan «Piercing»: así no exigen ni envían contrato.
  const svc = SERVICE_LABEL_BY_TOKEN[meta.serviceToken] ?? 'Piercing';
  const tag = meta.detailTag;
  const extra = (userDetail || '').trim();
  if (extra) return { service: svc, detail: `${tag} ${extra}`.trim() };
  return { service: svc, detail: tag };
}

export function appointmentToScheduleKind(appt: Appointment): ScheduleKind {
  const svc = (appt.serviceType || '').toLowerCase();
  const det = (appt.detail || '').toLowerCase();
  if (svc.includes('tatu') || det.includes('tatu')) return 'tattoo';
  return 'piercing';
}

export function inferWorkKindFromServiceDetail(
  serviceType: string | null | undefined,
  detail: string | null | undefined,
): BookingWorkKind {
  const det = (detail || '').toLowerCase();
  const svc = (serviceType || '').toLowerCase();
  const combined = `${svc} ${det}`;
  if (svc.includes('limpie') || det.includes('limpieza')) return 'limpieza_piercing';
  if (svc.includes('cambio') || (det.includes('cambio') && combined.includes('pierc'))) {
    return 'cambio_piercing';
  }
  if (svc.includes('tatu') || det.includes('tatu')) return 'tatuaje';
  return 'piercing';
}

export function inferWorkKindFromAppointment(appt: Appointment): BookingWorkKind {
  return inferWorkKindFromServiceDetail(appt.serviceType, appt.detail);
}

/** Colocación piercing / tatuaje requieren contrato; limpieza y cambio de joya no. */
export function appointmentRequiresContract(appt: Appointment): boolean {
  const wk = inferWorkKindFromAppointment(appt);
  return wk !== 'limpieza_piercing' && wk !== 'cambio_piercing';
}

export function bookingWorkKindRequiresContract(kind: BookingWorkKind): boolean {
  return kind !== 'limpieza_piercing' && kind !== 'cambio_piercing';
}

export const MIN_BOOKING_DURATION_SLOTS = 1;
export const MAX_BOOKING_DURATION_SLOTS = 16;

const AGENDA_SLOTS_MARKER = /\s*\[agenda_slots:\d+\]\s*$/i;
const PENDING_RESCHEDULE_MARKER = /\[pendiente_reprogramar\]/i;

/** Cita marcada para reprogramar: sigue en su día hasta que le asignen otra fecha. */
export function hasPendingReschedule(detail: string | null | undefined): boolean {
  return PENDING_RESCHEDULE_MARKER.test(detail || '');
}

function appointmentDayStart(d: Date | null): number | null {
  if (!d) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function todayStart(): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

/**
 * Pendiente de reprogramar (naranja): marcaron "dejar pendiente" o el estado es
 * reprogramada en un día ya pasado sin fecha nueva. El naranja aplica el mismo día
 * en que se deja pendiente, no solo al día siguiente.
 */
export function isPendingRescheduleAppointment(appt: {
  status: string;
  detail?: string | null;
  appointmentDate: Date | null;
}): boolean {
  if (appt.status === 'cancelada' || appt.status === 'finalizada') return false;
  if (hasPendingReschedule(appt.detail)) return true;
  if (appt.status !== 'reprogramada') return false;
  const day = appointmentDayStart(appt.appointmentDate);
  if (day == null) return true;
  return day < todayStart();
}

/** Ya le asignaron nueva fecha (estado Reprogramada y ya no está en la lista pendiente). */
export function isMovedRescheduleAppointment(appt: {
  status: string;
  detail?: string | null;
  appointmentDate: Date | null;
}): boolean {
  if (appt.status !== 'reprogramada') return false;
  return !isPendingRescheduleAppointment(appt);
}

export function stripPendingRescheduleMarker(detail: string | null | undefined): string {
  return (detail || '')
    .replace(/\s*\[pendiente_reprogramar\]/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** Conserva `[agenda_slots:N]` al final y pone o quita la marca de pendiente. */
export function withPendingReschedule(
  detail: string | null | undefined,
  pending: boolean,
): string {
  const raw = detail || '';
  const slots = raw.match(AGENDA_SLOTS_MARKER);
  const suffix = slots?.[0]?.trim() ?? '';
  const baseRaw = slots ? raw.slice(0, slots.index) : raw;
  let base = stripPendingRescheduleMarker(baseRaw);
  if (pending) {
    base = base ? `${base} [pendiente_reprogramar]` : '[pendiente_reprogramar]';
  }
  return suffix ? `${base} ${suffix}`.trim() : base;
}

export function stripAgendaSlotsMarker(detail: string | null | undefined): string {
  return (detail || '').replace(AGENDA_SLOTS_MARKER, '').trim();
}

export function appendAgendaSlotsMarker(detail: string | null, slots: number): string {
  const n = Math.max(
    MIN_BOOKING_DURATION_SLOTS,
    Math.min(MAX_BOOKING_DURATION_SLOTS, Math.round(slots)),
  );
  const base = stripAgendaSlotsMarker(detail);
  return base ? `${base} [agenda_slots:${n}]` : `[agenda_slots:${n}]`;
}
