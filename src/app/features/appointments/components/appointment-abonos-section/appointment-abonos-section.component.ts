import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { FormsModule } from '@angular/forms';
import { Observable, of, throwError } from 'rxjs';
import { map, tap } from 'rxjs/operators';
import { AppointmentDialogStore } from '../../appointment-dialog.store';
import { AppointmentsStore } from '../../appointments.store';
import { AppointmentsApiService } from '../../services/appointments-api.service';
import { ToastService } from '../../../../shared/ui/toast/toast.service';
import { AppButtonComponent } from '../../../../shared/ui/button/app-button.component';
import { AppIconActionButtonComponent } from '../../../../shared/ui/icon-button/app-icon-action-button.component';
import {
  copToMiles,
  formatAmountTable,
  mapAppointment,
  milesToCop,
} from '../../models/appointment.mapper';
import { mapPaymentsToReceipts } from '../../models/payment-receipt.mapper';
import { AppStore } from '../../../../store/app.store';
import { AppointmentPayment } from '../../models/appointment.model';
import { apiErrorMessage } from '../../../../core/services/api.service';
import {
  canEditAppointmentPayments,
  canManageAppointmentAmounts,
} from '../../../../core/utils/panel-roles';
import { printPdfBlob } from '../../models/print-receipt.util';

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function paidOnTableDisplay(p: AppointmentPayment): string {
  const raw = p.paidOn ?? p.createdAt ?? '';
  if (!raw) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw));
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return String(raw).slice(0, 10);
}

