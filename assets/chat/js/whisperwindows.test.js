// @ts-nocheck

// The scroll plugin pulls in a CSS import jest can't parse.
jest.mock('./scroll', () => ({ __esModule: true, default: class {} }));
// Imports jest can't load (an ES module, an HTML template). Nothing here uses
// them.
jest.mock('../../views/templates.html', () => '', { virtual: true });
jest.mock('yargs-parser/browser', () => ({
  __esModule: true,
  default: () => ({}),
}));

import Chat from './chat';
import ChatStore from './store';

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
