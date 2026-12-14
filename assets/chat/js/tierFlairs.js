// The tier flairs' names before flairs.json said which flair each tier
// gives. Used only when it doesn't.
const LEGACY_TIER_FLAIRS = {
  1: 'flair13',
  2: 'flair1',
  3: 'flair3',
  4: 'flair8',
  5: 'flair42',
};

/**
 * The name of the flair a subscription tier gives, or undefined if it gives
 * none. flairs.json says which in each flair's `subscriberTiers`; one that
 * doesn't, or none at all, means the legacy names.
 * @param {number|string} tier 1-5
 * @param {object[]} flairs
 * @returns {string|undefined}
 */
export function tierFlairName(tier, flairs) {
  const tierNumber = Number(tier);
  if (flairs.some((flair) => Array.isArray(flair.subscriberTiers))) {
    return flairs.find((flair) => flair.subscriberTiers?.includes(tierNumber))
      ?.name;
  }
  return LEGACY_TIER_FLAIRS[tierNumber];
}

/**
 * The flair a subscription tier gives, or undefined if it gives none.
 * @param {number|string} tier 1-5
 * @param {object[]} flairs
 * @returns {object|undefined}
 */
export function findTierFlair(tier, flairs) {
  const name = tierFlairName(tier, flairs);
  return name === undefined
    ? undefined
    : flairs.find((flair) => flair.name === name);
}
