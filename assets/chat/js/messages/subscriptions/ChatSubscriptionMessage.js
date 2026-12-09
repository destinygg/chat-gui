import { usernameColorFlair } from '../ChatUserMessage';
import ChatEventMessage from '../ChatEventMessage';
// The tier flairs' names before flairs.json said which flair each tier
// gives. Used only when it doesn't.
const LEGACY_TIER_FLAIRS = {
  1: 'flair13',
  2: 'flair1',
  3: 'flair3',
  4: 'flair8',
  5: 'flair42',
};

export function findTierFlair(tier, flairs) {
  const tierNumber = Number(tier);
  if (flairs.some((flair) => Array.isArray(flair.subscriberTiers))) {
    return flairs.find((flair) => flair.subscriberTiers?.includes(tierNumber));
  }
  const legacyName = LEGACY_TIER_FLAIRS[tierNumber];
  return flairs.find((flair) => flair.name === legacyName);
}

export function getTierStyles(tier, flairs) {
  const tierInfo = findTierFlair(tier, flairs);
  const tierColor = tierInfo?.color;

  const tierClass = tierInfo?.rainbowColor ? `user ${tierInfo.name}` : '';

  return {
    rainbowColor: tierInfo?.rainbowColor,
    tierClass,
    tierColor: tierInfo?.rainbowColor ? '' : tierColor,
  };
}

export default class ChatSubscriptionMessage extends ChatEventMessage {
  constructor(
    message,
    user,
    tier,
    tierLabel,
    amount,
    timestamp,
    expirationTimestamp,
    uuid,
  ) {
    super(message, timestamp, uuid);
    this.user = user;
    this.tier = tier;
    this.tierLabel = tierLabel;
    this.amount = amount;
    this.expirationTimestamp = expirationTimestamp;
  }

  get showsPhoto() {
    return true;
  }

  html(chat = null) {
    const eventTemplate = super.html(chat);

    const { rainbowColor, tierClass, tierColor } = getTierStyles(
      this.tier,
      chat.flairs,
    );

    if (tierColor) {
      eventTemplate.style.borderColor = tierColor;
    }
    if (rainbowColor) {
      eventTemplate.classList.add('rainbow-border');
    }

    const colorFlair = usernameColorFlair(chat.flairs, this.user);

    /** @type HTMLAnchorElement */
    const user = document
      .querySelector('#user-template')
      ?.content.cloneNode(true).firstElementChild;
    user.title = this.title;
    if (colorFlair) {
      user.classList.add(colorFlair.name);
    }
    user.innerText = this.user.displayName;

    const tierLabel = this.tierLabel ?? `Tier ${this.tier}`;

    /** @type HTMLAnchorElement */
    const tier = document
      .querySelector('#tier-template')
      ?.content.cloneNode(true).firstElementChild;
    if (tierClass) {
      tier.classList.add(...tierClass.split(' '));
    }
    tier.style.color = tierColor;
    tier.innerText = tierLabel;

    eventTemplate
      .querySelector('.event-icon')
      .classList.add('subscription-icon');
    eventTemplate.querySelector('.event-info').append(user, tier);

    return eventTemplate;
  }
}
