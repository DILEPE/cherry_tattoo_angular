import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { AppointmentDialogStore } from '../../appointment-dialog.store';
import { AppointmentsStore } from '../../appointments.store';
import { UiStore } from '../../../../store/ui.store';
import { AppButtonComponent } from '../../../../shared/ui/button/app-button.component';
import { AppSkeletonComponent } from '../../../../shared/ui/skeleton/app-skeleton.component';
import { CustomersApiService } from '../../services/customers-api.service';
import { AppointmentsApiService } from '../../services/appointments-api.service';
import { PanelStaffApiService } from '../../services/panel-staff-api.service';
import { CustomerSnapshot, PanelStaffOption } from '../../models/booking.model';
import { copToMiles, mapAppointment, milesToCop } from '../../models/appointment.mapper';
import {
  canCancelAppointment,
  canEditPiercingWorkValue,
  canManageSurveyWithoutContract,
  sellerQuoteFieldLocked,
  firmarContratoDisabled,
  firmarContratoLabel,
  montosLockedForAppointment,
  reprogramDisabledForRow,
} from '../../models/appointment-policy';
import {
  appointmentDetailPlainBody,
  rebuildDetailForPatch,
  splitDesignObsPlain,
} from '../../models/appointment-detail-text.mapper';
import {
  appointmentBlockEndSlot,
  combineAppointmentDatetime,
  durationSlotsFromStartEnd,
  endBlockSlotOptions,
  parseExistingAppointmentSlot,
  timeSlotOptions,
} from '../../models/appointment-slots';
import { durationSlotsForRow } from '../../models/agenda-slots.mapper';
import {
  appointmentRequiresContract,
  inferWorkKindFromAppointment,
  isPendingRescheduleAppointment,
  withPendingReschedule,
  workKindToAssigneeRole,
} from '../../models/booking.mapper';
import { resolveAppointmentPiercingPlacementLabel } from '../../models/piercing-type-catalog';
import { clientPillKind } from '../../models/calendar.mapper';
import { resolveAppointmentModalId } from '../appointment-modal.util';
import { Appointment } from '../../models/appointment.model';
import { AppointmentAbonosSectionComponent } from '../../components/appointment-abonos-section/appointment-abonos-section.component';
import { apiErrorMessage } from '../../../../core/services/api.service';
import { ToastService } from '../../../../shared/ui/toast/toast.service';
import { minTotalCopForWorkKind } from '../../models/booking.model';
import { AppStore } from '../../../../store/app.store';
import {
  canManageAppointmentAmounts,
  isSellerRole,
  isTechnicianRole,
  maySeeCustomerContact,
  mustScopeAppointmentsToOwnStore,
  panelUserStoreId,
  staffInUserStore,
} from '../../../../core/utils/panel-roles';
import { catchError, of, switchMap } from 'rxjs';

