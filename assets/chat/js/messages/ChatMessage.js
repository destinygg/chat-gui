import moment from 'moment';
import md5 from 'md5';
import ChatUIMessage from './ChatUIMessage';
import MessageTypes from './MessageTypes';
import {
  EmoteFormatter,
  GreenTextFormatter,
  HtmlTextFormatter,
  MentionedUserFormatter,
  UrlFormatter,
  EmbedUrlFormatter,
  BadWordsCensorshipFormatter,
  AmazonAssociatesTagInjector,
  SuspostFormatter,
} from '../formatters';
import { DATE_FORMATS } from '../const';

/**
 * Identifies a chat message by its content.
 *
 * The server computes this same hash to name the message a moderator
 * spotlighted (see `SpotlightKey` in `chat/events/spotlight.go`), so the recipe
 * must stay byte-identical on both sides. Fixture vectors are asserted in
 * `ChatMessage.test.js` and mirrored in `chat/events/spotlight_test.go`.
 *
 * @param {number} timestamp
 * @param {number|undefined} userId
 * @param {string} message
 * @returns {string}
 */
export function messageHash(timestamp, userId, message) {
  return md5(`${timestamp}${userId ?? ''}${message}`);
}

const formatters = new Map();
formatters.set('html', new HtmlTextFormatter());
formatters.set('amazon', new AmazonAssociatesTagInjector());
formatters.set('url', new UrlFormatter());
formatters.set('emote', new EmoteFormatter());
formatters.set('mentioned', new MentionedUserFormatter());
formatters.set('green', new GreenTextFormatter());
formatters.set('sus', new SuspostFormatter());
formatters.set('embed', new EmbedUrlFormatter());
formatters.set('badwordscensor', new BadWordsCensorshipFormatter());

export default class ChatMessage extends ChatUIMessage {
  constructor(
    message,
    timestamp = null,
    type = MessageTypes.CHAT,
    unformatted = false,
  ) {
    super(message);
    this.user = null;
    this.type = type;
    this.continued = false;
    this.timestamp = timestamp ? moment.utc(timestamp).local() : moment();
    this.unformatted = unformatted;
    this.ignored = false;
    this.censorType = null;
    this.watching = null;

    this.generateMessageHash();
  }

  html(chat = null) {
    const classes = [];
    const attr = {};
    if (this.continued) {
      classes.push('msg-continue');
    }
    return this.wrap(
      `${this.buildTime()} ${this.buildMessageTxt(chat)}`,
      classes,
      attr,
    );
  }

  buildMessageTxt(chat) {
    // TODO we strip off the `/me ` of every message -- must be a better way to do this
    let msg =
      this.message.substring(0, 4).toLowerCase() === '/me '
        ? this.message.substring(4)
        : this.message;
    if (!this.unformatted) {
      formatters.forEach((f) => {
        msg = f.format(chat, msg, this);
      });
    }
    return `<span class="text">${msg}</span>`;
  }

  buildTime() {
    const datetime = this.timestamp.format(DATE_FORMATS.FULL);
    const unixtime = this.timestamp.valueOf();
    const label = this.timestamp.format(DATE_FORMATS.TIME);
    return `<time class="time" title="${datetime}" data-unixtimestamp="${unixtime}">${label}</time>`;
  }

  updateTimeFormat() {
    const label = this.timestamp.format(DATE_FORMATS.TIME);
    this.ui.querySelector('time').textContent = label;
  }

  censor(censorType) {
    switch (censorType) {
      case 0: // Remove
        this.ui.classList.remove('censored');
        this.hide();
        break;
      case 1: // Censor
        this.ui.classList.add('censored');
        // Ensure ignored messages aren't unhidden.
        this.hide(this.ignored || false);
        break;
      case 2: // Do nothing
        this.ui.classList.remove('censored');
        this.hide(this.ignored || false);
        break;
      default:
        break;
    }

    this.censorType = censorType;
  }

  ignore(shouldIgnore = true) {
    // Ensure moderated messages remain hidden if they're configured to be
    // removed.
    this.hide(this.censorType === 0 || shouldIgnore);
    this.ignored = shouldIgnore;
  }

  /**
   * Allows for adjusting the message's censorship level when the `showremoved`
   * setting is changed. Otherwise, a message with censor type `2` is
   * indistinguishable from an unmoderated message.
   */
  get moderated() {
    return this.censorType !== null;
  }

  setTag(newTag) {
    const previousTag = this.tag;
    if (previousTag) {
      this.ui.classList.remove('msg-tagged', `msg-tagged-${previousTag}`);
    }

    if (newTag) {
      this.ui.classList.add('msg-tagged', `msg-tagged-${newTag}`);
    }

    this.tag = newTag;
  }

  setTagTitle(newTitle) {
    this.ui.querySelector('.user').title = newTitle;
    this.title = newTitle;
  }

