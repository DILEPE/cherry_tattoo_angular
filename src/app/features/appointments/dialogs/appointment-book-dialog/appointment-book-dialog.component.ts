import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  bookingAmountsValidator,
  documentNumberValidator,
  minCopAmountValidator,
  mobilePhoneCo10Validator,
  phoneDigits,
  trimRequiredValidator,
} from '../../../../shared/forms/form-validators';
import { BOOKING_FIELD_LABELS } from '../../../../shared/forms/form-field-labels';
import {
  collectFormValidationIssues,
  formatValidationSummaryLines,
  validateFormBeforeSubmit,
} from '../../../../shared/forms/form-submit.util';
import { FormValidationSummaryComponent } from '../../../../shared/forms/form-validation-summary/form-validation-summary.component';
import { FormShowErrorsDirective } from '../../../../shared/forms/form-show-errors.directive';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { AppointmentsStore } from '../../appointments.store';
import { AppStore } from '../../../../store/app.store';
import { ModalState, UiStore } from '../../../../store/ui.store';
import { AppButtonComponent } from '../../../../shared/ui/button/app-button.component';
import { AppFormFieldComponent } from '../../../../shared/ui/form-field/app-form-field.component';
import { AppointmentsApiService } from '../../services/appointments-api.service';
import { CustomersApiService } from '../../services/customers-api.service';
import { PanelStaffApiService } from '../../services/panel-staff-api.service';
import { ToastService } from '../../../../shared/ui/toast/toast.service';
import { ErrorService } from '../../../../core/services/error.service';
import {
  mustScopeAppointmentsToOwnStore,
  panelUserStoreId,
  staffInUserStore,
} from '../../../../core/utils/panel-roles';
import {
  BOOKING_WORK_KIND_META,
  BOOKING_WORK_KIND_ORDER,
  BookingWorkKind,
  CUSTOMER_BIRTH_PENDING_ISO,
  CustomerSnapshot,
  PanelStaffOption,
} from '../../models/booking.model';
import {
  appendAgendaSlotsMarker,
  bookingWorkKindRequiresContract,
  serviceAndDetailForWorkKind,
  assigneeRoleNoun,
  workKindToAssigneeRole,
} from '../../models/booking.mapper';
import {
  appointmentBlockEndSlot,
  combineAppointmentDatetime,
  durationSlotsFromStartEnd,
  endBlockSlotOptions,
  timeSlotOptions,
} from '../../models/appointment-slots';
import { milesToCop } from '../../models/appointment.mapper';
import { mergeDesignObsPlain } from '../../models/appointment-detail-text.mapper';
import { toDocType } from '../../../customers/models/customer.mapper';
import { BookAppointmentModalData } from '../../models/appointment-modal.model';
import { appointmentRowDate } from '../../models/calendar.mapper';

