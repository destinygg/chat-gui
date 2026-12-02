import ChatMenuFloating from './ChatMenuFloating';
import onLongPress from '../longpress';

/**
 * The right-click menu on the whisper tabs: close this tab, the tabs to its
 * right, or every other tab. The main tab is never closed.
 */
export default class ChatWindowTabMenu extends ChatMenuFloating {
  constructor(ui, btn, chat) {
    super(ui, btn, chat);
    this.name = null;

    this.chat.windowselect.on('contextmenu', '.tab', (e) => {
      this.openMenu(e);
      return false;
    });

    // The touch counterpart of the right-click above, which iOS never sends.
    onLongPress(
      this.chat.windowselect[0],
      (element) => element.closest('.tab'),
      (e) => this.openMenu(e),
    );

    this.ui.on('click', '[data-action]', (e) => {
      this.run(e.currentTarget.dataset.action);
      return false;
    });
  }

  openMenu(e) {
    this.name = String(e.currentTarget.dataset.name).toLowerCase();
    const targets = this.targets();
    this.ui.find('[data-action]').each((i, button) => {
      button.disabled = targets[button.dataset.action].length === 0;
    });

    // Shown before it is placed: a hidden menu measures zero.
    this.show();
    this.position(e);
  }

  /** The windows each action would close, for the tab the menu is on. */
  targets() {
    const names = [...this.chat.windows.keys()];
    const index = names.indexOf(this.name);
    const closable = (n) => n !== 'main';
    return {
      close: [this.name].filter(closable),
      'close-right': index < 0 ? [] : names.slice(index + 1).filter(closable),
      'close-others': names.filter((n) => n !== this.name && closable(n)),
    };
  }

  run(action) {
    const names = this.targets()[action];
    this.hide();
    if (names?.length) {
      this.chat.closeWindows(names, this.name);
    }
    if (this.chat.isDesktop) {
      this.chat.input.focus();
    }
  }
}
