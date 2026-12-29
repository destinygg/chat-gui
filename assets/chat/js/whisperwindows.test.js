// @ts-nocheck

// The scroll plugin pulls in a CSS import jest can't parse.
jest.mock('./scroll', () => ({ __esModule: true, default: class {} }));
// Imports jest can't load (an ES module, an HTML template). Nothing here uses
// them.
jest.mock('../../views/templates.html', () => '', { virtual: true });
// chat.js fetches through the polyfill; route it to whatever a test stubs.
jest.mock('whatwg-fetch', () => ({
  fetch: (...args) => global.fetch(...args),
}));
jest.mock('yargs-parser/browser', () => ({
  __esModule: true,
  default: () => ({}),
}));

import Chat from './chat';
import ChatStore from './store';
import moment from 'moment';
import { MessageBuilder } from './messages';

const KEY = 'chat.whisperwindows';

// The window-management methods only touch `windows`, `whispers`, `user` and
// `authenticated`, so they run against a stand-in rather than a full Chat.
function fakeChat(names = [], active = 'main') {
  const chat = Object.create(Chat.prototype);
  chat.authenticated = true;
  chat.user = { username: 'admin' };
  chat.whispers = new Map();
  chat.windows = new Map();
  ['main', ...names].forEach((name) => {
    chat.windows.set(name, {
      name,
      label: name === 'main' ? '' : name.toUpperCase(),
      visible: name === active,
      destroy: jest.fn(),
    });
  });
  chat.redrawWindowIndicators = jest.fn();
  chat.windowToFront = jest.fn((name) => {
    chat.windows.forEach((w) => {
      w.visible = w.name === name;
    });
    chat.saveWindowState();
  });
  chat.menus = new Map([
    ['whisper-users', { loadFirstPage: jest.fn(() => Promise.resolve()) }],
  ]);
  chat.createConversation = jest.fn((conv, nick, name) => {
    chat.windows.set(name, { name, label: nick, visible: false });
    chat.saveWindowState();
  });
  return chat;
}

beforeEach(() => localStorage.clear());

describe('saveWindowState', () => {
  it('stores the whisper windows in tab order', () => {
    fakeChat(['bob', 'alice'], 'alice').saveWindowState();
    expect(ChatStore.read(KEY)).toEqual({
      username: 'admin',
      windows: [
        { name: 'bob', nick: 'BOB' },
        { name: 'alice', nick: 'ALICE' },
      ],
    });
  });

  it('does nothing when logged out', () => {
    const chat = fakeChat(['bob']);
    chat.authenticated = false;
    chat.saveWindowState();
    expect(ChatStore.read(KEY)).toBeNull();
  });
});

describe('restoreWindowState', () => {
  it('reopens the saved windows behind the main one', () => {
    fakeChat(['bob', 'alice'], 'alice').saveWindowState();
    const chat = fakeChat();
    chat.restoreWindowState();
    expect([...chat.windows.keys()]).toEqual(['main', 'bob', 'alice']);
    expect(chat.createConversation).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'bob' }),
      'BOB',
      'bob',
    );
    expect(chat.windowToFront).not.toHaveBeenCalled();
    expect(chat.windows.get('main').visible).toBe(true);
    expect(ChatStore.read(KEY).windows).toHaveLength(2);
  });

  it("fetches the conversation list, for the tabs' unread counts", async () => {
    fakeChat(['bob']).saveWindowState();
    const chat = fakeChat();
    chat.restoreWindowState();
    await Promise.resolve();
    expect(chat.menus.get('whisper-users').loadFirstPage).toHaveBeenCalled();
    expect(chat.redrawWindowIndicators).toHaveBeenCalled();
  });

  it('fetches nothing with no tabs to restore', () => {
    const chat = fakeChat();
    chat.restoreWindowState();
    expect(
      chat.menus.get('whisper-users').loadFirstPage,
    ).not.toHaveBeenCalled();
  });

  it("ignores another user's windows", () => {
    fakeChat(['bob']).saveWindowState();
    const chat = fakeChat();
    chat.user = { username: 'someoneelse' };
    chat.restoreWindowState();
    expect(chat.createConversation).not.toHaveBeenCalled();
  });

  it('runs once, however often ME arrives', () => {
    fakeChat(['bob']).saveWindowState();
    const chat = fakeChat();
    chat.restoreWindowState();
    chat.windows.delete('bob');
    chat.restoreWindowState();
    expect(chat.createConversation).toHaveBeenCalledTimes(1);
  });
});

describe('closeWindows', () => {
  it('never closes main', () => {
    const chat = fakeChat(['bob']);
    chat.closeWindows(['main', 'bob']);
    expect([...chat.windows.keys()]).toEqual(['main']);
  });

  it('brings `keep` to front when the active window closes', () => {
    const chat = fakeChat(['bob', 'alice', 'carol'], 'carol');
    chat.closeWindows(['carol'], 'bob');
    expect(chat.windowToFront).toHaveBeenCalledTimes(1);
    expect(chat.windowToFront).toHaveBeenCalledWith('bob');
  });

  it('falls back to the last window, and leaves an inactive close alone', () => {
    const chat = fakeChat(['bob', 'alice'], 'alice');
    chat.closeWindows(['bob']);
    expect(chat.windowToFront).not.toHaveBeenCalled();
    chat.closeWindows(['alice']);
    expect(chat.windowToFront).toHaveBeenCalledWith('main');
    expect(ChatStore.read(KEY).windows).toEqual([]);
  });
});

