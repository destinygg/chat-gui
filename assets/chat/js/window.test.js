// @ts-nocheck

jest.mock('./scroll', () => ({ __esModule: true, default: class {} }));

import moment from 'moment';
import ChatWindow from './window';

// Just enough of a message for ChatWindow: it renders, reports a type, and
// gets the per-user state updateMessages writes back.
function message(text, historyTimestamp = undefined) {
  return {
    text,
    historyTimestamp,
    type: 'INFO',
    html() {
      const el = document.createElement('div');
      el.textContent = text;
      return el;
    },
    afterRender() {},
    updateTimeFormat() {},
  };
}

function setup() {
  const win = new ChatWindow('bob');
  // What `into` would attach; not pinned, so nothing is trimmed.
  win.scrollplugin = { wasPinned: false };
  const chat = {};
  [message('header'), message('m3', 't3'), message('m4', 't4')].forEach((m) =>
    win.addMessage(chat, m),
  );
  return { win, chat };
}

describe('ChatWindow.prependMessages', () => {
  it('inserts above the loaded history, below the header lines', () => {
    const { win, chat } = setup();
    win.prependMessages(chat, [message('m1', 't1'), message('m2', 't2')]);
    const order = ['header', 'm1', 'm2', 'm3', 'm4'];
    expect([...win.lines.children].map((e) => e.textContent)).toEqual(order);
    expect(win.messages.map((m) => m.text)).toEqual(order);
    expect(win.linecount).toBe(5);
  });

  it('pages from the oldest history message still loaded', () => {
    const { win, chat } = setup();
    expect(win.oldestHistoryTimestamp()).toBe('t3');
    win.prependMessages(chat, [message('m2', 't2')]);
    expect(win.oldestHistoryTimestamp()).toBe('t2');
  });

  it('keeps the reader where they were', () => {
    const { win, chat } = setup();
    let height = 1000;
    Object.defineProperty(win.lines, 'scrollHeight', { get: () => height });
    win.lines.scrollTop = 5;
    const older = message('m2', 't2');
    const { html } = older;
    older.html = () => {
      height += 300;
      return html.call(older);
    };
    win.prependMessages(chat, [older]);
    expect(win.lines.scrollTop).toBe(305);
  });

  it('can leave the view alone, so a line lands where the reader is', () => {
    const { win, chat } = setup();
    let height = 1000;
    Object.defineProperty(win.lines, 'scrollHeight', { get: () => height });
    win.lines.scrollTop = 0;
    const loading = message('Loading...');
    const { html } = loading;
    loading.html = () => {
      height += 20;
      return html.call(loading);
    };
    win.prependMessages(chat, [loading], false);
    expect(win.lines.scrollTop).toBe(0);
    expect(win.lines.children[1].textContent).toBe('Loading...');
  });
});

describe('ChatWindow.removeMessage', () => {
  it('takes the message out of the DOM and the list', () => {
    const { win } = setup();
    const [, m3, m4] = win.messages;
    win.removeMessage(m4);
    expect([...win.lines.children].map((e) => e.textContent)).toEqual([
      'header',
      'm3',
    ]);
    expect(win.messages).toHaveLength(2);
    expect(win.linecount).toBe(2);
    expect(win.lastmessage).toBe(m3);
  });

  it('ignores a message that is not in the window', () => {
    const { win } = setup();
    win.removeMessage(message('stray'));
    expect(win.messages).toHaveLength(3);
  });
});

// A user message with the state updateMessages reads and writes, from `time`.
function userMessage(text, time, historyTimestamp = time) {
  return {
    ...message(text, historyTimestamp),
    type: 'USER',
    timestamp: moment(time),
    user: { username: 'alice', isSystem: () => false },
    ignore() {},
    setOwnMessage() {},
    highlight() {},
    // As ChatMessage does it, so a non-boolean shows up as a flipped class.
    setContinued(continued) {
      this.ui.classList.toggle('msg-continue', continued);
      this.continued = continued;
    },
    setSlashMe() {},
    setTag() {},
    setTagTitle() {},
    setWatching() {},
  };
}

function dmSetup() {
  const win = new ChatWindow('alice');
  win.scrollplugin = { wasPinned: false };
  win.dayDividers = true;
  const chat = {
    user: { username: 'admin' },
    ignored: () => false,
    shouldHighlightMessage: () => false,
    taggednicks: new Map(),
    taggednotes: new Map(),
  };
  const lines = () =>
    [...win.lines.children].map((e) =>
      e.classList.contains('msg-day-divider')
        ? `-- ${e.textContent}`
        : e.textContent,
    );
  return { win, chat, lines };
}