@Component({
  selector: 'app-appointment-abonos-section',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, AppButtonComponent, AppIconActionButtonComponent],
  template: `
    <div class="ap-pay-panel-root">
      <div class="ap-pay-panel-title">
        <span>Abonos</span>
        <button
          type="button"
          class="ap-pay-toggle-btn"
          [attr.aria-expanded]="expanded()"
          (click)="expanded.set(!expanded())"
        >
          {{ expanded() ? '−' : '+' }}
        </button>
      </div>

      @if (expanded()) {
        @if (canAddPay()) {
          @if (remainingMiles() > 0) {
            <p class="ap-ficha-caption ap-pay-remaining-hint">
              Saldo pendiente {{ remainingMiles() }}. Regístralo aquí abajo para activar el
              contrato.
            </p>
          }
          <div class="ap-pay-toolbar">
            <div class="ap-pay-toolbar-grid">
              <label class="ap-pay-field">
                <span class="ap-ficha-col-head">Fecha del abono: *</span>
                <input
                  class="ap-ficha-control"
                  type="date"
                  [min]="todayIso"
                  [ngModel]="newPayDate()"
                  (ngModelChange)="newPayDate.set($event)"
                  [disabled]="!canAddPay() || adding()"
                />
              </label>
              <label class="ap-pay-field">
                <span class="ap-ficha-col-head">Valor del abono *</span>
                <input
                  class="ap-ficha-control"
                  type="number"
                  min="0"
                  step="1"
                  [ngModel]="newPayAmount()"
                  (ngModelChange)="onNewPayAmount($event)"
                  [disabled]="!canAddPay() || adding()"
                />
              </label>
              <label class="ap-pay-field">
                <span class="ap-ficha-col-head">Valor transferencia</span>
                <input
                  class="ap-ficha-control"
                  type="number"
                  min="0"
                  step="1"
                  [ngModel]="newPayTransfer()"
                  (ngModelChange)="onNewPayTransfer($event)"
                  [disabled]="!canAddPay() || adding()"
                />
              </label>
              <label class="ap-pay-field">
                <span class="ap-ficha-col-head">Valor efectivo</span>
                <input
                  class="ap-ficha-control"
                  type="number"
                  min="0"
                  step="1"
                  [ngModel]="newPayCash()"
                  (ngModelChange)="onNewPayCash($event)"
                  [disabled]="!canAddPay() || adding()"
                />
              </label>
              <div class="ap-pay-add-wrap">
                <button
                  type="button"
                  class="ap-pay-add-btn"
                  title="Registrar abono"
                  [disabled]="!canAddPay() || adding()"
                  (click)="addPayment()"
                >
                  +
                </button>
              </div>
            </div>
          </div>
        } @else {
          <p class="ap-ficha-caption">
            @if (montosLocked()) {
              Esta cita ya no admite más abonos.
            } @else {
              Tu perfil no puede registrar abonos. Un vendedor o administrador debe cargar el
              saldo pendiente
              @if (remainingMiles() > 0) {
                ({{ remainingMiles() }})
              }
              para activar el contrato.
            }
          </p>
        }

        @if (dlg.paymentsLoading()) {
          <p class="ap-ficha-caption">Cargando abonos…</p>
        } @else {
          <div class="ap-pay-table-wrap">
            <table class="ap-pay-table">
              <thead>
                <tr>
                  <th><span class="ap-pay-col-head">Fecha</span></th>
                  <th><span class="ap-pay-col-head">Valor</span></th>
                  <th><span class="ap-pay-col-head">Valor transferencia</span></th>
                  <th><span class="ap-pay-col-head">Valor efectivo</span></th>
                  <th><span class="ap-pay-col-head">Estado</span></th>
                  <th>
                    <span class="ap-pay-col-head ap-pay-col-head--actions">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                @if (!dlg.payments().length) {
                  <tr>
                    <td colspan="6" class="ap-pay-empty">Aún no hay abonos registrados.</td>
                  </tr>
                } @else {
                  @for (p of dlg.payments(); track p.id) {
                    <tr>
                      <td>{{ paidOnDisplay(p) }}</td>
                      <td>{{ formatAmountTable(p.amount) }}</td>
                      <td>
                        {{ formatAmountTable(p.transferAmount) }}
                        @if (p.isVerified && p.transferVerified) {
                          <span class="ap-pay-tick-ok" title="Transferencia confirmada">✓</span>
                        } @else if (isAdmin() && !p.isVerified && canConfirmTransfer(p)) {
                          <label class="ap-pay-verify-tick">
                            <input
                              type="checkbox"
                              [ngModel]="isTransferPicked(p)"
                              (ngModelChange)="setTransferPicked(p.id, $event)"
                            />
                            Transf
                          </label>
                        }
                      </td>
                      <td>
                        {{ formatAmountTable(p.cashAmount) }}
                        @if (p.isVerified && p.cashVerified) {
                          <span class="ap-pay-tick-ok" title="Efectivo confirmado">✓</span>
                        } @else if (isAdmin() && !p.isVerified && canConfirmCash(p)) {
                          <label class="ap-pay-verify-tick">
                            <input
                              type="checkbox"
                              [ngModel]="isCashPicked(p)"
                              (ngModelChange)="setCashPicked(p.id, $event)"
                            />
                            Efect
                          </label>
                        }
                      </td>
                      <td>
                        @if (p.isVerified) {
                          <span class="ap-pay-verified">{{ verifiedLabel(p) }}</span>
                        } @else {
                          <span class="ap-pay-unverified">Sin verificar</span>
                        }
                      </td>
                      <td class="ap-pay-actions">
                        <button
                          appIconAction="document"
                          title="Ver recibo PDF"
                          [disabled]="!receiptIdFor(p.id)"
                          (click)="openReceiptView(p.id)"
                        ></button>
                        <button
                          appIconAction="printer"
                          title="Imprimir recibo"
                          [disabled]="!receiptIdFor(p.id) || printingPayId() === p.id"
                          (click)="printReceiptForPayment(p.id)"
                        ></button>
                        @if (canShowEdit(p)) {
                          <button
                            appIconAction="edit"
                            title="Editar abono"
                            (click)="startEdit(p)"
                          ></button>
                        }
                        @if (isAdmin()) {
                          <button
                            appIconAction="check"
                            title="Verificar abono realizado"
                            [disabled]="p.isVerified || verifyingPayId() === p.id"
                            (click)="verifyPayment(p)"
                          ></button>
                        }
                      </td>
                    </tr>
                  }
                }
              </tbody>
            </table>
          </div>

          @if (editingPaymentId()) {
            @if (canEditPayments() && !montosLocked()) {
              <div class="ap-pay-edit-panel">
                <div class="ap-pay-toolbar-grid ap-pay-toolbar-grid--edit">
                  <label class="ap-pay-field">
                    <span class="ap-ficha-col-head">Fecha del abono</span>
                    <input
                      class="ap-ficha-control"
                      type="date"
                      [min]="todayIso"
                      [ngModel]="editPayDate()"
                      (ngModelChange)="editPayDate.set($event)"
                    />
                  </label>
                  <label class="ap-pay-field">
                    <span class="ap-ficha-col-head">Valor del abono</span>
                    <input
                      class="ap-ficha-control"
                      type="number"
                      min="1"
                      step="1"
                      [ngModel]="editPayAmount()"
                      (ngModelChange)="editPayAmount.set(+$event || 0)"
                    />
                  </label>
                </div>
              </div>
            }
          }

          @if (viewReceiptId(); as rid) {
            <div class="ap-pay-receipt-view">
              <p class="ap-ficha-caption"><strong>Recibo PDF</strong> · #{{ rid }}</p>
              <div class="ap-pay-preview-mode" role="radiogroup" aria-label="Vista del recibo">
                <label class="ap-pay-preview-mode__opt">
                  <input
                    type="radio"
                    name="recibo-preview-abono"
                    [checked]="previewWithAmounts()"
                    (change)="setPreviewWithAmounts(true)"
                  />
                  Con valor de abono
                </label>
                <label class="ap-pay-preview-mode__opt">
                  <input
                    type="radio"
                    name="recibo-preview-abono"
                    [checked]="!previewWithAmounts()"
                    (change)="setPreviewWithAmounts(false)"
                  />
                  Sin valor de abono
                </label>
              </div>
              @if (pdfLoading()) {
                <p class="ap-ficha-caption">Cargando PDF…</p>
              } @else if (pdfError()) {
                <p class="form-field__error">{{ pdfError() }}</p>
              } @else {
                @if (pdfSafeUrl(); as safeUrl) {
                  <iframe
                    class="ap-pay-pdf-frame"
                    [src]="safeUrl"
                    title="Vista previa recibo"
                  ></iframe>
                }
              }
              <div class="ap-pay-receipt-actions">
                @if (pdfBlob()) {
                  <a
                    class="ap-pay-dl-link"
                    [href]="pdfBlobUrl()"
                    [download]="pdfFileName()"
                    >Descargar PDF</a
                  >
                }
                <app-button
                  variant="ghost"
                  [loading]="printingViewed()"
                  (clicked)="printViewedReceipt()"
                >
                  Imprimir recibo
                </app-button>
                <app-button variant="ghost" (clicked)="closeReceiptView()">Cerrar vista</app-button>
              </div>
            </div>
          }
        }
      }
    </div>
  `,
})
export class AppointmentAbonosSectionComponent {
  readonly montosLocked = input(false);
  readonly remainingCop = input(0);

