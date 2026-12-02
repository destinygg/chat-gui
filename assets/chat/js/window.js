import $ from 'jquery';
import { throttle } from 'throttle-debounce';
import ChatScrollPlugin from './scroll';
import EventEmitter from './emitter';
import { MessageTypes } from './messages';
import DayDivider from './messages/DayDivider';

const tagcolors = [
  'green',
  'yellow',
  'orange',
  'purple',
  'blue',
  'sky',
  'lime',
  'pink',
];

class ChatWindow extends EventEmitter {
  constructor(name, type = '', label = '') {
    super();
    this.name = name;
    this.label = label;
    this.maxlines = 0;
    this.linecount = 0;
    this.locks = 0;
    this.scrollplugin = null;
    this.visible = false;
    this.tag = null;
    this.lastmessage = null;
    this.messages = [];
    // Whether lines between days are kept (DM windows, where history spans
    // days and every line otherwise shows only a time).
    this.dayDividers = false;
    this.ui = $(
      `<div id="chat-win-${name}" class="chat-output ${type}" style="display: none;">` +
        `<div class="chat-lines"></div>` +
        `<div class="chat-scroll-notify">More messages below</div>` +
        `</div>`,
    );
    this.lines = this.ui.get(0).querySelector('.chat-lines');
  }

  destroy() {
    // Anything still loading into a closed window checks this and stops.
    this.hide();
    this.ui.remove();
    this.scrollplugin.destroy();
    return this;
  }

  into(chat) {
    const normalized = this.name.toLowerCase();
    this.maxlines = chat.settings.get('maxlines');
    this.scrollplugin = new ChatScrollPlugin(
      this.lines,
      this.lines.parentElement,
    );
    this.scrollplugin.onScrollTop = () => this.emit('scrolltop');
    this.tag =
      chat.taggednicks.get(normalized) ||
      tagcolors[Math.floor(Math.random() * tagcolors.length)];
    chat.output.append(this.ui);
    chat.addWindow(normalized, this);
    return this;
  }

  show() {
    if (!this.visible) {
      this.visible = true;
      // The day may have changed since the window was last looked at.
      this.relabelDayDividers();
      // Shown first, so listeners can measure it.
      this.ui.show();
      this.emit('show');
    }
  }

  hide() {
    if (this.visible) {
      this.visible = false;
      this.emit('hide');
      this.ui.hide();
    }
  }

  addMessage(chat, message) {
    if (this.needsDividerBefore(message)) {
      // A new day makes the last one "Yesterday".
      this.relabelDayDividers();
      const divider = new DayDivider(message.timestamp);
      divider.ui = divider.html();
      this.lines.append(divider.ui);
      this.messages.push(divider);
      this.linecount += 1;
      // A new day starts a new group, whoever spoke last.

      message.continued = false;
    }

    message.ui = message.html(chat);
    message.afterRender(chat);

    this.lines.append(message.ui);
    this.messages.push(message);
    this.lastmessage = message;

    this.linecount += 1;
    this.cleanupThrottle();
  }

  relabelDayDividers() {
    this.messages.forEach((m) => m.isDayDivider && m.relabel());
  }

  /** Whether an appended `message` opens a new day. */
  needsDividerBefore(message) {
    if (!this.dayDividers || message.type !== MessageTypes.USER) {
      return false;
    }
    for (let i = this.messages.length - 1; i >= 0; i -= 1) {
      if (this.messages[i].type === MessageTypes.USER) {
        return !this.messages[i].timestamp.isSame(message.timestamp, 'day');
      }
    }
    return true;
  }

  /**
   * Replace every day divider: one above the first message of each day. Run
   * after older messages go in at the top or old ones are trimmed, either of
   * which can move where the days start; also refreshes "Today"/"Yesterday".
   */
  refreshDayDividers() {
    const messages = [];
    let removed = 0;
    let added = 0;
    let lastDay = null;
    this.messages.forEach((message) => {
      if (message.isDayDivider) {
        message.ui?.remove();
        removed += 1;
        return;
      }
      if (message.type === MessageTypes.USER && message.ui) {
        if (!lastDay || !lastDay.isSame(message.timestamp, 'day')) {
          const divider = new DayDivider(message.timestamp);
          divider.ui = divider.html();
          message.ui.before(divider.ui);
          messages.push(divider);
          added += 1;
        }
        lastDay = message.timestamp;
      }
      messages.push(message);
    });
    this.messages = messages;
    this.linecount += added - removed;
  }