  /**
   * Marks the message as spotlighted by a moderator, or clears it.
   *
   * The class is deliberately `msg-spotlighted` rather than `msg-spotlight`:
   * the event card shown when the spotlight's chip is opened wraps into
   * `msg-spotlight` via `ChatUIMessage.wrap`, and the two must not share a
   * selector.
   *
   * `data-spotlight-key` carries the state back out to the DOM so the user
   * dropdown can tell whether the message it was opened from is spotlighted
   * without having to find the message object.
   *
   * @param {string|null} key
   * @param {string} spotlightedBy
   */
  setSpotlight(key, spotlightedBy) {
    this.spotlightKey = key ?? null;

    // A message can be spotlighted before it renders, or after it has been
    // pruned from the window.
    if (!this.ui) {
      return;
    }

    this.ui.classList.toggle('msg-spotlighted', Boolean(key));
    if (key) {
      this.ui.dataset.spotlightKey = key;
      this.buildSpotlightFrame();
      const info = this.ui.querySelector('.spotlight-frame .event-info');
      if (info && spotlightedBy) {
        const attribution =
          info.querySelector('.spotlight-attribution') ??
          document.createElement('span');
        attribution.className = 'spotlight-attribution';
        attribution.textContent = ` spotlighted by ${spotlightedBy}`;
        info.append(attribution);
      }
    } else {
      delete this.ui.dataset.spotlightKey;
      this.removeSpotlightFrame();
    }
  }

  /**
   * Rebuilds the message as an event card: the timestamp, flairs and username
   * become the header, alongside the spotlight icon, and the message body
   * becomes the card's lower half.
   *
   * The existing nodes are moved rather than rebuilt, so everything that
   * mutates a rendered message in place — censoring, tagging, the timestamp
   * format — keeps finding what it looks for.
   *
   * @private
   */
  buildSpotlightFrame() {
    // An event message already has a frame of its own, and re-asserting a
    // spotlight must not build a second one.
    if (this.ui.querySelector('.event-wrapper')) {
      return;
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'event-wrapper spotlight-frame';

    const top = document.createElement('div');
    top.className = 'event-top';

    const info = document.createElement('span');
    info.className = 'event-info';

    const icon = document.createElement('i');
    icon.className = 'event-icon spotlight';

    const bottom = document.createElement('div');
    bottom.className = 'event-bottom';

    // Everything ahead of the message body is header material — except the
    // action trigger, which belongs to the message rather than to its content
    // and stays where it is, positioned against the message itself.
    const text = this.ui.querySelector('.text');
    for (const node of [...this.ui.childNodes]) {
      if (node.classList?.contains('message-actions-trigger')) {
        continue;
      }
      (node === text ? bottom : info).append(node);
    }

    top.append(info, icon);
    wrapper.append(top, bottom);
    this.ui.append(wrapper);
  }

  /**
   * Returns the message to its flat form, in the order it was built in.
   *
   * @private
   */
  removeSpotlightFrame() {
    // Only unwrap a frame this built — an event message owns its own.
    const wrapper = this.ui.querySelector('.spotlight-frame');
    if (!wrapper) {
      return;
    }

    wrapper.querySelector('.spotlight-attribution')?.remove();
    const header = [...wrapper.querySelector('.event-info').childNodes];
    const body = [...wrapper.querySelector('.event-bottom').childNodes];
    this.ui.append(...header, ...body);
    wrapper.remove();
  }

  highlight(shouldHighlight = true) {
    this.highlighted = shouldHighlight;
    this.ui.classList.toggle('msg-highlight', shouldHighlight);
  }

  /**
   * @param {boolean} isOwn
   */
  setOwnMessage(isOwn) {
    this.ui.classList.toggle('msg-own', isOwn);
    this.isown = isOwn;
  }

  setWatching(user) {
    this.ui.classList.toggle(
      'watching-same',
      user.equalWatching(this.watching),
    );
  }

  /**
   * @param {boolean} isContinued
   */
  setContinued(continued) {
    // Coerced: `toggle` flips the class when its second argument is
    // `undefined`, instead of removing it.
    const isContinued = Boolean(continued);
    this.ui.classList.toggle('msg-continue', isContinued);
    const ctrl = this.ui.querySelector('.ctrl');
    if (ctrl) {
      ctrl.textContent = isContinued ? '' : ': ';
    }

    this.continued = isContinued;
  }

  setTimestamp(timestamp) {
    this.timestamp = moment.utc(timestamp).local();
    this.generateMessageHash();

    const timeElement = this.ui.querySelector('time');
    timeElement.outerHTML = this.buildTime();
  }

  generateMessageHash() {
    this.md5 = messageHash(
      this.timestamp.valueOf(),
      this.user?.id,
      this.message,
    );
  }
}
