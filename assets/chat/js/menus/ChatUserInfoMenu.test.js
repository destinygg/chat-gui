// @ts-nocheck

// The scroll plugin pulls in a CSS import that jest can't parse, and this menu
// never uses it in these tests (no `.scrollable` in the fixture). Stub it so the
// import chain stays JS-only.
jest.mock('../scroll', () => ({ __esModule: true, default: class {} }));

import $ from 'jquery';
import ChatMenu from './ChatMenu';
import ChatUserInfoMenu from './ChatUserInfoMenu';
import ChatUser from '../user';
import { MessageBuilder, MessageTypes } from '../messages';
import ChatUserMessage from '../messages/ChatUserMessage';

// A minimal `.user-info` subtree containing the subheader rows that
// `renderUserDetails` reads. `.scrollable` is intentionally omitted so the base
// menu skips building a scroll plugin.
const MENU_HTML = `
  <div id="chat-user-info">
    <div class="toolbar"><span>User Info</span></div>
    <div class="user-identity">
      <a class="user-identity-link"><span class="username"></span></a>
    </div>
    <div class="user-info">
      <h5 class="watching-subheader"></h5>
      <h5 class="date-subheader"></h5>
      <h5 class="age-subheader"></h5>
      <h5 class="gender-subheader"></h5>
      <h5 class="bio-subheader"></h5>
      <h5 class="flairs-subheader"></h5>
      <div class="flairs"></div>
    </div>
  </div>`;

function makeMenu() {
  const ui = $(MENU_HTML);
  const chat = {
    output: $('<div></div>'),
    source: { on: () => {} },
    user: { hasModPowers: () => false },
    config: {
      dggOrigin: 'https://www.destiny.gg',
      profilePhotos: { alien: 'https://cdn.destiny.gg/img/alien.png' },
    },
    bigscreenPath: '/bigscreen',
    isBigscreenEmbed: () => false,
    isDesktop: false,
    flairsMap: new Map(),
  };
  const menu = new ChatUserInfoMenu(ui, $('<div></div>'), chat);
  return { menu, ui };
}

describe('ChatUserInfoMenu dismissal', () => {
  it('is not closed by an interaction elsewhere', () => {
    const { menu } = makeMenu();
    const chat = { menus: new Map([['user-info', menu]]) };
    menu.show();

    ChatMenu.closeMenus(chat);
    expect(menu.visible).toBe(true);

    // Its own close control still hides it, and so does ESC.
    ChatMenu.closeMenus(chat, { all: true });
    expect(menu.visible).toBe(false);
  });
});

describe('ChatUserInfoMenu.renderUserDetails', () => {
  it('renders age, gender, and bio with mapped labels when set', () => {
    const { menu, ui } = makeMenu();

    menu.renderUserDetails(
      new ChatUser({
        nick: 'Destiny',
        gender: 'nonbinary',
        age: '18-24',
        bio: 'gaming <b>weow</b>',
      }),
      '',
    );

    const age = ui.find('h5.age-subheader')[0];
    const gender = ui.find('h5.gender-subheader')[0];
    const bio = ui.find('h5.bio-subheader')[0];

    expect(age.style.display).toBe('');
    expect(age.textContent).toBe('Age: 18-24');
    expect(gender.style.display).toBe('');
    expect(gender.textContent).toBe('Gender: Nonbinary');
    // Bio is rendered as a text node, so markup is shown literally, not parsed.
    expect(bio.style.display).toBe('');
    expect(bio.textContent).toBe('Bio: gaming <b>weow</b>');
    expect(bio.querySelector('b')).toBeNull();
  });

  it('hides each row when its field is unset', () => {
    const { menu, ui } = makeMenu();

    menu.renderUserDetails(new ChatUser({ nick: 'Blank' }), '');

    expect(ui.find('h5.age-subheader')[0].style.display).toBe('none');
    expect(ui.find('h5.gender-subheader')[0].style.display).toBe('none');
    expect(ui.find('h5.bio-subheader')[0].style.display).toBe('none');
  });

  it('falls back to the raw value for an unknown gender/age', () => {
    const { menu, ui } = makeMenu();

    menu.renderUserDetails(
      new ChatUser({ nick: 'Future', gender: 'agender', age: '65+' }),
      '',
    );

    expect(ui.find('h5.gender-subheader')[0].textContent).toBe(
      'Gender: agender',
    );
    expect(ui.find('h5.age-subheader')[0].textContent).toBe('Age: 65+');
  });
});