  protected readonly dlg = inject(AppointmentDialogStore);
  private readonly api = inject(AppointmentsApiService);
  private readonly apptStore = inject(AppointmentsStore);
  private readonly toast = inject(ToastService);
  private readonly appStore = inject(AppStore);
  private readonly sanitizer = inject(DomSanitizer);

  protected readonly formatAmountTable = formatAmountTable;
  protected readonly paidOnDisplay = paidOnTableDisplay;
  protected readonly todayIso = todayIso();
  protected readonly isAdmin = this.appStore.isAdmin;

  /** Solo admin puede editar un abono ya registrado (nunca si está verificado). */
  protected readonly canEditPayments = computed(() =>
    canEditAppointmentPayments(this.appStore.user()?.role ?? ''),
  );

  readonly expanded = signal(true);
  readonly newPayDate = signal(todayIso());
  readonly newPayAmount = signal(0);
  readonly newPayTransfer = signal(0);
  readonly newPayCash = signal(0);
  readonly editingPaymentId = signal<number | null>(null);
  readonly editPayDate = signal(todayIso());
  readonly editPayAmount = signal(0);
  readonly viewReceiptId = signal<number | null>(null);
  readonly pdfLoading = signal(false);
  readonly pdfError = signal<string | null>(null);
  readonly pdfBlob = signal<Blob | null>(null);
  readonly pdfBlobUrl = signal<string | null>(null);
  readonly pdfSafeUrl = signal<SafeResourceUrl | null>(null);
  readonly pdfFileName = signal(`ORDEN DE TRABAJO.pdf`);
  readonly adding = signal(false);
  readonly patching = signal(false);
  readonly verifyingPayId = signal<number | null>(null);
  readonly verifyTransferPick = signal<Record<number, boolean>>({});
  readonly verifyCashPick = signal<Record<number, boolean>>({});
  readonly printingPayId = signal<number | null>(null);
  readonly printingViewed = signal(false);
  readonly previewWithAmounts = signal(true);

