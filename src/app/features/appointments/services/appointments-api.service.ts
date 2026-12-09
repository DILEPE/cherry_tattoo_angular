import { Injectable, inject } from '@angular/core';
import { Observable, of } from 'rxjs';
import { ApiService } from '../../../core/services/api.service';
import { map } from 'rxjs/operators';
import {
  AppointmentApiRow,
  AppointmentPayment,
  AppointmentReceipt,
} from '../models/appointment.model';
import {
  AppointmentSearchField,
  AppointmentSearchResponse,
} from '../models/appointment-search.model';
import { mapPayment, mapReceipt } from '../models/appointment.mapper';

@Injectable({ providedIn: 'root' })
export class AppointmentsApiService {
  private readonly api = inject(ApiService);

  list(
    assignedPanelUserId?: number | null,
    fromDate?: string | null,
    assignedStoreId?: number | null,
  ): Observable<AppointmentApiRow[]> {
    const params: Record<string, string | number> = {};
    if (assignedPanelUserId != null) {
      params['assigned_panel_user_id'] = assignedPanelUserId;
    }
    if (fromDate) {
      params['from_date'] = fromDate;
    }
    if (assignedStoreId != null && assignedStoreId > 0) {
      params['assigned_store_id'] = assignedStoreId;
    }
    return this.api.get<AppointmentApiRow[]>(
      '/api/appointments',
      Object.keys(params).length ? params : undefined,
    );
  }

  get(appointmentId: number): Observable<AppointmentApiRow> {
    return this.api.get<AppointmentApiRow>(`/api/appointments/${appointmentId}`);
  }

  search(params: {
    field: AppointmentSearchField;
    q: string;
    limit: number;
    offset: number;
    assignedPanelUserId?: number | null;
    fromDate?: string | null;
    assignedStoreId?: number | null;
  }): Observable<AppointmentSearchResponse> {
    const query: Record<string, string | number> = {
      field: params.field,
      q: params.q,
      limit: params.limit,
      offset: params.offset,
    };
    if (params.assignedPanelUserId != null && params.assignedPanelUserId > 0) {
      query['assigned_panel_user_id'] = params.assignedPanelUserId;
    }
    if (params.fromDate) {
      query['from_date'] = params.fromDate;
    }
    if (params.assignedStoreId != null && params.assignedStoreId > 0) {
      query['assigned_store_id'] = params.assignedStoreId;
    }
    return this.api.get<AppointmentSearchResponse>('/api/appointments/search', query);
  }

  patchStatus(
    appointmentId: number,
    status: string,
    onCancelAbono?: 'credito_cliente',
  ): Observable<unknown> {
    const body: Record<string, string> = { status };
    if (status === 'Cancelada' && onCancelAbono) {
      body['on_cancel_abono'] = onCancelAbono;
    }
    return this.api.patch(`/api/appointments/${appointmentId}/status`, body);
  }

  patchReschedule(
    appointmentId: number,
    dateValue: string,
    detail?: string | null,
  ): Observable<unknown> {
    return this.api.patch(`/api/appointments/${appointmentId}/reschedule`, {
      date: dateValue,
      detail: detail ?? null,
    });
  }

  /** Hora de inicio al firmar. No cambia el estado de la cita. */
  stampClock(appointmentId: number, dateValue: string): Observable<unknown> {
    return this.api.patch(`/api/appointments/${appointmentId}/clock`, {
      date: dateValue,
    });
  }

  patchFinancials(
    appointmentId: number,
    totalAmount: number,
    deposit: number,
    pendingBalance: number,
    quotedTransferAmount?: number,
    quotedCashAmount?: number,
  ): Observable<unknown> {
    const body: Record<string, number> = {
      total_amount: totalAmount,
      deposit,
      pending_balance: pendingBalance,
    };
    if (quotedTransferAmount != null) {
      body['quoted_transfer_amount'] = quotedTransferAmount;
    }
    if (quotedCashAmount != null) {
      body['quoted_cash_amount'] = quotedCashAmount;
    }
    return this.api.patch(`/api/appointments/${appointmentId}/financials`, body);
  }

  patchMeta(
    appointmentId: number,
    params: {
      assignedPanelUserId?: number | null;
      isPriority: boolean;
      detail?: string | null;
    },
  ): Observable<unknown> {
    const body: Record<string, unknown> = { is_priority: params.isPriority };
    if (params.assignedPanelUserId != null) {
      body['assigned_panel_user_id'] = params.assignedPanelUserId;
    }
    if (params.detail != null) {
      body['detail'] = params.detail;
    }
    return this.api.patch(`/api/appointments/${appointmentId}/meta`, body);
  }

