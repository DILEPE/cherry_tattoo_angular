import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { AppointmentsStore } from '../../appointments.store';
import { CalendarLegendComponent } from '../calendar-legend/calendar-legend.component';
import { CalendarMonthHeaderComponent } from '../calendar-month-header/calendar-month-header.component';
import { CalendarMonthGridComponent } from '../calendar-month-grid/calendar-month-grid.component';
import { CalendarPeriodToolbarComponent } from '../calendar-period-toolbar/calendar-period-toolbar.component';
import { CalendarGotoRowComponent } from '../calendar-goto-row/calendar-goto-row.component';
import { CalendarWeekHeaderComponent } from '../calendar-week-header/calendar-week-header.component';
import { CalendarWeekGridComponent } from '../calendar-week-grid/calendar-week-grid.component';
import { AppSkeletonComponent } from '../../../../shared/ui/skeleton/app-skeleton.component';
import { buildWeekScheduleView } from '../../models/week-schedule.mapper';
import { AppStore } from '../../../../store/app.store';
import { canManageAppointmentAmounts } from '../../../../core/utils/panel-roles';
import { Appointment } from '../../models/appointment.model';

@Component({
  selector: 'app-appointments-calendar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CalendarLegendComponent,
    CalendarPeriodToolbarComponent,
    CalendarGotoRowComponent,
    CalendarMonthHeaderComponent,
    CalendarWeekHeaderComponent,
    CalendarMonthGridComponent,
    CalendarWeekGridComponent,
    AppSkeletonComponent,
  ],
  template: `
    <app-calendar-legend />
    <app-calendar-period-toolbar />
    <app-calendar-goto-row />

    @if (canSeePendingList() && pendingRows().length) {
      <div class="cal-pending-compact">
        <button
          type="button"
          class="cal-pending-compact__toggle"
          [attr.aria-expanded]="pendingOpen()"
          (click)="pendingOpen.set(!pendingOpen())"
        >
          Pendientes de reprogramar
          <span class="cal-pending-compact__count">{{ pendingRows().length }}</span>
          <span class="cal-pending-compact__chev">{{ pendingOpen() ? '−' : '+' }}</span>
        </button>
        @if (pendingOpen()) {
          <ul class="cal-pending-list__items">
            @for (row of pendingRows(); track row.id) {
              <li>
                <button type="button" class="cal-pending-list__btn" (click)="openPending(row)">
                  <span class="cal-pending-list__date">{{ pendingDateLabel(row) }}</span>
                  <span class="cal-pending-list__name">{{ row.customerName }}</span>
                  <span class="cal-pending-list__artist">{{ row.assignedLabel }}</span>
                </button>
              </li>
            }
          </ul>
        }
      </div>
    }

    @if (store.calendarPeriod() === 'month' || store.calendarPeriod() === 'team') {
      <app-calendar-month-header
        [year]="store.calendarMonth().year"
        [month]="store.calendarMonth().month"
        (prev)="store.prevCalendarMonth()"
        (next)="store.nextCalendarMonth()"
        (today)="store.goToTodayMonth()"
      />
    } @else {
      <app-calendar-week-header
        [spanLabel]="weekSpanLabel()"
        (prev)="store.prevWeek()"
        (next)="store.nextWeek()"
        (today)="store.goToTodayWeek()"
      />
    }

    @if (store.loading() && !store.hasItems()) {
      <app-skeleton [rows]="10" />
    } @else if (store.error() && !store.hasItems()) {
      <p class="empty-state">{{ store.error() }}</p>
    } @else if (store.calendarPeriod() === 'month' || store.calendarPeriod() === 'team') {
      <app-calendar-month-grid
        [showBookFooter]="showBookFooter()"
        (selected)="selected.emit($event)"
        (bookDay)="bookDay.emit($event)"
      />
    } @else {
      <app-calendar-week-grid
        [showBookFooter]="showBookFooter()"
        (selected)="selected.emit($event)"
        (bookDay)="bookDay.emit($event)"
      />
    }
  `,
})
export class AppointmentsCalendarComponent {
  protected readonly store = inject(AppointmentsStore);
  private readonly appStore = inject(AppStore);
  readonly selected = output<number>();
  readonly bookDay = output<Date>();
  readonly showBookFooter = input(true);

  readonly canSeePendingList = computed(() =>
    canManageAppointmentAmounts(this.appStore.user()?.role ?? ''),
  );
  readonly pendingOpen = signal(false);
  readonly pendingRows = computed(() => this.store.pendingRescheduleItems());

  pendingDateLabel(row: Appointment): string {
    const d = row.appointmentDate;
    if (!d) return 'Sin fecha';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    return `${dd}/${mm}/${d.getFullYear()}`;
  }

  openPending(row: Appointment): void {
    if (row.appointmentDate) {
      this.store.focusCalendarWeek(row.appointmentDate);
    }
    this.selected.emit(row.id);
  }

  readonly weekSpanLabel = computed(() => {
    const v = buildWeekScheduleView(
      this.store.weekMondayIso(),
      this.store.appointmentsByDay(),
      this.store.clientHistoryCounts(),
    );
    return v.spanLabel;
  });
}
