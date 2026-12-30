import { getTierStyles } from './ChatSubscriptionMessage';

describe('getTierStyles', () => {
  it('uses the tier flair for a rainbow class', () => {
    const flairs = [
      { name: 'flair99', subscriberTiers: [5], rainbowColor: true },
    ];
    expect(getTierStyles(5, flairs)).toEqual({
      rainbowColor: true,
      tierClass: 'user flair99',
      tierColor: '',
    });
  });

  it('uses the tier flair for a color', () => {
    const flairs = [
      { name: 'flair99', subscriberTiers: [1], color: '#abcdef' },
    ];
    expect(getTierStyles(1, flairs).tierColor).toBe('#abcdef');
  });
});
