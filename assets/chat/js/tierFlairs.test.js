import { findTierFlair, tierFlairName } from './tierFlairs';

describe('tierFlairName', () => {
  it('names the flair flairs.json gives the tier', () => {
    const flairs = [
      { name: 'flair3', subscriberTiers: [] },
      { name: 'flair99', subscriberTiers: [3] },
    ];
    expect(tierFlairName(3, flairs)).toBe('flair99');
  });

  it('names nothing when the tier gives no flair', () => {
    const flairs = [{ name: 'flair3', subscriberTiers: [] }];
    expect(tierFlairName(3, flairs)).toBeUndefined();
  });

  it('uses the legacy names when flairs.json has no tiers', () => {
    expect(tierFlairName(3, [{ name: 'flair1' }])).toBe('flair3');
  });

  it('uses the legacy names before flairs.json loads', () => {
    expect(tierFlairName(1, [])).toBe('flair13');
  });
});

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