describe('DM window history', () => {
  // Just enough Chat for createConversation and the window it builds.
  function chatWithWindow() {
    const chat = Object.create(Chat.prototype);
    chat.config = { api: { base: 'https://chat.test' } };
    chat.users = new Map();
    chat.taggednicks = new Map();
    chat.settings = new Map([['maxlines', 250]]);
    chat.windows = new Map();
    chat.output = { append: () => {} };
    chat.addWindow = (name, win) => chat.windows.set(name, win);
    chat.menus = new Map([['whisper-users', { decrementUnread: jest.fn() }]]);
    chat.populateMessage = () => {};
    chat.shouldHighlightMessage = () => false;
    chat.addMessage = (message, win) => win.addMessage(chat, message);
    const conv = { unread: 0, open: false };
    chat.createConversation(conv, 'bob', 'bob');
    const win = chat.windows.get('bob');
    win.scrollplugin = { wasPinned: false, update: () => {} };
    win.updateMessages = () => {};
    return { chat, win };
  }

  function line(text, id, timestamp) {
    return {
      text,
      md5: text,
      messageId: id,
      historyTimestamp: timestamp,
      type: 'USER',
      timestamp: moment(timestamp),
      html() {
        const el = document.createElement('div');
        el.textContent = text;
        return el;
      },
      afterRender() {},
      updateTimeFormat() {},
    };
  }

  // A fetch answering each call with the next of `bodies`: an array of
  // entries, an object for the server's error, or an Error to fail parsing.
  function respond(...bodies) {
    global.fetch = jest.fn(() => {
      const body = bodies.shift();
      return Promise.resolve({
        json: () =>
          body instanceof Error ? Promise.reject(body) : Promise.resolve(body),
      });
    });
  }

  // Newest first, as the server sends them.
  function entries(ids) {
    return ids.map((id) => ({
      id,
      from: 'bob',
      message: `m${id}`,
      timestamp: moment('2026-11-17T12:00:00Z')
        .add(id, 'minutes')
        .toISOString(),
    }));
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  const texts = (win) => win.messages.map((m) => m.text);

  beforeEach(() => {
    // Rendering real user messages takes the emote service and more.
    jest
      .spyOn(MessageBuilder, 'historical')
      .mockImplementation((text, user, timestamp) =>
        line(text, undefined, timestamp),
      );
    ['info', 'error'].forEach((kind) =>
      jest.spyOn(MessageBuilder, kind).mockImplementation((text) => ({
        ...line(text),
        type: kind.toUpperCase(),
        into(c, w) {
          w.addMessage(c, this);
          return this;
        },
      })),
    );
  });

  afterEach(() => {
    delete global.fetch;
    jest.restoreAllMocks();
  });

  it('puts the first page above whispers that came first, without repeats', async () => {
    const { chat, win } = chatWithWindow();
    // bob whispered while the window sat hidden.
    win.addMessage(chat, line('live', 3, '2026-11-17T12:03:00Z'));
    // The page has the live one too.
    respond(entries([3, 2, 1]));
    win.show();
    await settle();
    const ids = win.messages
      .filter((m) => m.type === 'USER')
      .map((m) => m.messageId);
    expect(ids).toEqual([1, 2, 3]);
  });

  it("shows the server's error as it is", async () => {
    const { win } = chatWithWindow();
    respond({ error: 'User does not exist.' });
    win.show();
    await settle();
    expect(texts(win)).toContain('User does not exist.');
  });

  it('shows its own text for an error that is not for people', async () => {
    const { win } = chatWithWindow();
    respond(new SyntaxError(`Unexpected token '<'`));
    win.show();
    await settle();
    expect(texts(win)).toContain('Failed to load messages :(');
  });

  it('stops filling the view after an older page fails', async () => {
    const { win } = chatWithWindow();
    const page = [...Array(25).keys()].map((i) => 100 - i);
    // The first page doesn't fill the view (jsdom measures nothing), so it
    // asks for the next, which fails; more would follow without the stop.
    respond(entries(page), new SyntaxError('bad'), entries(page));
    win.show();
    for (let i = 0; i < 5; i += 1) {
      await settle();
    }
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(texts(win)[0]).toBe('Failed to load older messages :(');
  });

  it('fills the view when shown again, if a page came in while hidden', async () => {
    const { win } = chatWithWindow();
    win.ui = { show() {}, hide() {} };
    const page = [...Array(25).keys()].map((i) => 100 - i);
    respond(entries(page), entries([50]));
    win.show();
    // Hidden before the page arrives: it can't tell if it fills the view.
    win.hide();
    await settle();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    win.show();
    await settle();
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(texts(win)).toContain('m50');
  });

  it('loads trimmed lines again, even from the start of the conversation', async () => {
    const { chat, win } = chatWithWindow();
    win.ui = { show() {}, hide() {} };
    // The whole conversation: short of a page, so its start is reached.
    respond(entries([3, 2, 1]), entries([1]));
    win.show();
    await settle();
    expect(texts(win)[0]).toBe('This is the beginning of the conversation.');
    // Back at the bottom, new whispers push the oldest lines out.
    win.maxlines = 5;
    win.scrollplugin.wasPinned = true;
    ['a', 'b', 'c'].forEach((t, i) =>
      win.addMessage(chat, line(t, 10 + i, '2026-11-17T13:00:00Z')),
    );
    win.cleanup();
    expect(texts(win)).not.toContain('m1');
    win.emit('scrolltop');
    await settle();
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(texts(win)).toContain('m1');
  });

  it('clears the error when an older page is tried again', async () => {
    const { win } = chatWithWindow();
    const page = [...Array(25).keys()].map((i) => 100 - i);
    respond(entries(page), new SyntaxError('bad'), entries([50]));
    win.show();
    for (let i = 0; i < 5; i += 1) {
      await settle();
    }
    win.emit('scrolltop');
    await settle();
    expect(texts(win)).not.toContain('Failed to load older messages :(');
    expect(texts(win)).toContain('m50');
  });
});
