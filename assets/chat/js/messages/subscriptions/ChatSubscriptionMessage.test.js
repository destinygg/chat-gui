import { findTierFlair, getTierStyles } from './ChatSubscriptionMessage';

describe('findTierFlair', () => {
  it('finds the flair flairs.json gives the tier', () => {
    const flairs = [
      { name: 'flair3', subscriberTiers: [] },
      { name: 'flair99', subscriberTiers: [3], color: '#123456' },
    ];
    expect(findTierFlair(3, flairs).name).toBe('flair99');
  });

  it('accepts the tier as a string', () => {
    const flairs = [{ name: 'flair99', subscriberTiers: [2] }];
    expect(findTierFlair('2', flairs).name).toBe('flair99');
  });

  it('finds nothing when the tier gives no flair', () => {
    const flairs = [{ name: 'flair3', subscriberTiers: [] }];
    expect(findTierFlair(3, flairs)).toBeUndefined();
  });

  it('falls back to the legacy names when flairs.json has no tiers', () => {
    const flairs = [{ name: 'flair3' }, { name: 'flair1' }];
    expect(findTierFlair(3, flairs).name).toBe('flair3');
  });
});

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