  getPayments(appointmentId: number): Observable<AppointmentPayment[]> {
    return this.api
      .get<Record<string, unknown>[]>(`/api/appointments/${appointmentId}/payments`)
      .pipe(map((rows) => (Array.isArray(rows) ? rows.map(mapPayment) : [])));
  }

  postPayment(
    appointmentId: number,
    amount: number,
    note?: string | null,
    paidOn?: string | null,
    transferAmount?: number,
    cashAmount?: number,
  ): Observable<unknown> {
    const body: Record<string, unknown> = { amount };
    if (note) body['note'] = note;
    if (paidOn) body['paid_on'] = paidOn;
    if (transferAmount != null) body['transfer_amount'] = transferAmount;
    if (cashAmount != null) body['cash_amount'] = cashAmount;
    return this.api.post(`/api/appointments/${appointmentId}/payments`, body);
  }

  patchPayment(
    appointmentId: number,
    paymentId: number,
    amount: number,
    paidOn?: string | null,
    editedBy?: number | null,
  ): Observable<unknown> {
    const body: Record<string, unknown> = { amount };
    if (paidOn) body['paid_on'] = paidOn;
    if (editedBy != null && editedBy > 0) body['edited_by'] = editedBy;
    return this.api.patch(
      `/api/appointments/${appointmentId}/payments/${paymentId}`,
      body,
    );
  }

  verifyPayment(
    appointmentId: number,
    paymentId: number,
    verifiedBy: number,
    transferVerified: boolean,
    cashVerified: boolean,
  ): Observable<unknown> {
    return this.api.post(
      `/api/appointments/${appointmentId}/payments/${paymentId}/verify`,
      {
        verified_by: verifiedBy,
        transfer_verified: transferVerified,
        cash_verified: cashVerified,
      },
    );
  }

  getReceipts(appointmentId: number): Observable<AppointmentReceipt[]> {
    return this.api
      .get<Record<string, unknown>[]>(`/api/appointments/${appointmentId}/receipts`)
      .pipe(map((rows) => (Array.isArray(rows) ? rows.map(mapReceipt) : [])));
  }

  getReceiptPdf(
    appointmentId: number,
    receiptId: number,
    includeAbonoAmounts = true,
    format: 'pdf' | 'png' = 'pdf',
  ): Observable<Blob> {
    return this.api.getBlob(
      `/api/appointments/${appointmentId}/receipts/${receiptId}/pdf`,
      { include_abono_amounts: includeAbonoAmounts, format },
    );
  }

  resendReceipt(
    appointmentId: number,
    receiptId: number,
    includeAbonoAmounts = true,
  ): Observable<unknown> {
    return this.api.post(
      `/api/appointments/${appointmentId}/receipts/${receiptId}/resend`,
      { include_abono_amounts: includeAbonoAmounts },
    );
  }

  getSigningOt(
    appointmentId: number,
  ): Observable<{
    appointment_id: number;
    customer_id?: number | null;
    customer_name?: string | null;
    code?: string | null;
  }> {
    return this.api.get(`/api/appointments/${appointmentId}/signing-otp`);
  }

  generateSigningOt(
    appointmentId: number,
  ): Observable<{
    appointment_id: number;
    customer_id?: number | null;
    customer_name?: string | null;
    code?: string | null;
  }> {
    return this.api.post(`/api/appointments/${appointmentId}/signing-otp`, {});
  }

  create(payload: Record<string, unknown>): Observable<{ id?: number; message?: string }> {
    return this.api.post<{ id?: number; message?: string }>('/api/appointments', payload);
  }

  /** Mapa id cita → tipo de perforación (encuesta), para reporte financiero. */
  getWorkPerformedLabels(appointmentIds: number[]): Observable<Record<number, string>> {
    const ids = [...new Set(appointmentIds.filter((id) => id > 0))].sort((a, b) => a - b);
    if (!ids.length) {
      return of({});
    }
    return this.api
      .get<Record<string, string>>('/api/appointments/work-performed-labels', {
        ids: ids.join(','),
      })
      .pipe(
        map((data) => {
          const out: Record<number, string> = {};
          for (const [key, value] of Object.entries(data ?? {})) {
            const id = Number(key);
            const text = String(value ?? '').trim();
            if (id > 0 && text) {
              out[id] = text;
            }
          }
          return out;
        }),
      );
  }
}