describe('ChatUserInfoMenu watching row', () => {
  function renderWatching(watching) {
    const { menu, ui } = makeMenu();
    menu.renderUserDetails(new ChatUser({ nick: 'Viewer', watching }), '');
    return ui.find('h5.watching-subheader')[0];
  }

  it('names the channel when it is known, and links to the embed', () => {
    const row = renderWatching({
      platform: 'youtube',
      id: 'jG6DCSZQydU',
      displayName: 'Destiny',
    });

    expect(row.textContent).toBe('Watching: Destiny on youtube');
    expect(row.querySelector('a').getAttribute('href')).toBe(
      'https://www.destiny.gg/bigscreen#youtube/jG6DCSZQydU',
    );
  });

  it.each([{}, { displayName: null }])(
    'falls back to the ID without a name (%p)',
    (extra) => {
      const row = renderWatching({
        platform: 'youtube',
        id: 'jG6DCSZQydU',
        ...extra,
      });

      expect(row.textContent).toBe('Watching: jG6DCSZQydU on youtube');
    },
  );

  it('shows markup in a channel name literally', () => {
    const row = renderWatching({
      platform: 'youtube',
      id: 'jG6DCSZQydU',
      displayName: '<img src=x> & co',
    });

    expect(row.textContent).toBe('Watching: <img src=x> & co on youtube');
    expect(row.querySelector('img')).toBeNull();
  });
});

describe('ChatUserInfoMenu highlight action', () => {
  const MENU_WITH_ACTIONS = `
    <div id="chat-user-info">
      <div class="toolbar"><span></span></div>
      <div class="actions">
        <div class="action-buttons">
          <a id="highlight-user-btn" class="chat-tool-btn"></a>
        </div>
      </div>
    </div>`;

  const MESSAGE = `
    <div class="msg-chat msg-user" data-username="cake" data-mentioned="destiny">
      <a class="user">Cake</a>
      <span class="text">hey <span class="chat-user">Destiny</span></span>
    </div>`;

  const USER_ENTRY = `
    <div class="user-entry" data-username="destiny">
      <span class="user">Destiny</span>
    </div>`;

  function setup() {
    const ui = $(MENU_WITH_ACTIONS);
    const userfocus = {
      toggleElement: jest.fn(),
      toggleFocus: jest.fn(),
      isFocusedOn: () => false,
    };
    const chat = {
      output: $('<div></div>'),
      source: { on: () => {} },
      user: { hasModPowers: () => false },
      userfocus,
    };
    const menu = new ChatUserInfoMenu(ui, $('<div></div>'), chat);

    // Opening the menu for real also loads the user and their history, none of
    // which matters to what the highlight button acts on.
    jest.spyOn(menu, 'setActionsVisibility').mockImplementation(() => {});
    jest.spyOn(menu, 'addContent').mockImplementation(() => {});
    jest.spyOn(menu, 'position').mockImplementation(() => {});
    jest.spyOn(menu, 'show').mockImplementation(() => {});

    return { menu, ui, userfocus };
  }

  // The nick is passed rather than left to `showUser`'s default, which reads
  // `innerText` — jsdom doesn't implement it.
  const openFrom = (menu, element, container, nick) =>
    menu.showUser({ currentTarget: element }, $(container), nick);

  // The regression this guards: highlighting from a mention used to keep the
  // message the mention sits in visible. Focusing the nick alone dimmed it.
  it('highlights through the mention it was opened from', () => {
    const { menu, ui, userfocus } = setup();
    const message = $(MESSAGE);
    const mention = message.find('.chat-user')[0];

    openFrom(menu, mention, message, 'destiny');
    ui.find('#highlight-user-btn').trigger('click');

    expect(userfocus.toggleElement).toHaveBeenCalledWith(mention);
    expect(userfocus.toggleFocus).not.toHaveBeenCalled();
  });

  it("highlights through the author's username it was opened from", () => {
    const { menu, ui, userfocus } = setup();
    const message = $(MESSAGE);
    const author = message.find('.user')[0];

    openFrom(menu, author, message, 'cake');
    ui.find('#highlight-user-btn').trigger('click');

    expect(userfocus.toggleElement).toHaveBeenCalledWith(author);
  });

  // A user list entry has never gone through `toggleElement` — a click on one
  // focused its nick — and it would clear focus rather than set it.
  it('highlights by nick when opened from a user list entry', () => {
    const { menu, ui, userfocus } = setup();
    const entry = $(USER_ENTRY)[0];

    openFrom(menu, entry, entry, 'destiny');
    ui.find('#highlight-user-btn').trigger('click');

    expect(userfocus.toggleFocus).toHaveBeenCalledWith('destiny');
    expect(userfocus.toggleElement).not.toHaveBeenCalled();
  });

  it('forgets the username once opened from something else', () => {
    const { menu, ui, userfocus } = setup();
    const message = $(MESSAGE);
    const entry = $(USER_ENTRY)[0];

    openFrom(menu, message.find('.chat-user')[0], message, 'destiny');
    openFrom(menu, entry, entry, 'destiny');
    ui.find('#highlight-user-btn').trigger('click');

    expect(userfocus.toggleElement).not.toHaveBeenCalled();
    expect(userfocus.toggleFocus).toHaveBeenCalledWith('destiny');
  });
});