describe('day dividers', () => {
  it('opens each day of appended messages with a divider', () => {
    const { win, chat, lines } = dmSetup();
    win.addMessage(chat, message('Loading...'));
    win.addMessage(chat, userMessage('a', '2025-03-01T10:00:00'));
    win.addMessage(chat, userMessage('b', '2025-03-01T23:00:00'));
    win.addMessage(chat, userMessage('c', '2025-03-02T01:00:00'));
    expect(lines()).toEqual([
      'Loading...',
      '-- March 1, 2025',
      'a',
      'b',
      '-- March 2, 2025',
      'c',
    ]);
    expect(win.linecount).toBe(6);
  });

  it('starts a new group on a new day, whoever spoke last', () => {
    const { win, chat } = dmSetup();
    win.addMessage(chat, userMessage('a', '2025-03-01T23:00:00'));
    const next = userMessage('b', '2025-03-02T01:00:00');
    next.continued = true;
    win.addMessage(chat, next);
    expect(next.continued).toBe(false);
  });

  it('redraws them when older messages go in on top', () => {
    const { win, chat, lines } = dmSetup();
    win.addMessage(chat, userMessage('c', '2025-03-02T09:00:00'));
    win.prependMessages(chat, [
      message('This is the beginning of the conversation.'),
      userMessage('a', '2025-03-01T09:00:00'),
      userMessage('b', '2025-03-02T08:00:00'),
    ]);
    expect(lines()).toEqual([
      'This is the beginning of the conversation.',
      '-- March 1, 2025',
      'a',
      '-- March 2, 2025',
      'b',
      'c',
    ]);
    expect(win.messages.filter((m) => m.isDayDivider)).toHaveLength(2);
    expect(win.linecount).toBe(6);
  });

  it('puts older messages and their notices above the first divider', () => {
    const { win, chat, lines } = dmSetup();
    win.addMessage(chat, userMessage('b', '2025-03-02T09:00:00'));
    win.prependMessages(chat, [message('Loading...')], false);
    expect(lines()).toEqual(['Loading...', '-- March 2, 2025', 'b']);
  });

  it('stays out of windows that have not asked for them', () => {
    const { win, chat, lines } = dmSetup();
    win.dayDividers = false;
    win.addMessage(chat, userMessage('a', '2025-03-01T10:00:00'));
    win.addMessage(chat, userMessage('b', '2025-03-02T10:00:00'));
    expect(lines()).toEqual(['a', 'b']);
  });

  // The divider has no user, which isContinued used to answer with
  // `undefined`; toggled onto the class, that flipped it on and off.
  it('never groups the first message of a day with the line above', () => {
    const { win, chat } = dmSetup();
    win.addMessage(chat, userMessage('c', '2025-03-03T09:00:00'));
    const older = [
      userMessage('a', '2025-03-01T09:00:00'),
      userMessage('b', '2025-03-02T09:00:00'),
    ];
    win.prependMessages(chat, older);
    win.updateMessages(chat);
    const continued = [...win.lines.querySelectorAll('.msg-continue')];
    expect(continued).toEqual([]);
    expect(win.isContinued(older[1], win.messages[2])).toBe(false);
  });
});

describe('ChatWindow.destroy', () => {
  it('leaves the window not visible, so loads in flight stop paging', () => {
    const { win } = setup();
    win.scrollplugin = { destroy: jest.fn() };
    win.show();
    const hidden = jest.fn();
    win.on('hide', hidden);
    win.destroy();
    expect(win.visible).toBe(false);
    expect(hidden).toHaveBeenCalled();
  });
});

describe('day divider labels', () => {
  afterEach(() => jest.useRealTimers());

  it('turn "Today" into "Yesterday" when a new day starts', () => {
    jest.useFakeTimers({ now: new Date('2026-11-16T22:00:00') });
    const { win, chat, lines } = dmSetup();
    win.addMessage(chat, userMessage('a', '2026-11-16T21:00:00'));
    jest.setSystemTime(new Date('2026-11-17T00:30:00'));
    win.addMessage(chat, userMessage('b', '2026-11-17T00:30:00'));
    expect(lines()).toEqual(['-- Yesterday', 'a', '-- Today', 'b']);
  });

  it('catch up when the window is shown again', () => {
    jest.useFakeTimers({ now: new Date('2026-11-16T22:00:00') });
    const { win, chat, lines } = dmSetup();
    win.ui = { show() {}, hide() {} };
    win.addMessage(chat, userMessage('a', '2026-11-16T21:00:00'));
    jest.setSystemTime(new Date('2026-11-17T09:00:00'));
    win.show();
    expect(lines()).toEqual(['-- Yesterday', 'a']);
  });
});

describe('ChatWindow.prependMessages keeping the reader in place', () => {
  it('measures after the inserted lines are grouped and hidden', () => {
    const { win, chat } = setup();
    let height = 100;
    Object.defineProperty(win.lines, 'scrollHeight', {
      get: () => height,
    });
    win.lines.scrollTop = 0;
    // Stands in for grouping, which shrinks the lines it just put in.
    win.updateMessages = () => {
      height = 130;
    };
    height = 100;
    const added = message('m1', 't1');
    const { html } = added;
    added.html = () => {
      height = 150;
      return html();
    };
    win.prependMessages(chat, [added]);
    expect(win.lines.scrollTop).toBe(30);
  });
});
