import moment from 'moment';
import DayDivider, { dayLabel } from './DayDivider';

const now = moment('2026-11-17T15:00:00');

describe('dayLabel', () => {
  it.each([
    ['2026-11-17T00:01:00', 'Today'],
    ['2026-11-16T23:59:00', 'Yesterday'],
    ['2026-11-10T09:00:00', 'Tuesday, November 10'],
    ['2025-11-10T09:00:00', 'November 10, 2025'],
  ])('labels %s as %s', (time, label) => {
    expect(dayLabel(moment(time), now)).toBe(label);
  });
});

describe('DayDivider', () => {
  it('renders the label as a UI line', () => {
    const divider = new DayDivider(moment('2026-11-16T08:00:00'), now);
    const el = divider.html();
    expect(el.classList.contains('msg-day-divider')).toBe(true);
    expect(el.classList.contains('msg-ui')).toBe(true);
    expect(el.textContent).toBe('Yesterday');
  });

  it('is keyed by its day, so it never matches a message', () => {
    const a = new DayDivider(moment('2026-11-16T08:00:00'), now);
    const b = new DayDivider(moment('2026-11-16T22:00:00'), now);
    const c = new DayDivider(moment('2026-11-15T22:00:00'), now);
    expect(a.md5).toBe(b.md5);
    expect(a.md5).not.toBe(c.md5);
  });
});
