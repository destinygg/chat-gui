// @ts-nocheck

jest.mock('./scroll', () => ({ __esModule: true, default: class {} }));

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