  private readonly receiptByPay = computed(() =>
    mapPaymentsToReceipts(this.dlg.payments(), this.dlg.receipts()),
  );

  readonly remainingMiles = computed(() => copToMiles(this.remainingCop()));

  readonly canAddPay = computed(() => {
    if (this.montosLocked()) return false;
    return canManageAppointmentAmounts(this.appStore.user()?.role ?? '');
  });

  private seededPayForId: number | null = null;

  private readonly _seedRemainingAbono = effect(() => {
    const a = this.dlg.appointment();
    const rem = this.remainingMiles();
    if (!a) {
      this.seededPayForId = null;
      return;
    }
    if (this.seededPayForId === a.id) return;
    this.seededPayForId = a.id;
    if (rem <= 0) return;
    this.newPayAmount.set(rem);
    this.newPayTransfer.set(0);
    this.newPayCash.set(rem);
  });

  receiptIdFor(paymentId: number): number | null {
    const rid = this.receiptByPay().get(paymentId);
    return rid != null && rid > 0 ? rid : null;
  }

  canShowEdit(p: AppointmentPayment): boolean {
    if (!this.canEditPayments() || this.montosLocked() || p.isVerified) return false;
    if (this.dlg.payments().some((x) => x.isVerified)) return false;
    return true;
  }

  onNewPayAmount(raw: number): void {
    const amt = Math.max(+raw || 0, 0);
    this.newPayAmount.set(amt);
    const transfer = Math.min(this.newPayTransfer(), amt);
    this.newPayTransfer.set(transfer);
    this.newPayCash.set(Math.max(amt - transfer, 0));
  }

  onNewPayTransfer(raw: number): void {
    const amt = this.newPayAmount();
    const transfer = Math.min(Math.max(+raw || 0, 0), amt);
    this.newPayTransfer.set(transfer);
    this.newPayCash.set(Math.max(amt - transfer, 0));
  }

  onNewPayCash(raw: number): void {
    const amt = this.newPayAmount();
    const cash = Math.min(Math.max(+raw || 0, 0), amt);
    this.newPayCash.set(cash);
    this.newPayTransfer.set(Math.max(amt - cash, 0));
  }

  addPayment(): void {
    if (!this.canAddPay()) {
      this.toast.warn('No puedes registrar abonos con este perfil.');
      return;
    }
    const aid = this.dlg.appointmentId();
    if (aid == null || aid <= 0) return;
    const amt = milesToCop(this.newPayAmount());
    const transfer = milesToCop(this.newPayTransfer());
    const cash = milesToCop(this.newPayCash());
    if (amt <= 0) {
      this.toast.warn('El abono debe ser mayor a cero.');
      return;
    }
    if (Math.abs(transfer + cash - amt) > 0.009) {
      this.toast.warn('Transferencia + efectivo debe ser igual al valor del abono.');
      return;
    }
    this.adding.set(true);
    this.api.postPayment(aid, amt, null, this.newPayDate(), transfer, cash).subscribe({
      next: () => {
        this.adding.set(false);
        this.newPayAmount.set(0);
        this.newPayTransfer.set(0);
        this.newPayCash.set(0);
        this.toast.success('Abono registrado.');
        this.refreshAfterPaymentChange();
      },
      error: (err) => {
        this.adding.set(false);
        this.toast.error(apiErrorMessage(err));
      },
    });
  }

  startEdit(p: AppointmentPayment): void {
    if (!this.canShowEdit(p)) {
      this.toast.warn(
        p.isVerified
          ? 'Un abono verificado no se puede editar; solo puedes imprimir el recibo.'
          : 'Solo un administrador puede editar abonos.',
      );
      return;
    }
    this.editingPaymentId.set(p.id);
    this.editPayDate.set(this.paidOnIso(p));
    this.editPayAmount.set(copToMiles(p.amount));
  }

