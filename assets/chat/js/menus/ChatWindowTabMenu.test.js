// @ts-nocheck

jest.mock('../scroll', () => ({ __esModule: true, default: class {} }));

import $ from 'jquery';
import ChatWindowTabMenu from './ChatWindowTabMenu';

const MENU_HTML = `
  <div id="window-tab-menu" class="chat-menu">
    <div class="chat-menu-inner floating-window">
      <button data-action="close">Close</button>
      <button data-action="close-right">Close tabs to the right</button>
      <button data-action="close-others">Close other tabs</button>
    </div>
  </div>`;

function setup(names) {
  $(document.body).empty().append(MENU_HTML, '<div id="tabs"></div>');
  const windowselect = $('#tabs');
  names.forEach((name) =>
    windowselect.append(`<span class="tab" data-name="${name}"></span>`),
  );
  const chat = {
    windowselect,
    windows: new Map(names.map((n) => [n, {}])),
    menus: new Map(),
    closeWindows: jest.fn(),
    isDesktop: false,
  };
  const menu = new ChatWindowTabMenu($('#window-tab-menu'), $(), chat);
  const rightClick = (name) =>
    windowselect
      .find(`[data-name="${name}"]`)[0]
      .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
  const enabled = () =>
    $('#window-tab-menu [data-action]')
      .toArray()
      .filter((b) => !b.disabled)
      .map((b) => b.dataset.action);
  const click = (action) => $(`[data-action="${action}"]`)[0].click();
  return { chat, menu, rightClick, enabled, click };
}

describe('ChatWindowTabMenu', () => {
  it('opens on a right-click, never offering to close main', () => {
    const { menu, rightClick, enabled } = setup(['main', 'bob', 'alice']);
    rightClick('main');
    expect(menu.visible).toBe(true);
    expect(enabled()).toEqual(['close-right', 'close-others']);
  });

  it('disables actions with nothing to close', () => {
    const { rightClick, enabled } = setup(['main', 'bob']);
    rightClick('bob');
    expect(enabled()).toEqual(['close']);
  });

  it.each([
    ['close', ['alice']],
    ['close-right', ['carol']],
    ['close-others', ['bob', 'carol']],
  ])('%s closes %j, keeping the tab', (action, closed) => {
    const { chat, menu, rightClick, click } = setup([
      'main',
      'bob',
      'alice',
      'carol',
    ]);
    rightClick('alice');
    click(action);
    expect(chat.closeWindows).toHaveBeenCalledWith(closed, 'alice');
    expect(menu.visible).toBe(false);
  });
});