@Component({
  selector: 'app-appointment-focus-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    AppButtonComponent,
    AppSkeletonComponent,
    AppointmentAbonosSectionComponent,
  ],
  template: `
    <div class="ap-ficha-panel-root">
      @if (dlg.loading()) {
        <app-skeleton [rows]="8" />
      } @else if (dlg.error()) {
        <p class="form-field__error">{{ dlg.error() }}</p>
        <app-button variant="ghost" (clicked)="close()">Cerrar</app-button>
      } @else if (appt()) {
        @let a = appt()!;

        <section class="ap-ficha-split" aria-label="Cliente y horario">
          <div class="ap-ficha-split__col">
            <p class="ap-ficha-section-band">Cliente</p>
            <div class="ap-ficha-block ap-ficha-block--compact ap-ficha-block--client">
              <div class="ap-ficha-client-stack">
                <p class="ap-ficha-strong ap-ficha-strong--inline">
                  @let kind = clientPillKind(a);
                  @if (kind === 'new' || kind === 'returning') {
                    <span>{{ customerName() }}</span>
                  } @else {
                    <span class="cli-pill cli-pill-{{ kind }}">{{ customerName() }}</span>
                  }
                  @if (customer(); as c) {
                    <span class="ap-ficha-client-id">{{ c.documentType }} {{ c.documentNumber }}</span>
                  }
                </p>
                @if (canSeeContact()) {
                  <p class="ap-ficha-client-line">
                    @if (customer(); as c) {
                      <span>{{ c.phoneNumber || a.phone || '—' }}</span>
                      <span class="ap-ficha-client-line__sep" aria-hidden="true">·</span>
                      <span>{{ c.email || '—' }}</span>
                    } @else {
                      <span>{{ a.phone || '—' }}</span>
                    }
                  </p>
                }
              </div>
            </div>
          </div>

          <div class="ap-ficha-split__col">
            <p class="ap-ficha-section-band">Horario</p>
            <div class="ap-ficha-block ap-ficha-block--compact ap-ficha-block--schedule">
              <div class="ap-ficha-field-row">
                <label class="ap-ficha-field">
                  <span class="ap-ficha-label">Inicio</span>
                  <select
                    class="ap-ficha-control"
                    [ngModel]="startSlot()"
                    (ngModelChange)="onStartSlotChange($event)"
                    [disabled]="!scheduleEditable()"
                  >
                    @for (s of startSlotChoices(); track s) {
                      <option [value]="s">{{ formatScheduleDateTime(s) }}</option>
                    }
                  </select>
                </label>
                <label class="ap-ficha-field">
                  <span class="ap-ficha-label">Fin</span>
                  <select
                    class="ap-ficha-control"
                    [ngModel]="endSlot()"
                    (ngModelChange)="endSlot.set($event)"
                    [disabled]="!scheduleEditable()"
                  >
                    @for (s of endSlotChoices(); track s) {
                      <option [value]="s">{{ formatScheduleDateTime(s) }}</option>
                    }
                  </select>
                </label>
              </div>
              @if (!scheduleEditable() && scheduleLocked()) {
                <p class="ap-ficha-hint">
                  Horario bloqueado: no admite cambio desde aquí.
                </p>
              }
              @if (artistDirty() && scheduleEditable()) {
                <p class="ap-ficha-hint">
                  Cambiaste de artista: ajusta inicio y fin según disponibilidad.
                </p>
              }
            </div>
          </div>
        </section>

        <section class="ap-ficha-service" aria-label="Cita servicio">
          <div class="ap-ficha-section-band">
            <span>Cita · servicio</span>
          </div>
          <div class="ap-ficha-service__body">
            <div class="ap-ficha-field-row">
              <label class="ap-ficha-field">
                <span class="ap-ficha-label">Artista</span>
                @if (staffForAppt().length) {
                  <select
                    class="ap-ficha-control"
                    [ngModel]="selectedArtistId()"
                    (ngModelChange)="onArtistChange($event)"
                    [disabled]="artistLocked()"
                  >
                    @for (s of staffForAppt(); track s.id) {
                      <option [ngValue]="s.id">{{ s.label }}</option>
                    }
                  </select>
                } @else {
                  <input class="ap-ficha-control" type="text" [value]="a.assignedLabel" disabled />
                }
              </label>
              <div class="ap-ficha-valor-block">
                <label class="ap-ficha-field">
                  <span class="ap-ficha-label">Valor del trabajo</span>
                  <input
                    class="ap-ficha-control"
                    type="number"
                    min="0"
                    step="1"
                    [ngModel]="totalValue()"
                    (ngModelChange)="totalValue.set(+$event || 0)"
                    [disabled]="valorLocked()"
                  />
                </label>
                @if (piercingServiceHint()) {
                  <p class="ap-ficha-quote-hint">
                    En piercing este valor es el del servicio (sin la joya). Ajústalo para que el
                    cierre del artista coincida con lo entregado.
                  </p>
                }
                <div class="ap-ficha-split-mini">
                  <label class="ap-ficha-field">
                    <span class="ap-ficha-label">Valor transferencia</span>
                    <input
                      class="ap-ficha-control"
                      type="number"
                      min="0"
                      step="1"
                      [ngModel]="quotedTransfer()"
                      (ngModelChange)="quotedTransfer.set(+$event || 0)"
                      [disabled]="quotedTransferLocked()"
                    />
                  </label>
                  <label class="ap-ficha-field">
                    <span class="ap-ficha-label">Valor efectivo</span>
                    <input
                      class="ap-ficha-control"
                      type="number"
                      min="0"
                      step="1"
                      [ngModel]="quotedCash()"
                      (ngModelChange)="quotedCash.set(+$event || 0)"
                      [disabled]="quotedCashLocked()"
                    />
                  </label>
                </div>
                <p class="ap-ficha-quote-hint">
                  Cotización: no suma ni resta abonos ni el saldo. El vendedor no puede
                  cambiarlos una vez guardados.
                </p>
                <p class="ap-ficha-restante">Quedan {{ copToMiles(remainingAfterAbono()) }}</p>
              </div>
            </div>
            @if (piercingPlacementLabel(); as placement) {
              <p class="ap-ficha-placement">
                <span class="ap-ficha-label">Tipo de colocación:</span>
                <span class="ap-ficha-placement__value">{{ placement }}</span>
              </p>
            }
            <div class="ap-ficha-field-row ap-ficha-field-row--textareas">
              <label class="ap-ficha-field">
                <span class="ap-ficha-label">Descripción del diseño</span>
                <textarea
                  class="ap-ficha-control"
                  rows="6"
                  [ngModel]="designText()"
                  (ngModelChange)="designText.set($event)"
                  [disabled]="!canEditNotes()"
                ></textarea>
              </label>
              <label class="ap-ficha-field">
                <span class="ap-ficha-label">Observaciones</span>
                <textarea
                  class="ap-ficha-control"
                  rows="6"
                  [ngModel]="obsText()"
                  (ngModelChange)="obsText.set($event)"
                  [disabled]="!canEditNotes()"
                ></textarea>
              </label>
            </div>
          </div>
          @if (canManageFicha()) {
            <div class="ap-ficha-service__footer">
              <label class="ap-ficha-check">
                <input
                  type="checkbox"
                  [ngModel]="isPriority()"
                  (ngModelChange)="isPriority.set($event)"
                  [disabled]="montosLocked()"
                />
                Cita prioritaria
              </label>
              <div class="ap-ficha-service__footer-actions">
                <app-button
                  variant="ghost"
                  [loading]="pendingSaving()"
                  [disabled]="reprogramDisabled() || pendingSaving()"
                  (clicked)="openReschedule()"
                >
                  Reprogramar
                </app-button>
                <app-button variant="ghost" [disabled]="!canCancel()" (clicked)="openCancel()">
                  Cancelar
                </app-button>
              </div>
            </div>
            @if (rescheduleChoiceOpen()) {
              <div class="ap-ficha-reprogram-choice" role="group" aria-label="Opciones de reprogramación">
                <p class="ap-ficha-reprogram-choice__text">
                  ¿Desea dejar la cita <strong>pendiente</strong> o
                  <strong>asignarle una fecha ahora</strong>?
                </p>
                <div class="ap-ficha-reprogram-choice__actions">
                  <app-button
                    variant="ghost"
                    [loading]="pendingSaving()"
                    [disabled]="pendingSaving()"
                    (clicked)="markPendingReschedule()"
                  >
                    Dejar pendiente
                  </app-button>
                  <app-button
                    variant="primary"
                    [disabled]="pendingSaving()"
                    (clicked)="assignRescheduleDate()"
                  >
                    Asignar fecha ahora
                  </app-button>
                  <app-button
                    variant="ghost"
                    [disabled]="pendingSaving()"
                    (clicked)="cancelRescheduleChoice()"
                  >
                    Cancelar
                  </app-button>
                </div>
              </div>
            }
          }
        </section>

        <app-appointment-abonos-section
          [montosLocked]="montosLocked()"
          [remainingCop]="remainingAfterAbono()"
        />

        @if (a.contractPendingArtistSignature) {
          <p class="cal-overflow-fire-pending appt-detail-fire">Firma profesional pendiente</p>
        }

        <div class="ap-ficha-actions">
          @if (canManageFicha() || canSavePiercingValor()) {
            <app-button variant="primary" [loading]="saving()" (clicked)="saveChanges()">
              Guardar cambios
            </app-button>
            @if (canManageSurvey()) {
              <app-button variant="ghost" (clicked)="onGestionarEncuesta()">
                Encuesta
              </app-button>
            }
          } @else if (isTechnician()) {
            @if (requiresContract() && a.hasSignedContract) {
              <app-button variant="ghost" [disabled]="firmarDisabled()" (clicked)="onFirmarContrato()">
                {{ firmarLabel() }}
              </app-button>
            }
            @if (canManageSurvey()) {
              <app-button variant="ghost" (clicked)="onGestionarEncuesta()">
                Encuesta
              </app-button>
            }
          }
          <app-button variant="ghost" (clicked)="close()">Cerrar</app-button>
        </div>
      } @else {
        <app-button variant="ghost" (clicked)="close()">Cerrar</app-button>
      }
    </div>
  `,
})
export class AppointmentFocusDialogComponent {
  protected readonly dlg = inject(AppointmentDialogStore);
  private readonly ui = inject(UiStore);
  private readonly apptStore = inject(AppointmentsStore);
  private readonly appStore = inject(AppStore);
  private readonly customersApi = inject(CustomersApiService);
  private readonly api = inject(AppointmentsApiService);
  private readonly staffApi = inject(PanelStaffApiService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly abonosSection = viewChild(AppointmentAbonosSectionComponent);

  protected readonly clientPillKind = (a: Appointment) =>
    clientPillKind(a, this.apptStore.clientHistoryCounts());

  readonly slotOptions = timeSlotOptions();

  readonly customer = signal<CustomerSnapshot | null>(null);
  readonly staffList = signal<PanelStaffOption[]>([]);
  readonly startSlot = signal('09:00');
  readonly endSlot = signal('09:30');
  readonly appointmentDay = signal<Date>(new Date());
  readonly selectedArtistId = signal(0);
  readonly designText = signal('');
  readonly obsText = signal('');
  readonly totalValue = signal(0);
  readonly quotedTransfer = signal(0);
  readonly quotedCash = signal(0);
  readonly isPriority = signal(false);
  readonly saving = signal(false);
  readonly pendingSaving = signal(false);
  /** Pregunta al pulsar Reprogramar: pendiente (naranja) o asignar fecha ya. */
  readonly rescheduleChoiceOpen = signal(false);
  private readonly fetchedPiercingLabels = signal<Record<number, string>>({});

  private seededForId: number | null = null;
  private baseTotal = 0;
  private baseQuotedTransfer = 0;
  private baseQuotedCash = 0;
  private basePriority = false;
  private baseDesign = '';
  private baseObs = '';
  private baseStart = '09:00';
  private baseEnd = '09:30';
  private baseArtistId = 0;

  readonly appt = this.dlg.appointment;

  readonly piercingPlacementLabel = computed(() => {
    const a = this.appt();
    if (!a || inferWorkKindFromAppointment(a) !== 'piercing') return null;
    const merged = {
      ...this.apptStore.piercingTypeLabels(),
      ...this.fetchedPiercingLabels(),
    };
    return resolveAppointmentPiercingPlacementLabel(a, merged);
  });

  readonly isTechnician = computed(() =>
    isTechnicianRole(this.appStore.user()?.role ?? ''),
  );

  /** Vendedor no ve correo ni celular en la ficha. */
  readonly canSeeContact = computed(() =>
    maySeeCustomerContact(this.appStore.user()?.role ?? ''),
  );

  /** Edición de ficha/montos (admin/vendedor y estado editable). */
  readonly canManageFicha = computed(() => {
    const a = this.appt();
    if (!a) return false;
    const role = this.appStore.user()?.role ?? '';
    if (!canManageAppointmentAmounts(role)) return false;
    return !montosLockedForAppointment(a);
  });

  readonly montosLocked = computed(() => {
    const a = this.appt();
    if (!a) return true;
    return montosLockedForAppointment(a, this.appStore.user()?.role ?? '');
  });

  readonly hasVerifiedPayment = computed(() =>
    this.dlg.payments().some((p) => p.isVerified),
  );

  /**
   * Valor del trabajo: el vendedor lo pone al agendar. En tatuaje, después de un abono
   * verificado queda fijo. En piercing admin/vendedor pueden ajustarlo para el cierre
   * aunque la cita ya esté firmada o finalizada (servicio vs joya).
   */
  readonly valorLocked = computed(() => {
    const a = this.appt();
    const role = this.appStore.user()?.role ?? '';
    if (a && canEditPiercingWorkValue(a, role)) return false;
    if (this.montosLocked()) return true;
    if (this.hasVerifiedPayment()) return true;
    return isSellerRole(role);
  });

  readonly piercingServiceHint = computed(() => {
    const a = this.appt();
    return !!a && inferWorkKindFromAppointment(a) === 'piercing';
  });

  readonly canSavePiercingValor = computed(() => {
    const a = this.appt();
    if (!a) return false;
    return canEditPiercingWorkValue(a, this.appStore.user()?.role ?? '');
  });

  readonly quotedTransferLocked = computed(() => {
    const a = this.appt();
    if (!a || this.montosLocked()) return true;
    return sellerQuoteFieldLocked(
      a.financials.quotedTransfer,
      this.appStore.user()?.role ?? '',
    );
  });

  readonly quotedCashLocked = computed(() => {
    const a = this.appt();
    if (!a || this.montosLocked()) return true;
    return sellerQuoteFieldLocked(a.financials.quotedCash, this.appStore.user()?.role ?? '');
  });

  /** Descripción y observaciones se pueden editar; no se bloquean con el abono. */
  readonly canEditNotes = computed(() => this.canManageFicha());

  readonly remainingAfterAbono = computed(() => {
    const a = this.appt();
    if (!a) return 0;
    const tot = this.valorLocked() ? a.financials.total : milesToCop(this.totalValue());
    return Math.max(Math.round((tot - a.financials.deposit) * 100) / 100, 0);
  });

  protected readonly copToMiles = copToMiles;

  readonly artistLocked = computed(() => {
    const a = this.appt();
    return !a || a.hasSignedContract || this.montosLocked();
  });

  readonly artistDirty = computed(() => {
    const cur = this.selectedArtistId();
    return cur > 0 && cur !== this.baseArtistId;
  });

  readonly scheduleLocked = computed(() => {
    const a = this.appt();
    if (!a) return true;
    return reprogramDisabledForRow(a);
  });

  /** Horario editable si la cita lo permite o si cambió el artista. */
  readonly scheduleEditable = computed(() => {
    if (this.montosLocked()) return false;
    if (this.artistDirty()) return true;
    return !this.scheduleLocked();
  });

  readonly durationSlotsCount = computed(() =>
    durationSlotsFromStartEnd(this.startSlot(), this.endSlot(), this.slotOptions),
  );

  readonly startSlotChoices = computed(() => {
    const current = this.startSlot();
    if (!this.scheduleEditable()) {
      return current ? [current] : this.slotOptions;
    }
    if (current && !this.slotOptions.includes(current)) {
      return [current, ...this.slotOptions];
    }
    return this.slotOptions;
  });

  readonly endSlotChoices = computed(() => {
    if (!this.scheduleEditable()) {
      return [this.endSlot()];
    }
    return endBlockSlotOptions(this.startSlot(), this.slotOptions);
  });

  readonly staffForAppt = computed(() => {
    const a = this.appt();
    if (!a) return [];
    const role = workKindToAssigneeRole(inferWorkKindFromAppointment(a));
    let filtered = this.staffList().filter((s) => s.role === role);
    const lockStore = mustScopeAppointmentsToOwnStore(this.appStore.user()?.role ?? '');
    if (lockStore) {
      filtered = staffInUserStore(filtered, panelUserStoreId(this.appStore.user()));
    }
    const list = filtered.length || lockStore ? [...filtered] : [...this.staffList()];
    const curId = this.selectedArtistId() || a.assignedPanelUserId || 0;
    if (curId > 0 && !list.some((s) => s.id === curId)) {
      list.unshift({
        id: curId,
        username: '',
        firstName: '',
        lastName: '',
        role: role,
        label: a.assignedLabel || `#${curId}`,
        storeId: a.assignedStoreId ?? null,
      });
    }
    return list;
  });

  readonly customerName = computed(() => {
    const c = this.customer();
    const a = this.appt();
    if (c) return `${c.firstName} ${c.lastName}`.trim() || a?.customerName || '—';
    return a?.customerName ?? '—';
  });

  readonly reprogramDisabled = computed(() => {
    const a = this.appt();
    return !a || reprogramDisabledForRow(a);
  });

  readonly canCancel = computed(() => {
    const a = this.appt();
    return a ? canCancelAppointment(a) : false;
  });

  readonly firmarDisabled = computed(() => {
    const a = this.appt();
    return !a || firmarContratoDisabled(a, this.dlg.payments());
  });

  readonly requiresContract = computed(() => {
    const a = this.appt();
    return !!a && appointmentRequiresContract(a);
  });

  readonly canManageSurvey = computed(() => {
    const a = this.appt();
    return !!a && canManageSurveyWithoutContract(a);
  });

  readonly firmarLabel = computed(() => {
    const a = this.appt();
    return a ? firmarContratoLabel(a) : 'Firmar contrato';
  });

  private readonly _load = effect(() => {
    const id = resolveAppointmentModalId(this.ui);
    if (id <= 0 || this.ui.activeModal()?.id !== 'appointment-focus') return;
    const cached = this.apptStore.filteredItems().find((x) => x.id === id);
    if (cached) this.dlg.patchAppointmentLocal(cached);
    this.dlg.loadAppointment(id);
    this.dlg.loadPayments(id);
    this.dlg.loadReceipts(id);
    this.staffApi.listAssignable().subscribe((list) => this.staffList.set(list));
  });

  private readonly _loadPiercingType = effect(() => {
    const a = this.appt();
    if (this.ui.activeModal()?.id !== 'appointment-focus' || !a || a.id <= 0) return;
    if (inferWorkKindFromAppointment(a) !== 'piercing') {
      this.fetchedPiercingLabels.set({});
      return;
    }
    const fromStore = this.apptStore.piercingTypeLabels()[a.id];
    if (fromStore?.trim()) return;
    const id = a.id;
    this.api
      .getWorkPerformedLabels([id])
      .pipe(catchError(() => of({} as Record<number, string>)))
      .subscribe((labels) => {
        if (this.appt()?.id !== id) return;
        this.fetchedPiercingLabels.set(labels);
      });
  });

  private readonly _syncForm = effect(() => {
    const a = this.appt();
    if (!a || this.ui.activeModal()?.id !== 'appointment-focus') return;
    if (this.seededForId === a.id) {
      const miles = copToMiles(a.financials.total);
      if (miles !== this.baseTotal) {
        if (this.totalValue() < miles) this.totalValue.set(miles);
        this.baseTotal = miles;
      }
      return;
    }

    this.seededForId = a.id;
    this.rescheduleChoiceOpen.set(false);

    const plain = appointmentDetailPlainBody(a.detail);
    const { design, observations } = splitDesignObsPlain(plain);
    this.designText.set(design);
    this.obsText.set(observations);
    this.baseDesign = design;
    this.baseObs = observations;

    this.totalValue.set(copToMiles(a.financials.total));
    this.baseTotal = copToMiles(a.financials.total);
    this.quotedTransfer.set(copToMiles(a.financials.quotedTransfer));
    this.quotedCash.set(copToMiles(a.financials.quotedCash));
    this.baseQuotedTransfer = copToMiles(a.financials.quotedTransfer);
    this.baseQuotedCash = copToMiles(a.financials.quotedCash);
    this.isPriority.set(a.isPriority);
    this.basePriority = a.isPriority;

    const dur = durationSlotsForRow(a);
    const { slot, date } = parseExistingAppointmentSlot(
      a.appointmentDateRaw ?? a.appointmentDate,
    );
    this.appointmentDay.set(date);
    this.startSlot.set(slot);
    const end = appointmentBlockEndSlot(slot, dur, this.slotOptions);
    this.endSlot.set(end);
    this.baseStart = slot;
    this.baseEnd = end;

    const aid = a.assignedPanelUserId ?? 0;
    this.selectedArtistId.set(aid);
    this.baseArtistId = aid;

    const cid = a.customerId;
    if (cid != null && cid > 0) {
      this.customersApi.getSnapshotById(cid).subscribe((c) => this.customer.set(c));
    } else {
      this.customer.set(null);
    }
  });

  onArtistChange(artistId: number): void {
    this.selectedArtistId.set(Number(artistId) || 0);
    if (this.artistDirty()) {
      this.adjustScheduleForArtist();
    }
  }

  onStartSlotChange(hm: string): void {
    this.startSlot.set(hm);
    const ends = endBlockSlotOptions(hm, this.slotOptions);
    if (!ends.includes(this.endSlot())) {
      const prevDur = durationSlotsFromStartEnd(this.baseStart, this.baseEnd, this.slotOptions);
      const preferred = appointmentBlockEndSlot(hm, prevDur, this.slotOptions);
      this.endSlot.set(
        ends.includes(preferred) ? preferred : (ends[0] ?? preferred),
      );
    }
  }

  private adjustScheduleForArtist(): void {
    const ends = endBlockSlotOptions(this.startSlot(), this.slotOptions);
    if (ends.length && !ends.includes(this.endSlot())) {
      this.endSlot.set(ends[0]);
    }
  }

  /** Etiqueta de opción: DD-MM-YYYY HH:MM */
  formatScheduleDateTime(hm: string): string {
    const day = this.appointmentDay();
    if (!day || Number.isNaN(day.getTime())) return hm || '—';
    const dd = String(day.getDate()).padStart(2, '0');
    const mm = String(day.getMonth() + 1).padStart(2, '0');
    const yyyy = day.getFullYear();
    const time = (hm || '').trim() || '—';
    return `${dd}-${mm}-${yyyy} ${time}`;
  }

  formatAppointmentDay(day: Date): string {
    if (!day || Number.isNaN(day.getTime())) return '—';
    const dd = String(day.getDate()).padStart(2, '0');
    const mm = String(day.getMonth() + 1).padStart(2, '0');
    const yyyy = day.getFullYear();
    return `${dd}-${mm}-${yyyy}`;
  }

  saveChanges(): void {
    const a = this.appt();
    if (!a) return;
    const piercingValorOnly = this.montosLocked() && this.canSavePiercingValor();
    if (this.montosLocked() && !piercingValorOnly) return;

    const abonos = this.abonosSection();
    const payDirty = piercingValorOnly ? false : (abonos?.hasUnsavedPaymentEdit() ?? false);
    const payBlocker = piercingValorOnly ? null : (abonos?.paymentEditBlocker() ?? null);
    if (payBlocker) {
      this.toast.warn(payBlocker);
      return;
    }

    const tot = this.valorLocked() ? a.financials.total : milesToCop(this.totalValue());
    const dep = a.financials.deposit;
    const credit = a.financials.credit;
    const dur = this.durationSlotsCount();

    const totDirty = !this.valorLocked() && this.totalValue() !== this.baseTotal;
    const quotesDirty =
      !piercingValorOnly &&
      (this.quotedTransfer() !== this.baseQuotedTransfer ||
        this.quotedCash() !== this.baseQuotedCash);
    const schedDirty =
      !piercingValorOnly &&
      this.scheduleEditable() &&
      (this.startSlot() !== this.baseStart ||
        this.endSlot() !== this.baseEnd ||
        dur !== durationSlotsFromStartEnd(this.baseStart, this.baseEnd, this.slotOptions));
    const textDirty =
      this.designText() !== this.baseDesign || this.obsText() !== this.baseObs;
    const artDirty = this.artistDirty();
    const prioDirty = this.isPriority() !== this.basePriority;
    const fichaDirty =
      totDirty || quotesDirty || schedDirty || textDirty || artDirty || prioDirty;

    if (!fichaDirty && !payDirty) {
      this.toast.info('No hay cambios que guardar.');
      return;
    }

    if (totDirty) {
      const minCop = minTotalCopForWorkKind(inferWorkKindFromAppointment(a));
      if (tot < minCop) {
        this.toast.warn(
          `El valor total mínimo es COP $${minCop.toLocaleString('es-CO')}.`,
        );
        return;
      }
    }
    if (totDirty && dep > tot + 0.01 && inferWorkKindFromAppointment(a) !== 'piercing') {
      this.toast.warn('El valor total no puede ser menor que lo ya abonado.');
      return;
    }

    const detailFull = rebuildDetailForPatch(
      a,
      this.designText(),
      this.obsText(),
      schedDirty ? dur : undefined,
    );
    const detailMetaOnly = !schedDirty && textDirty ? detailFull : null;

    this.saving.set(true);

    const pending = Math.max(Math.round((tot - dep - credit) * 100) / 100, 0);

    const savePayment$ = abonos?.commitPaymentEdit$() ?? of(false);

    const saveFinancials$ =
      totDirty || quotesDirty
        ? this.api.patchFinancials(
            a.id,
            tot,
            dep,
            pending,
            milesToCop(this.quotedTransfer()),
            milesToCop(this.quotedCash()),
          )
        : of(null);

    savePayment$
      .pipe(
        switchMap(() => saveFinancials$),
        switchMap(() => {
          if (!schedDirty) return of(null);
          const dt = combineAppointmentDatetime(this.appointmentDay(), this.startSlot());
          return this.api.patchReschedule(a.id, dt, detailFull);
        }),
        switchMap(() => {
          const metaNeed = artDirty || prioDirty || detailMetaOnly != null;
          if (!metaNeed) return of(null);
          return this.api.patchMeta(a.id, {
            assignedPanelUserId: artDirty ? this.selectedArtistId() : undefined,
            isPriority: this.isPriority(),
            detail: detailMetaOnly,
          });
        }),
      )
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.toast.success('Cambios guardados en la cita.');
          this.seededForId = null;
          this.reloadAppointment(a.id);
        },
        error: (err) => {
          this.saving.set(false);
          this.toast.error(err instanceof Error ? err.message : apiErrorMessage(err));
        },
      });
  }

  openReschedule(): void {
    const a = this.appt();
    if (!a || this.reprogramDisabled()) return;
    // Ya está pendiente: al volver a entrar solo se asigna fecha (pasa a tinte reprogramada).
    if (isPendingRescheduleAppointment(a)) {
      this.assignRescheduleDate();
      return;
    }
    this.rescheduleChoiceOpen.set(true);
  }

  cancelRescheduleChoice(): void {
    this.rescheduleChoiceOpen.set(false);
  }

  markPendingReschedule(): void {
    const a = this.appt();
    if (!a || this.pendingSaving()) return;
    if (a.status === 'cancelada' || a.status === 'finalizada') return;
    const detail = withPendingReschedule(a.detail, true);
    this.pendingSaving.set(true);
    this.api.patchMeta(a.id, { isPriority: a.isPriority, detail }).subscribe({
      next: () => {
        this.pendingSaving.set(false);
        this.rescheduleChoiceOpen.set(false);
        this.toast.success('Cita pendiente por reprogramar');
        this.reloadAppointment(a.id);
      },
      error: (err) => {
        this.pendingSaving.set(false);
        this.toast.error(err instanceof Error ? err.message : apiErrorMessage(err));
      },
    });
  }

  assignRescheduleDate(): void {
    const a = this.appt();
    if (!a) return;
    this.rescheduleChoiceOpen.set(false);
    this.ui.openModal('appointment-reschedule', { appointmentId: a.id });
  }

  openCancel(): void {
    const a = this.appt();
    if (!a) return;
    this.ui.openModal('appointment-cancel', { appointmentId: a.id });
  }

  onFirmarContrato(): void {
    const a = this.appt();
    if (!a || !appointmentRequiresContract(a)) {
      this.toast.info('Esta cita (limpieza o cambio) no requiere firma de contrato.');
      return;
    }
    const artistOnly = a.hasSignedContract && a.contractPendingArtistSignature;
    void this.router.navigate(['/citas', 'firmar', a.id], {
      queryParams: artistOnly ? { artistOnly: '1' } : {},
    });
    this.close();
  }

  onGestionarEncuesta(): void {
    const a = this.appt();
    if (!a || !canManageSurveyWithoutContract(a)) return;
    void this.router.navigate(['/citas', 'firmar', a.id], {
      queryParams: { surveyOnly: '1' },
    });
    this.close();
  }

  private reloadAppointment(id: number): void {
    this.api.get(id).subscribe({
      next: (row) => {
        const appt = mapAppointment(row);
        this.dlg.patchAppointmentLocal(appt);
        this.apptStore.mergeAppointment(row);
        this.apptStore.invalidate();
      },
    });
  }

  close(): void {
    this.ui.closeModal();
    this.dlg.reset();
    this.customer.set(null);
    this.seededForId = null;
  }
}