  cancelEdit(): void {
    this.editingPaymentId.set(null);
  }

  /** Hay edición de abono abierta con cambios respecto al valor/fecha original. */
  hasUnsavedPaymentEdit(): boolean {
    const pid = this.editingPaymentId();
    if (pid == null || !this.canEditPayments() || this.montosLocked()) return false;
    const current = this.dlg.payments().find((x) => x.id === pid);
    if (!current || current.isVerified) return false;
    const amt = milesToCop(this.editPayAmount());
    const date = this.editPayDate();
    const origDate = this.paidOnIso(current);
    return Math.abs(amt - current.amount) > 0.009 || date !== origDate;
  }

  /** Mensaje de validación si no se puede guardar la edición; null si ok o no aplica. */
  paymentEditBlocker(): string | null {
    if (!this.hasUnsavedPaymentEdit()) return null;
    const amt = milesToCop(this.editPayAmount());
    if (amt <= 0) return 'El abono debe ser mayor a cero.';
    if (!this.appStore.user()?.id) return 'Sesión no válida.';
    return null;
  }

  /**
   * Persiste la edición de abono pendiente (para el «Guardar cambios» de la ficha).
   * Emite true si se envió patch; false si no había nada que guardar.
   */
  commitPaymentEdit$(): Observable<boolean> {
    if (!this.hasUnsavedPaymentEdit()) {
      return of(false);
    }
    const blocker = this.paymentEditBlocker();
    if (blocker) {
      return throwError(() => new Error(blocker));
    }
    const aid = this.dlg.appointmentId();
    const pid = this.editingPaymentId();
    const uid = this.appStore.user()?.id;
    if (aid == null || pid == null || pid <= 0 || !uid) {
      return throwError(() => new Error('No se pudo identificar el abono o la sesión.'));
    }
    const amt = milesToCop(this.editPayAmount());
    this.patching.set(true);
    return this.api.patchPayment(aid, pid, amt, this.editPayDate(), uid).pipe(
      tap({
        next: () => {
          this.patching.set(false);
          this.editingPaymentId.set(null);
          this.refreshAfterPaymentChange();
        },
        error: () => this.patching.set(false),
      }),
      map(() => true),
    );
  }

  canConfirmTransfer(p: AppointmentPayment): boolean {
    return (p.transferAmount || 0) > 0.009;
  }

  canConfirmCash(p: AppointmentPayment): boolean {
    return (p.cashAmount || 0) > 0.009;
  }

  isTransferPicked(p: AppointmentPayment): boolean {
    return Boolean(this.verifyTransferPick()[p.id]);
  }

  isCashPicked(p: AppointmentPayment): boolean {
    return Boolean(this.verifyCashPick()[p.id]);
  }

  setTransferPicked(id: number, checked: boolean): void {
    this.verifyTransferPick.update((m) => ({ ...m, [id]: checked }));
  }

  setCashPicked(id: number, checked: boolean): void {
    this.verifyCashPick.update((m) => ({ ...m, [id]: checked }));
  }

  verifiedLabel(p: AppointmentPayment): string {
    const parts: string[] = [];
    if (p.transferVerified) parts.push('transf');
    if (p.cashVerified) parts.push('efect');
    if (!parts.length) return 'Verificado';
    return `Verificado (${parts.join(' + ')})`;
  }

  verifyPayment(p: AppointmentPayment): void {
    const aid = this.dlg.appointmentId();
    const uid = this.appStore.user()?.id;
    if (aid == null || aid <= 0 || !uid || p.isVerified) return;
    const transfer = this.canConfirmTransfer(p) && this.isTransferPicked(p);
    const cash = this.canConfirmCash(p) && this.isCashPicked(p);
    if (!transfer && !cash) {
      this.toast.warn('Marca transferencia, efectivo o ambos, según lo que confirmes.');
      return;
    }
    this.verifyingPayId.set(p.id);
    this.api.verifyPayment(aid, p.id, uid, transfer, cash).subscribe({
      next: () => {
        this.verifyingPayId.set(null);
        this.cancelEdit();
        this.toast.success('Abono verificado: se confirma el medio marcado.');
        this.refreshAfterPaymentChange();
      },
      error: (err) => {
        this.verifyingPayId.set(null);
        this.toast.error(apiErrorMessage(err));
      },
    });
  }