  /**
   * Insert older messages above the loaded history, keeping the reader's place.
   * `messages` are in chronological order and already prepared by the chat.
   * With `keepPosition` false the view isn't scrolled to make up for them, so
   * a reader at the top sees them.
   */
  prependMessages(chat, messages, keepPosition = true) {
    if (messages.length === 0) {
      return;
    }
    const anchor =
      this.messages.find((m) => m.historyTimestamp || m.isDayDivider)?.ui ??
      null;
    const viewport = this.lines;
    const before = viewport.scrollHeight;

    const fragment = document.createDocumentFragment();
    messages.forEach((message) => {
      message.ui = message.html(chat);
      fragment.append(message.ui);
    });
    if (anchor && anchor.parentNode === viewport) {
      viewport.insertBefore(fragment, anchor);
    } else {
      viewport.prepend(fragment);
    }
    messages.forEach((message) => message.afterRender(chat));

    const index = anchor ? this.messages.findIndex((m) => m.ui === anchor) : 0;
    this.messages.splice(Math.max(index, 0), 0, ...messages);
    this.linecount += messages.length;
    if (this.dayDividers) {
      this.refreshDayDividers();
    }

    // Grouping and hiding lines changes their height, so measure after it.
    this.updateMessages(chat);
    if (keepPosition) {
      viewport.scrollTop += viewport.scrollHeight - before;
    }
  }

  /**
   * Take one message out of the window. With `keepPosition` the view is
   * scrolled to make up for its height, for a message above what is being read.
   */
  removeMessage(message, keepPosition = false) {
    if (!this.messages.includes(message)) {
      return;
    }
    const viewport = this.lines;
    const before = viewport.scrollHeight;
    message.ui?.remove();
    this.messages = this.messages.filter((m) => m !== message);
    this.linecount -= 1;
    if (this.lastmessage === message) {
      this.lastmessage = this.messages[this.messages.length - 1] ?? null;
    }
    if (keepPosition) {
      viewport.scrollTop -= before - viewport.scrollHeight;
    }
  }

  /** The server timestamp of the oldest loaded history message, if any. */
  oldestHistoryTimestamp() {
    return this.messages.find((m) => m.historyTimestamp)?.historyTimestamp;
  }

  containsMessage(message) {
    return this.messages.find((msg) => {
      if (msg.type === MessageTypes.EMOTE) {
        return msg.containsMessage(message);
      }
      return msg.md5 === message.md5;
    });
  }

  getlines(sel) {
    return this.lines.querySelectorAll(sel);
  }

  removelines(sel) {
    const remove = this.lines.querySelectorAll(sel);
    this.linecount -= remove.length;
    remove.forEach((element) => {
      element.remove();
    });
  }

  update(forcePin) {
    this.scrollplugin.update(forcePin);
  }

  // Rid excess chat lines if the chat is pinned
  // Get the scroll position before adding the new line / removing old lines
  cleanup() {
    if (this.scrollplugin.wasPinned) {
      const lines = [...this.lines.children];
      if (lines.length >= this.maxlines) {
        const remove = lines.slice(0, lines.length - this.maxlines);
        this.linecount -= remove.length;
        remove.forEach((element) => {
          element.remove();
        });

        this.messages = this.messages.slice(lines.length - this.maxlines);
        if (this.dayDividers) {
          this.refreshDayDividers();
        }
        if (remove.length > 0) {
          this.emit('trim');
        }
      }
    }
  }

  isScrollPinned() {
    return this.scrollplugin.pinned;
  }

  scrollBottom() {
    this.scrollplugin.scrollBottom();
  }

  /**
   * Use chat state (settings and authentication data) to update the messages in
   * this window.
   */
  updateMessages(chat) {
    for (const [i, message] of this.messages.entries()) {
      if (message.type !== MessageTypes.UI) {
        message.updateTimeFormat();
      }

      if (message.user?.isSystem()) {
        continue;
      }

      const username = message.user?.username;

      if (
        ![
          MessageTypes.UI,
          MessageTypes.INFO,
          MessageTypes.ERROR,
          MessageTypes.STATUS,
        ].includes(message.type)
      ) {
        message.ignore(chat.ignored(username, message.message));
      }

      if (username) {
        message.setOwnMessage(username === chat.user.username);
        message.highlight(chat.shouldHighlightMessage(message));
        if (message.type === MessageTypes.USER) {
          message.setContinued(this.isContinued(message, this.messages[i - 1]));
          message.setSlashMe(message.slashme);
          message.setTag(chat.taggednicks.get(username));
        }
        message.setTagTitle(chat.taggednotes.get(username) ?? '');
        message.setWatching(chat.user);

        if (message.moderated) {
          message.censor(parseInt(chat.settings.get('showremoved') || '1', 10));
        }
      }
    }
  }

  removeLastMessage() {
    this.lastmessage.remove();
    this.messages = this.messages.filter((m) => m !== this.lastmessage);
  }

  /**
   * @param {ChatMessage} message
   * @param {ChatMessage} lastMessage
   * @returns {boolean}
   */
  isContinued(message, lastMessage = this.lastmessage) {
    // Always a boolean: `setContinued` hands it to `classList.toggle`, which
    // flips the class when given `undefined` rather than removing it.
    return Boolean(
      lastMessage &&
      !lastMessage.target &&
      lastMessage.user &&
      (!lastMessage.ignored || lastMessage.continued) && // messages should not appear as "continued" if the previous message is ignored and was the start of the thread
      lastMessage.user.username === message.user.username,
    );
  }

  cleanupThrottle = throttle(50, this.cleanup);
}

export default ChatWindow;
