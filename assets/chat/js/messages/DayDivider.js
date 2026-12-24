import moment from 'moment';
import ChatUIMessage from './ChatUIMessage';

/**
 * What a divider for `day` says: "Today", "Yesterday", the weekday and date
 * within the current year, and the full date before it. Days are local, like
 * the timestamps on the messages they sit between.
 */
export function dayLabel(day, now = moment()) {
  const today = now.clone().startOf('day');
  const start = day.clone().startOf('day');
  if (start.isSame(today)) {
    return 'Today';
  }
  if (start.isSame(today.clone().subtract(1, 'day'))) {
    return 'Yesterday';
  }
  return start.year() === today.year()
    ? start.format('dddd, MMMM D')
    : start.format('MMMM D, YYYY');
}

/**
 * A line between the messages of two days in a DM window, so a page of older
 * messages doesn't read as today's. The window places and replaces these; they
 * are not sent or stored anywhere.
 */
export default class DayDivider extends ChatUIMessage {
  constructor(day, now = moment()) {
    super(dayLabel(day, now), ['msg-day-divider']);
    this.isDayDivider = true;
    this.day = day.clone().startOf('day');
    // Unique per day, so the window's duplicate check never confuses it with
    // a message, nor two days with each other.
    this.md5 = `day-divider-${this.day.format('YYYY-MM-DD')}`;
  }

  html() {
    return this.wrap(`<span class="day-divider-label">${this.message}</span>`);
  }

  /** Label it again, for when "Today" has become yesterday. */
  relabel(now = moment()) {
    this.message = dayLabel(this.day, now);
    const label = this.ui?.querySelector('.day-divider-label');
    if (label) {
      label.textContent = this.message;
    }
  }
}