  private paidOnIso(p: AppointmentPayment): string {
    const raw = p.paidOn ?? p.createdAt ?? todayIso();
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw));
    return m ? `${m[1]}-${m[2]}-${m[3]}` : todayIso();
  }

  openReceiptView(paymentId: number): void {
    const rid = this.receiptIdFor(paymentId);
    if (rid == null) return;
    this.previewWithAmounts.set(true);
    this.loadReceiptPdf(rid, true);
  }

  setPreviewWithAmounts(withAmounts: boolean): void {
    const rid = this.viewReceiptId();
    if (rid == null) return;
    this.previewWithAmounts.set(withAmounts);
    this.loadReceiptPdf(rid, withAmounts);
  }

  private loadReceiptPdf(receiptId: number, includeAbonoAmounts: boolean): void {
    this.revokePdfUrl();
    this.viewReceiptId.set(receiptId);
    this.pdfLoading.set(true);
    this.pdfError.set(null);
    const aid = this.dlg.appointmentId() ?? this.dlg.appointment()?.id ?? null;
    if (aid == null || aid <= 0) {
      this.pdfLoading.set(false);
      this.pdfError.set('No se pudo identificar la cita del recibo.');
      return;
    }
    this.api.getReceiptPdf(aid, receiptId, includeAbonoAmounts).subscribe({
      next: (blob) => {
        const pdf =
          blob.type === 'application/pdf'
            ? blob
            : new Blob([blob], { type: 'application/pdf' });
        this.pdfBlob.set(pdf);
        const url = URL.createObjectURL(pdf);
        this.pdfBlobUrl.set(url);
        this.pdfSafeUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(url));
        this.pdfFileName.set(`ORDEN DE TRABAJO.pdf`);
        this.pdfLoading.set(false);
      },
      error: (err) => {
        this.pdfLoading.set(false);
        this.pdfError.set(apiErrorMessage(err));
      },
    });
  }

  closeReceiptView(): void {
    this.viewReceiptId.set(null);
    this.revokePdfUrl();
  }

  printReceiptForPayment(paymentId: number): void {
    const rid = this.receiptIdFor(paymentId);
    const aid = this.dlg.appointmentId() ?? this.dlg.appointment()?.id ?? null;
    if (rid == null || aid == null || aid <= 0) return;
    this.printingPayId.set(paymentId);
    this.api.getReceiptPdf(aid, rid, true, 'png').subscribe({
      next: (blob) => {
        this.printingPayId.set(null);
        printPdfBlob(blob);
      },
      error: (err) => {
        this.printingPayId.set(null);
        this.toast.error(apiErrorMessage(err) || 'No se pudo abrir el recibo para imprimir.');
      },
    });
  }

  printViewedReceipt(): void {
    const rid = this.viewReceiptId();
    const aid = this.dlg.appointmentId() ?? this.dlg.appointment()?.id ?? null;
    if (rid == null || aid == null || aid <= 0) return;
    this.printingViewed.set(true);
    this.api.getReceiptPdf(aid, rid, this.previewWithAmounts(), 'png').subscribe({
      next: (pdf) => {
        this.printingViewed.set(false);
        printPdfBlob(pdf);
      },
      error: (err) => {
        this.printingViewed.set(false);
        this.toast.error(apiErrorMessage(err) || 'No se pudo abrir el recibo para imprimir.');
      },
    });
  }

  private refreshAfterPaymentChange(): void {
    const id = this.dlg.appointmentId();
    if (id == null) return;
    this.dlg.loadPayments(id);
    this.dlg.loadReceipts(id);
    this.api.get(id).subscribe({
      next: (row) => {
        const appt = mapAppointment(row);
        this.dlg.patchAppointmentLocal(appt);
        this.apptStore.mergeAppointment(row);
        this.apptStore.invalidate();
      },
    });
  }

  private revokePdfUrl(): void {
    const url = this.pdfBlobUrl();
    if (url) URL.revokeObjectURL(url);
    this.pdfBlobUrl.set(null);
    this.pdfSafeUrl.set(null);
    this.pdfBlob.set(null);
    this.pdfError.set(null);
  }
}