describe('ChatUserInfoMenu message history', () => {
  const MENU_WITH_MESSAGES = `
    <div id="chat-user-info">
      <div class="toolbar"><span></span></div>
      <div class="user-info">
        <h5 class="last-message-subheader"></h5>
        <h5 class="tag-subheader"></h5>
        <div class="content">
          <div class="message-history-status"></div>
          <div class="no-messages-notice"></div>
          <div class="messages"></div>
        </div>
      </div>
    </div>`;

  afterEach(() => jest.restoreAllMocks());

  it("drops a history that lands after another user's menu opened", async () => {
    let resolveHistory;
    const history = new Promise((resolve) => {
      resolveHistory = resolve;
    });
    const chat = {
      output: $('<div></div>'),
      source: { on: () => {} },
      user: { hasModPowers: () => false },
      users: new Map(),
      taggednotes: new Map(),
      userInfoService: {
        getUserInfo: async () => ({ nick: 'Cake', features: [] }),
      },
      userMessageService: { getUserMessages: () => history },
    };
    const menu = new ChatUserInfoMenu(
      $(MENU_WITH_MESSAGES),
      $('<div></div>'),
      chat,
    );
    menu.scrollplugin = { scrollBottom: () => {}, reset: () => {} };

    // Rendering a message for real runs every formatter, which needs far more
    // of the chat than this. What matters here is whether it's rendered at all.
    const message = jest
      .spyOn(MessageBuilder, 'message')
      .mockImplementation(() => ({ html: () => '<div></div>' }));
    jest.spyOn(menu, 'renderUserDetails').mockImplementation(() => {});
    jest.spyOn(menu, 'setActionsVisibility').mockImplementation(() => {});

    // Opened from a user list entry, which carries no username for
    // `addContent` to read through `innerText` — jsdom doesn't implement it.
    menu.clickedNick = 'cake';
    menu.addContent($('<div class="user-entry"></div>'));
    menu.clickedNick = 'destiny';
    resolveHistory([{ messageText: 'hey', timestamp: 1000 }]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(message).not.toHaveBeenCalled();
  });

  // Every message is from the user the menu is titled with, so the name gives
  // way to chat's continuation arrow.
  it('renders each message as a continuation', () => {
    const chat = {
      output: $('<div></div>'),
      source: { on: () => {} },
      flairs: [],
      flairsMap: new Map(),
    };
    const menu = new ChatUserInfoMenu(
      $(MENU_WITH_MESSAGES),
      $('<div></div>'),
      chat,
    );
    // The formatters need far more of the chat than this, and the body isn't
    // what's under test.
    jest
      .spyOn(ChatUserMessage.prototype, 'buildMessageTxt')
      .mockReturnValue('<span class="text">hey</span>');

    const element = menu.buildMessageMarkup({
      username: 'Cake',
      messageText: 'hey',
      timestamp: 1000,
    });

    expect(element.classList.contains('msg-continue')).toBe(true);
    expect(element.querySelector('.ctrl').textContent).toBe('');
  });
});

describe('ChatUserInfoMenu last message', () => {
  const NOW = Date.parse('2026-09-13T12:00:00Z');
  const MINUTE = 60 * 1000;

  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function setup({ history = [], chatMessages = [] } = {}) {
    const ui = $(`
      <div id="chat-user-info">
        <div class="toolbar"><span></span></div>
        <div class="user-info">
          <h5 class="last-message-subheader"></h5>
          <h5 class="tag-subheader"></h5>
          <div class="content">
            <div class="message-history-status"></div>
            <div class="no-messages-notice"></div>
            <div class="messages"></div>
          </div>
        </div>
      </div>`);
    const chat = {
      output: $('<div></div>'),
      source: { on: () => {} },
      user: { hasModPowers: () => false },
      users: new Map(),
      taggednotes: new Map(),
      mainwindow: { messages: chatMessages },
      userInfoService: {
        getUserInfo: async () => ({ nick: 'Cake', features: [] }),
      },
      userMessageService: { getUserMessages: async () => history },
    };
    const menu = new ChatUserInfoMenu(ui, $('<div></div>'), chat);
    menu.scrollplugin = { scrollBottom: () => {}, reset: () => {} };

    // None of this is what's under test, and rendering a message for real
    // needs far more of the chat.
    jest
      .spyOn(MessageBuilder, 'message')
      .mockImplementation(() => ({ html: () => '<div></div>' }));
    jest.spyOn(menu, 'renderUserDetails').mockImplementation(() => {});
    jest.spyOn(menu, 'setActionsVisibility').mockImplementation(() => {});

    // Opened from a user list entry, which carries no username for
    // `addContent` to read through `innerText` — jsdom doesn't implement it.
    const open = async () => {
      menu.clickedNick = 'cake';
      menu.addContent($('<div class="user-entry"></div>'));
      await jest.advanceTimersByTimeAsync(0);
    };
    const row = ui.find('.last-message-subheader')[0];

    return { menu, open, row };
  }

  const said = (nick, ago, target = null) => {
    const message = new ChatUserMessage('hi', new ChatUser(nick), NOW - ago);
    message.target = target;
    return message;
  };

  it('shows how long ago the newest message in the history was sent', async () => {
    const { open, row } = setup({
      history: [
        { timestamp: NOW - 5 * MINUTE },
        { timestamp: NOW - 20 * MINUTE },
      ],
    });

    await open();

    expect(row.style.display).toBe('');
    expect(row.textContent).toBe('Last message: 5 minutes ago');
    expect(row.querySelector('time').getAttribute('datetime')).toBe(
      new Date(NOW - 5 * MINUTE).toISOString(),
    );
  });

  it('takes a newer message that chat still holds', async () => {
    const { open, row } = setup({
      history: [{ timestamp: NOW - 30 * MINUTE }],
      chatMessages: [
        said('Cake', 10 * MINUTE),
        { type: MessageTypes.EMOTE, messages: [said('Cake', 2 * MINUTE)] },
        // Neither of these is Cake speaking in chat.
        said('Destiny', MINUTE / 2),
        said('Cake', MINUTE / 2, 'destiny'),
      ],
    });

    await open();

    expect(row.textContent).toBe('Last message: 2 minutes ago');
  });

  it('moves on to a message sent while the menu is open', async () => {
    const { menu, open, row } = setup({
      history: [{ timestamp: NOW - 60 * MINUTE }],
    });
    await open();
    menu.visible = true;

    menu.handleNewMessage({ nick: 'Cake', data: 'hi', timestamp: NOW });

    expect(row.textContent).toBe('Last message: a few seconds ago');
  });

  it('is hidden when the user has no messages', async () => {
    const { open, row } = setup();

    await open();

    expect(row.style.display).toBe('none');
    expect(row.textContent).toBe('');
  });

  it('keeps the time current only while the menu is open', async () => {
    const { menu, open, row } = setup({ history: [{ timestamp: NOW }] });
    await open();
    menu.show();

    jest.advanceTimersByTime(2 * MINUTE);
    expect(row.textContent).toBe('Last message: 2 minutes ago');

    menu.hide();
    jest.advanceTimersByTime(10 * MINUTE);
    expect(row.textContent).toBe('Last message: 2 minutes ago');
  });
});

describe('ChatUserInfoMenu redraw', () => {
  it('moves back inside the chat once its content has grown it', () => {
    const chatEl = document.createElement('div');
    const ui = $(`
      <div id="chat-user-info">
        <div class="toolbar"><span></span></div>
      </div>`);
    const menuEl = ui[0];
    chatEl.append(menuEl);

    // jsdom lays nothing out. A 600px-tall chat, and a menu that has grown to
    // 300px while placed 500px down it.
    Object.defineProperties(chatEl, {
      clientWidth: { get: () => 800 },
      clientHeight: { get: () => 600 },
    });
    Object.defineProperties(menuEl, {
      offsetParent: { get: () => chatEl },
      offsetWidth: { get: () => 250 },
      offsetHeight: { get: () => 300 },
      offsetLeft: { get: () => parseInt(menuEl.style.left, 10) || 0 },
      offsetTop: { get: () => parseInt(menuEl.style.top, 10) || 0 },
    });
    menuEl.style.left = '100px';
    menuEl.style.top = '500px';

    const chat = {
      output: $('<div></div>'),
      source: { on: () => {} },
    };
    const menu = new ChatUserInfoMenu(ui, $('<div></div>'), chat);
    menu.visible = true;

    menu.redraw();

    expect(menuEl.style.left).toBe('100px');
    expect(menuEl.style.top).toBe('300px');
  });
});

describe('ChatUserInfoMenu profile link', () => {
  function setup() {
    const ui = $(`
      <div id="chat-user-info">
        <div class="toolbar"><span>User Info</span></div>
        <div class="user-identity">
          <a class="user-identity-link"><span class="username"></span></a>
        </div>
      </div>`);
    const chat = {
      output: $('<div></div>'),
      source: { on: () => {} },
      user: { hasModPowers: () => false },
      userfocus: { isFocusedOn: () => false },
      ignoring: new Set(),
      users: new Map(),
      config: { dggOrigin: 'https://www.destiny.gg' },
    };
    const menu = new ChatUserInfoMenu(ui, $('<div></div>'), chat);
    jest.spyOn(menu, 'redraw').mockImplementation(() => {});
    return { menu, ui, link: () => ui.find('.user-identity-link') };
  }

  it("links the name to the user's profile under their own spelling", () => {
    const { menu, link } = setup();
    menu.clickedNick = 'destiny';

    menu.setActionsVisibility(new ChatUser({ nick: 'Destiny' }));

    expect(link().attr('href')).toBe('https://www.destiny.gg/u/Destiny');
  });

  it('falls back to the clicked nick for a user chat has not loaded', () => {
    const { menu, link } = setup();
    menu.clickedNick = 'a b';

    menu.setActionsVisibility(undefined);

    expect(link().attr('href')).toBe('https://www.destiny.gg/u/a%20b');
  });

  it('links nowhere for a user that does not exist', () => {
    const { menu, link } = setup();
    menu.clickedNick = 'nobody';
    menu.setActionsVisibility(undefined);

    menu.showUserNotFound();

    expect(link().attr('href')).toBeUndefined();
  });
});

describe('ChatUserInfoMenu photo', () => {
  const photoIn = (ui) => ui.find('.user-identity-link .profile-photo');

  it("shows the user's photo ahead of their name", () => {
    const { menu, ui } = makeMenu();

    menu.renderUserDetails(new ChatUser({ nick: 'a', photo: 'alien' }), '');

    const photo = photoIn(ui);
    expect(photo).toHaveLength(1);
    expect(photo[0].src).toBe('https://cdn.destiny.gg/img/alien.png');
    expect(photo[0].nextElementSibling).toBe(
      ui.find('.user-identity-link .username')[0],
    );
  });

  it('shows one photo however often the details are rendered', () => {
    const { menu, ui } = makeMenu();
    const user = new ChatUser({ nick: 'a', photo: 'alien' });

    menu.renderUserDetails(user, '');
    menu.renderUserDetails(user, '');

    expect(photoIn(ui)).toHaveLength(1);
  });

  it.each([
    [
      'a user without one',
      (menu) => menu.renderUserDetails(new ChatUser('a'), ''),
    ],
    [
      'a user chat has not loaded',
      (menu) => menu.renderUserDetails(undefined, ''),
    ],
    ['a user that does not exist', (menu) => menu.showUserNotFound()],
  ])("drops the last user's photo for %s", (_name, render) => {
    const { menu, ui } = makeMenu();
    jest.spyOn(menu, 'redraw').mockImplementation(() => {});
    menu.renderUserDetails(new ChatUser({ nick: 'b', photo: 'alien' }), '');

    render(menu);

    expect(photoIn(ui)).toHaveLength(0);
  });
});

// The touch counterpart of right-clicking a name, which iOS never sends.
describe('ChatUserInfoMenu long-press', () => {
  const OUTPUT = `
    <div>
      <div class="msg-chat msg-user">
        <a class="user">Cake</a>
        <span class="text">
          hey <span class="chat-user">Destiny</span>
          <span class="chat-user non-chat-user">@someone</span>
        </span>
      </div>
      <div class="msg-chat msg-subscription"><span class="user tier">T2</span></div>
    </div>`;

  const hold = (element) => {
    ['pointerdown', 'pointerup'].forEach((type, i) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, {
        pointerType: 'touch',
        isPrimary: true,
        pointerId: 1,
        clientX: 10,
        clientY: 10,
      });
      element.dispatchEvent(event);
      if (i === 0) {
        jest.advanceTimersByTime(500);
      }
    });
  };

  function setup() {
    const output = $(OUTPUT);
    const chat = { output, source: { on: () => {} } };
    const menu = new ChatUserInfoMenu($(MENU_HTML), $('<div></div>'), chat);
    // Opening it for real loads the user, which isn't what is under test.
    jest.spyOn(menu, 'showUser').mockImplementation(() => {});
    return { menu, output };
  }

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("opens for the message's author", () => {
    const { menu, output } = setup();
    const author = output.find('.user:first')[0];

    hold(author);

    expect(menu.showUser).toHaveBeenCalledTimes(1);
    const [event, message] = menu.showUser.mock.calls[0];
    expect(event.currentTarget).toBe(author);
    expect(message[0]).toBe(output.find('.msg-user')[0]);
  });

  it('opens for a mention', () => {
    const { menu, output } = setup();
    const mention = output.find('.chat-user:first')[0];

    hold(mention);

    expect(menu.showUser.mock.calls[0][0].currentTarget).toBe(mention);
  });

  it('leaves names that are not chat users, and sub tiers, alone', () => {
    const { menu, output } = setup();

    hold(output.find('.non-chat-user')[0]);
    hold(output.find('.tier')[0]);
    hold(output.find('.text')[0]);

    expect(menu.showUser).not.toHaveBeenCalled();
  });
});