function todayIsoDate(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

@Component({
  selector: 'app-appointment-book-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    AppButtonComponent,
    AppFormFieldComponent,
    FormValidationSummaryComponent,
    FormShowErrorsDirective,
  ],
  template: `
    @if (pickedDateLabel()) {
      <p class="appt-dialog-caption">
        <strong>Fecha de la cita:</strong> {{ pickedDateLabel() }}
        @if (isExpress()) {
          (cita express)
        } @else {
          (elegida en el calendario)
        }
      </p>
    }
    <form class="appt-book-form" [formGroup]="form" appFormShowErrors (ngSubmit)="onSubmit()" novalidate>
      <app-form-validation-summary [messages]="validationSummary()" />
      <section class="appt-book-section">
        <h4 class="appt-dialog-subtitle">Identificación del cliente</h4>
        <div class="appt-book-row appt-book-row--doc-verify">
          <app-form-field label="Tipo de documento" [control]="form.controls.docType">
            <select formControlName="docType">
              <option value="CC">CC — Cédula</option>
              <option value="TI">TI — Tarjeta de identidad</option>
              <option value="CE">CE — Extranjería</option>
              <option value="PAS">PAS — Pasaporte</option>
            </select>
          </app-form-field>
          <app-form-field label="Número de documento" [control]="form.controls.docNumber">
            <input formControlName="docNumber" autocomplete="off" />
          </app-form-field>
          <div class="appt-book-row__action">
            <app-button
              type="button"
              variant="ghost"
              [loading]="verifyLoading()"
              (clicked)="verifyDocument()"
            >
              Verificar identificación
            </app-button>
          </div>
        </div>
        @if (verifyMessage()) {
          <p [class]="verifyLevelClass()">{{ verifyMessage() }}</p>
        }
      </section>
      <div class="appt-book-row">
        <app-form-field label="Nombre" [control]="form.controls.firstName">
          <input formControlName="firstName" />
        </app-form-field>
        <app-form-field label="Apellido" [control]="form.controls.lastName">
          <input formControlName="lastName" />
        </app-form-field>
      </div>
      <div class="appt-book-row">
        <app-form-field label="Celular" [control]="form.controls.phone">
          <input
            formControlName="phone"
            placeholder="3001234567"
            inputmode="tel"
            autocomplete="tel"
          />
        </app-form-field>
        <app-form-field label="Correo" [control]="form.controls.email">
          <input type="text" formControlName="email" autocomplete="off" />
        </app-form-field>
      </div>

      <div class="appt-book-row">
        <app-form-field label="Tipo de trabajo" [control]="form.controls.workKind">
          <select formControlName="workKind">
            @for (wk of workKinds(); track wk) {
              <option [value]="wk">{{ workKindLabel(wk) }}</option>
            }
          </select>
        </app-form-field>
        @if (!lockedToSelf()) {
          <app-form-field [label]="staffFieldLabel()" [control]="form.controls.staffId">
            <select formControlName="staffId">
              @for (s of staffForRole(); track s.id) {
                <option [ngValue]="s.id">{{ s.label }}</option>
              }
            </select>
          </app-form-field>
          @if (!staffForRole().length) {
            <p class="form-field__error">
              No hay {{ assigneeRoleLabel() }} activo para asignar. Revisa usuarios del panel.
            </p>
          }
        } @else {
          <p class="appt-dialog-caption">La cita quedará asignada a tu usuario del panel.</p>
        }
      </div>

      @if (isExpress()) {
        <app-form-field label="Fecha de la cita" [control]="form.controls.appointmentDate">
          <input type="date" formControlName="appointmentDate" />
        </app-form-field>
      }

      <div class="appt-book-row">
        <app-form-field label="Hora de inicio" [control]="form.controls.startSlot">
          <select formControlName="startSlot">
            @for (sl of startSlotChoices(); track sl) {
              <option [value]="sl">{{ sl }}</option>
            }
          </select>
        </app-form-field>
        <app-form-field label="Hora de fin" [control]="form.controls.endSlot">
          <select formControlName="endSlot">
            @for (sl of endSlotChoices(); track sl) {
              <option [value]="sl">{{ sl }}</option>
            }
          </select>
        </app-form-field>
      </div>

      <app-form-field label="Descripción del diseño (opcional)" [control]="form.controls.design">
        <textarea formControlName="design" rows="2"></textarea>
      </app-form-field>
      <app-form-field label="Notas u observaciones (opcional)" [control]="form.controls.observations">
        <textarea formControlName="observations" rows="2"></textarea>
      </app-form-field>

      <div class="appt-book-row">
        <app-form-field
          [label]="isExpress() ? 'Valor total' : 'Valor del trabajo'"
          [control]="form.controls.total"
        >
          <input type="number" formControlName="total" step="1" min="0" />
        </app-form-field>
        @if (showAbonoField()) {
          <app-form-field label="Valor del abono" [control]="form.controls.deposit">
            <input type="number" formControlName="deposit" step="1" min="0" />
          </app-form-field>
        }
      </div>
      <div class="appt-book-row">
        <app-form-field label="Valor transferencia" [control]="form.controls.transferAmount">
          <input type="number" formControlName="transferAmount" step="1" min="0" />
        </app-form-field>
        <app-form-field label="Valor efectivo" [control]="form.controls.cashAmount">
          <input type="number" formControlName="cashAmount" step="1" min="0" />
        </app-form-field>
      </div>

      <label class="appt-book-priority">
        <input type="checkbox" formControlName="isPriority" />
        Cita prioritaria
      </label>

      <div class="appt-dialog-actions">
        <app-button type="submit" variant="primary" [loading]="saving()" [disabled]="!docVerified()">
          {{ isExpress() ? 'Crear cita e ir a firma' : 'Crear cita' }}
        </app-button>
        <app-button variant="ghost" type="button" (clicked)="close()">Cancelar</app-button>
      </div>
    </form>
  `,
})
export class AppointmentBookDialogComponent {
  private readonly fb = inject(FormBuilder);
  private readonly ui = inject(UiStore);
  private readonly apptStore = inject(AppointmentsStore);
  private readonly appStore = inject(AppStore);
  private readonly api = inject(AppointmentsApiService);
  private readonly customersApi = inject(CustomersApiService);
  private readonly staffApi = inject(PanelStaffApiService);
  private readonly toast = inject(ToastService);
  private readonly errors = inject(ErrorService);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);

  readonly slotOptions = timeSlotOptions();

  readonly staffList = signal<PanelStaffOption[]>([]);
  readonly docVerified = signal(false);
  readonly verifiedDoc = signal('');
  readonly customerId = signal<number | null>(null);
  readonly customerSnapshot = signal<CustomerSnapshot | null>(null);
  readonly needNewCustomer = signal(false);
  readonly verifyMessage = signal('');
  readonly verifyLevel = signal<'success' | 'warning' | 'error' | ''>('');
  readonly saving = signal(false);
  readonly verifyLoading = signal(false);
  readonly validationSummary = signal<string[]>([]);
  private readonly formShowErrors = viewChild(FormShowErrorsDirective);
  /** Invalida computed que dependen de valores del formulario reactivo. */
  private readonly formRevision = signal(0);
  /** Evita resetear el formulario en cada tecla (effect no debe re-ejecutar reset). */
  private bookingModalSession: ModalState | null = null;

  readonly form = this.fb.nonNullable.group(
    {
      docType: ['CC'],
      docNumber: ['', documentNumberValidator()],
      firstName: ['', trimRequiredValidator()],
      lastName: ['', trimRequiredValidator()],
      phone: ['', mobilePhoneCo10Validator()],
      email: [''],
      workKind: ['piercing' as BookingWorkKind],
      staffId: [0, Validators.min(1)],
      appointmentDate: [todayIsoDate(), Validators.required],
      startSlot: ['09:00', Validators.required],
      endSlot: ['10:00', Validators.required],
      design: [''],
      observations: [''],
      total: [0, minCopAmountValidator(0)],
      deposit: [0, Validators.min(0)],
      transferAmount: [0, Validators.min(0)],
      cashAmount: [0, Validators.min(0)],
      isPriority: [false],
    },
    { validators: [bookingAmountsValidator()] },
  );

  readonly pickedDate = computed(() => {
    const data = this.ui.activeModal()?.data as BookAppointmentModalData | undefined;
    return data?.pickedDate ?? '';
  });

  readonly pickedDateLabel = computed(() => {
    this.formRevision();
    const raw = this.isExpress()
      ? this.form.controls.appointmentDate.value || this.pickedDate()
      : this.pickedDate();
    if (!raw) return '';
    const d = appointmentRowDate(raw);
    if (d.getFullYear() < 1991) return '';
    return d.toLocaleDateString('es-CO');
  });

  readonly isExpress = computed(() => {
    const data = this.ui.activeModal()?.data as BookAppointmentModalData | undefined;
    return Boolean(data?.express);
  });

  readonly workKinds = computed(() => BOOKING_WORK_KIND_ORDER);

  /** En cita normal siempre; en express el abono solo se edita en tatuaje. */
  readonly showAbonoField = computed(() => {
    this.formRevision();
    if (!this.isExpress()) return true;
    return this.form.controls.workKind.value === 'tatuaje';
  });

  readonly lockedToSelf = computed(() => {
    this.formRevision();
    const u = this.appStore.user();
    if (!u) return false;
    const role = u.role;
    const wk = this.form.controls.workKind.value as BookingWorkKind;
    return role === workKindToAssigneeRole(wk);
  });

  readonly staffForRole = computed(() => {
    this.formRevision();
    const wk = this.form.controls.workKind.value as BookingWorkKind;
    const need = workKindToAssigneeRole(wk);
    let list = this.staffList().filter((s) => s.role === need);
    if (mustScopeAppointmentsToOwnStore(this.appStore.user()?.role ?? '')) {
      list = staffInUserStore(list, panelUserStoreId(this.appStore.user()));
    }
    return list;
  });

  /** Sin filtro por solapes: se puede agendar en cualquier franja 08:00–20:00. */
  readonly startSlotChoices = computed(() => {
    this.formRevision();
    return this.slotOptions;
  });

  readonly endSlotChoices = computed(() => {
    this.formRevision();
    return endBlockSlotOptions(this.form.controls.startSlot.value, this.slotOptions);
  });

  constructor() {
    effect(() => {
      const modal = this.ui.activeModal();
      if (modal?.id !== 'appointment-book') {
        this.bookingModalSession = null;
        return;
      }
      if (modal === this.bookingModalSession) return;
      this.bookingModalSession = modal;
      const data = modal.data as BookAppointmentModalData | undefined;
      untracked(() => this.resetBookingForm(Boolean(data?.express)));
    });

    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.formRevision.update((n) => n + 1);
      this.syncScheduleSelection();
      this.cdr.markForCheck();
    });
    this.form.controls.deposit.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.applyAbonoSplit('deposit'));
    this.form.controls.transferAmount.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.applyAbonoSplit('transfer'));
    this.form.controls.cashAmount.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.applyAbonoSplit('cash'));

    effect((onCleanup) => {
      if (this.ui.activeModal()?.id !== 'appointment-book') return;
      const sub = this.staffApi.listAssignable().subscribe({
        next: (list) => {
          this.staffList.set(list);
          untracked(() => this.syncStaffForWorkKind());
        },
      });
      onCleanup(() => sub.unsubscribe());
    });

    effect(() => {
      if (!this.lockedToSelf()) return;
      untracked(() => this.syncStaffForWorkKind());
    });

    this.form.controls.workKind.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((wk) => {
        const kind = wk as BookingWorkKind;
        this.form.patchValue(
          {
            endSlot: appointmentBlockEndSlot(
              this.form.controls.startSlot.value,
              this.durationSlotsForWorkKind(kind),
              this.slotOptions,
            ),
          },
          { emitEvent: true },
        );
        this.syncAmountValidators(kind);
        this.syncDepositWithoutAbono();
        this.syncStaffForWorkKind();
        this.cdr.markForCheck();
      });

    this.form.controls.docNumber.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.docVerified()) {
          this.docVerified.set(false);
          this.verifiedDoc.set('');
          this.verifyMessage.set('Vuelve a verificar el documento si cambiaste el número.');
          this.verifyLevel.set('warning');
          this.cdr.markForCheck();
        }
      });

    this.form.controls.total.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.syncDepositWithoutAbono());
  }

  workKindLabel(wk: BookingWorkKind): string {
    return BOOKING_WORK_KIND_META[wk]?.label ?? wk;
  }

  staffFieldLabel(): string {
    const noun = this.assigneeRoleLabel();
    return noun.charAt(0).toUpperCase() + noun.slice(1);
  }

  assigneeRoleLabel(): string {
    const wk = this.form.controls.workKind.value as BookingWorkKind;
    return assigneeRoleNoun(workKindToAssigneeRole(wk));
  }

  private durationSlotsForWorkKind(kind: BookingWorkKind): number {
    if (kind === 'tatuaje') return 4;
    if (kind === 'piercing') return 2;
    return 1;
  }

  /** Mantiene fin coherente con el inicio (sin bloquear por citas ya existentes). */
  private syncScheduleSelection(): void {
    const start = this.form.controls.startSlot.value;
    const endsForStart = endBlockSlotOptions(start, this.slotOptions);
    const end = this.form.controls.endSlot.value;
    if (!endsForStart.length || endsForStart.includes(end)) return;
    const preferred = appointmentBlockEndSlot(
      start,
      this.durationSlotsForWorkKind(this.form.controls.workKind.value as BookingWorkKind),
      this.slotOptions,
    );
    const nextEnd = endsForStart.includes(preferred) ? preferred : endsForStart[0];
    this.form.patchValue({ endSlot: nextEnd }, { emitEvent: false });
  }

  private splitSyncing = false;

  /** Parte el abono: por defecto todo va a efectivo; si ponen transferencia, el resto es efectivo. */
  private applyAbonoSplit(source: 'deposit' | 'transfer' | 'cash'): void {
    if (this.splitSyncing) return;
    this.splitSyncing = true;
    const d = Math.max(Number(this.form.controls.deposit.value) || 0, 0);
    let t = Math.max(Number(this.form.controls.transferAmount.value) || 0, 0);
    let c = Math.max(Number(this.form.controls.cashAmount.value) || 0, 0);
    if (source === 'cash') {
      c = Math.min(c, d);
      t = Math.max(d - c, 0);
    } else {
      t = Math.min(t, d);
      c = Math.max(d - t, 0);
    }
    this.form.patchValue({ transferAmount: t, cashAmount: c }, { emitEvent: false });
    this.splitSyncing = false;
  }

  /**
   * Sin campo de abono (express / perforación sin UI): el cobro completo va como deposit = total.
   */
  private syncDepositWithoutAbono(): void {
    if (this.showAbonoField()) return;
    const total = Math.round(Number(this.form.controls.total.value ?? 0));
    const deposit = Math.round(Number(this.form.controls.deposit.value ?? 0));
    if (total > 0 && deposit !== total) {
      this.form.patchValue({ deposit: total }, { emitEvent: false });
    }
    this.applyAbonoSplit('deposit');
  }

  /** El abono puede quedar en cero y el valor puede ser menor a 50.000. */
  private syncAmountValidators(_kind: BookingWorkKind): void {
    this.form.controls.total.setValidators([minCopAmountValidator(0)]);
    this.form.controls.deposit.setValidators([Validators.min(0)]);
    this.form.controls.total.updateValueAndValidity({ emitEvent: false });
    this.form.controls.deposit.updateValueAndValidity({ emitEvent: false });
    this.syncDepositWithoutAbono();
    this.formRevision.update((n) => n + 1);
    this.cdr.markForCheck();
  }

  private resetBookingForm(_express: boolean): void {
    this.docVerified.set(false);
    this.verifiedDoc.set('');
    this.customerId.set(null);
    this.customerSnapshot.set(null);
    this.needNewCustomer.set(false);
    this.verifyMessage.set('');
    this.verifyLevel.set('');
    this.validationSummary.set([]);
    this.saving.set(false);
    this.verifyLoading.set(false);

    const workKind: BookingWorkKind = 'piercing';
    const picked = this.pickedDate();
    const appointmentDate = /^\d{4}-\d{2}-\d{2}$/.test(picked) ? picked : todayIsoDate();
    this.form.reset({
      docType: 'CC',
      docNumber: '',
      firstName: '',
      lastName: '',
      phone: '',
      email: '',
      workKind,
      staffId: 0,
      appointmentDate,
      startSlot: '09:00',
      endSlot: appointmentBlockEndSlot('09:00', this.durationSlotsForWorkKind(workKind), this.slotOptions),
      design: '',
      observations: '',
      total: 0,
      deposit: 0,
      transferAmount: 0,
      cashAmount: 0,
      isPriority: false,
    });
    this.syncAmountValidators(workKind);
    this.form.markAsPristine();
    this.form.markAsUntouched();
    this.formShowErrors()?.reset();
    this.syncDepositWithoutAbono();
    this.syncStaffForWorkKind();
    this.syncScheduleSelection();
    this.cdr.markForCheck();
  }

  /** Alinea el profesional con el tipo de trabajo (tatuaje → tatuador, piercing → perforador). */
  private syncStaffForWorkKind(): void {
    if (this.lockedToSelf()) {
      const id = this.appStore.user()?.id;
      if (id) this.form.patchValue({ staffId: id }, { emitEvent: false });
      return;
    }
    const filtered = this.staffForRole();
    if (!filtered.length) {
      this.form.patchValue({ staffId: 0 }, { emitEvent: false });
      this.form.controls.staffId.setErrors({ noStaff: true });
      return;
    }
    const cur = Number(this.form.controls.staffId.value);
    if (!filtered.some((s) => s.id === cur)) {
      this.form.patchValue({ staffId: filtered[0].id }, { emitEvent: false });
    }
    this.form.controls.staffId.setErrors(null);
  }

  private resolveStaffId(): number {
    if (this.lockedToSelf()) {
      return Number(this.appStore.user()?.id ?? 0);
    }
    return Number(this.form.controls.staffId.value);
  }

  verifyLevelClass(): string {
    const lvl = this.verifyLevel();
    if (lvl === 'error') return 'form-field__error';
    if (lvl === 'success') return 'appt-dialog-caption';
    return 'appt-dialog-warning';
  }

  verifyDocument(): void {
    const doc = (this.form.controls.docNumber.value ?? '').trim();
    if (doc.length < 5) {
      this.docVerified.set(false);
      this.verifyLevel.set('error');
      this.verifyMessage.set('Ingresa un número de identificación válido (mínimo 5 caracteres).');
      this.cdr.markForCheck();
      return;
    }
    // Conservar el tipo elegido (p. ej. TI); no pisarlo a CC al verificar.
    const selectedDocType = toDocType(this.form.controls.docType.value);
    this.verifyLoading.set(true);
    this.customersApi.findByDocument(doc).subscribe({
      next: (row) => {
        this.verifyLoading.set(false);
        this.verifiedDoc.set(doc);
        this.docVerified.set(true);
        if (!row) {
          this.customerId.set(null);
          this.customerSnapshot.set(null);
          this.needNewCustomer.set(true);
          this.form.patchValue({ docType: selectedDocType }, { emitEvent: false });
          this.verifyLevel.set('warning');
          this.verifyMessage.set(
            'Cliente no registrado. Completa nombre, apellido y celular.',
          );
        } else {
          this.customerId.set(row.id);
          this.customerSnapshot.set(row);
          this.needNewCustomer.set(false);
          const rawType = String(row.documentType ?? '').trim();
          this.form.patchValue({
            // No forzar CC si el tipo en BD viene vacío: conservar el elegido (p. ej. TI).
            docType: rawType ? toDocType(rawType) : selectedDocType,
            firstName: row.firstName,
            lastName: row.lastName,
            phone: row.phoneNumber,
            email: row.email,
          });
          this.verifyLevel.set('success');
          this.verifyMessage.set(`Cliente encontrado (id ${row.id}). Datos cargados.`);
        }
        this.cdr.markForCheck();
      },
      error: (err) => {
        this.verifyLoading.set(false);
        this.docVerified.set(false);
        this.form.patchValue({ docType: selectedDocType }, { emitEvent: false });
        this.errors.handle(err);
        this.cdr.markForCheck();
      },
    });
  }

  onSubmit(): void {
    if (!this.docVerified()) {
      this.toast.error('Verifica la identificación del cliente antes de crear la cita.');
      return;
    }
    const doc = this.form.controls.docNumber.value.trim();
    if (doc !== this.verifiedDoc()) {
      this.toast.error('Vuelve a verificar el documento; el número cambió.');
      return;
    }
    if (
      !validateFormBeforeSubmit(this.form, {
        toast: this.toast,
        fieldLabels: BOOKING_FIELD_LABELS,
        onInvalid: () => this.formShowErrors()?.activate(),
      })
    ) {
      this.validationSummary.set(
        formatValidationSummaryLines(
          collectFormValidationIssues(this.form, BOOKING_FIELD_LABELS),
        ),
      );
      this.cdr.markForCheck();
      document.querySelector('.modal-container')?.scrollTo({ top: 0 });
      return;
    }
    this.validationSummary.set([]);
    this.formShowErrors()?.reset();

    const raw = this.isExpress()
      ? this.form.controls.appointmentDate.value
      : this.pickedDate();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      this.toast.error('Elige la fecha de la cita.');
      return;
    }
    const picked = appointmentRowDate(raw);

    const start = this.form.controls.startSlot.value;
    const end = this.form.controls.endSlot.value;
    const ends = this.endSlotChoices();
    if (!this.slotOptions.includes(start) || !ends.includes(end)) {
      this.toast.error('Elige una hora de inicio y de fin válidas.');
      return;
    }

    const total = milesToCop(Number(this.form.controls.total.value));
    this.syncDepositWithoutAbono();
    const depositRaw = this.form.controls.deposit.value;
    const deposit = milesToCop(
      depositRaw == null || String(depositRaw) === '' ? 0 : Number(depositRaw),
    );
    const transferAmount = milesToCop(Number(this.form.controls.transferAmount.value ?? 0));
    const cashAmount = milesToCop(Number(this.form.controls.cashAmount.value ?? 0));
    if (deposit > 0.009 && Math.abs(transferAmount + cashAmount - deposit) > 0.009) {
      this.toast.error('Transferencia + efectivo debe ser igual al valor del abono.');
      return;
    }
    if (deposit <= 0.009 && (transferAmount > 0.009 || cashAmount > 0.009)) {
      this.toast.error('Si hay transferencia o efectivo, el abono no puede quedar en cero.');
      return;
    }
    const wk = this.form.controls.workKind.value as BookingWorkKind;

    if (this.isExpress()) {
      if (bookingWorkKindRequiresContract(wk)) {
        if (total <= 0.009) {
          this.toast.error(
            'La cita express necesita el valor total del trabajo antes de abrir el contrato.',
          );
          return;
        }
        if (Math.round((total - deposit) * 100) / 100 > 0.009) {
          this.toast.error(
            'En cita express el valor total debe quedar cubierto (saldo pendiente en cero) antes de firmar.',
          );
          return;
        }
      }
    }
    const staffId = this.resolveStaffId();
    const allowed = this.staffForRole();
    if (!staffId || !allowed.some((s) => s.id === staffId)) {
      const rol = this.assigneeRoleLabel();
      this.toast.error(
        allowed.length
          ? `Elige un ${rol} en el campo Profesional (debe coincidir con el tipo de trabajo).`
          : `No hay ningún ${rol} activo para asignar esta cita.`,
      );
      return;
    }

    const detailText = mergeDesignObsPlain(
      this.form.controls.design.value,
      this.form.controls.observations.value,
    );
    const { service, detail } = serviceAndDetailForWorkKind(wk, detailText);
    const dur = durationSlotsFromStartEnd(start, end, this.slotOptions);
    const detailApi = appendAgendaSlotsMarker(detail, dur);
    const dt = combineAppointmentDatetime(picked, start);
    const fn = this.form.controls.firstName.value.trim();
    const ln = this.form.controls.lastName.value.trim();
    const phone = phoneDigits(this.form.controls.phone.value);
    const email = this.form.controls.email.value.trim();

    const payload: Record<string, unknown> = {
      name: `${fn} ${ln}`.trim(),
      phone,
      service,
      date: dt,
      detail: detailApi,
      deposit,
      transfer_amount: transferAmount,
      cash_amount: cashAmount,
      total_amount: total,
      pending_balance: Math.max(Math.round((total - deposit) * 100) / 100, 0),
      is_priority: this.form.controls.isPriority.value,
      assigned_panel_user_id: staffId,
    };

    if (this.needNewCustomer()) {
      payload['customer'] = {
        first_name: fn,
        last_name: ln,
        birth_date: CUSTOMER_BIRTH_PENDING_ISO,
        document_type: this.form.controls.docType.value,
        document_number: doc,
        email: email || null,
        phone_number: phone,
        is_minor: false,
      };
    } else {
      const cid = this.customerId();
      if (!cid) {
        this.toast.error('Verifica la identificación del cliente.');
        return;
      }
      payload['customer_id'] = cid;
      // No reenviar ficha con birth_date pendiente: preserva la fecha real capturada al firmar.
    }

    this.saving.set(true);
    this.api.create(payload).subscribe({
      next: (res) => {
        this.saving.set(false);
        const newId = Number(res?.id ?? 0);
        if (this.isExpress() && newId > 0 && bookingWorkKindRequiresContract(wk)) {
          this.toast.success('Cita creada. Completa el cuestionario y la firma del contrato.');
          this.close();
          this.apptStore.invalidate();
          void this.router.navigate(['/citas', 'firmar', newId]);
          return;
        }
        const msg =
          deposit > 0
            ? 'Cita creada. El recibo quedó listo; imprímelo desde la ficha de la cita.'
            : 'Cita creada correctamente.';
        this.toast.success(msg);
        this.close();
        this.apptStore.invalidate();
      },
      error: (err) => {
        this.saving.set(false);
        this.errors.handle(err);
      },
    });
  }

  close(): void {
    this.ui.closeModal();
  }
}
