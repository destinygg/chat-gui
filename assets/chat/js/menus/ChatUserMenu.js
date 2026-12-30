import $ from 'jquery';
import { debounce } from 'throttle-debounce';
import tippy, { roundArrow } from 'tippy.js';
import ChatMenu from './ChatMenu';
import ChatUser from '../user';
import escapeHtml from '../escapeHtml';
import { tierFlairName } from '../tierFlairs';

/**
 * The sections, in order. A subscriber tier's section holds the flair
 * flairs.json says the tier gives, which admins choose.
 * @param {object[]} flairs
 */
function userMenuSections(flairs) {
  return [
    { name: 'Admin', flairs: ['admin'] },
    { name: 'Moderator', flairs: ['moderator'] },
    { name: 'Broadcaster', flairs: ['flair12'] },
    { name: 'Vip', flairs: ['vip'] },
    { name: 'Trusted User', flairs: ['flair4'] },
    { name: 'Contributor', flairs: ['flair5', 'flair16'] }, // Contributor & Emote Contributor.
    ...[5, 4, 3, 2, 1].map((tier) => {
      const flair = tierFlairName(tier, flairs);
      return { name: `Subscriber Tier ${tier}`, flairs: flair ? [flair] : [] };
    }),
    { name: 'User', flairs: [] }, // KEEP (where all other users go).
    { name: 'Bot', flairs: ['bot', 'flair11'], force: true }, // Bot && Community Bot
  ];
}

function userComparator(a, b) {
  const u1Nick = a.getAttribute('data-username').toLowerCase();
  const u2Nick = b.getAttribute('data-username').toLowerCase();
  if (u1Nick < u2Nick) {
    return -1;
  }
  if (u1Nick > u2Nick) {
    return 1;
  }
  return 0;
}

export default class ChatUserMenu extends ChatMenu {
  constructor(ui, btn, chat) {
    super(ui, btn, chat);
    this.searchterm = '';
    this.searchcount = 0;
    this.totalcount = 0;
    this.flairSection = new Map();
    this.sections = new Map();
    // Each entry's user, as the event that added it sent it.
    this.entryUsers = new WeakMap();
    this.header = this.ui.find('h5 span');
    this.container = this.ui.find('.content:first');
    this.buildSections();
    this.searchinput = this.ui.find(
      '#chat-user-list-search .form-control:first',
    );
    this.container.on('click', '.user-entry', (e) =>
      this.chat.userfocus.toggleFocus(
        e.currentTarget.getAttribute('data-username'),
      ),
    );
    this.container.on('click', '.flair', (e) =>
      this.chat.userfocus.toggleFocus(
        e.target.getAttribute('data-flair'),
        true,
      ),
    );
    this.container.on('click', '.whisper-nick', (e) => {
      ChatMenu.closeMenus(this.chat);
      const value = this.chat.input.val().toString().trim();
      const username = $(e.target).parent().parent().data('username');
      this.chat.input.val(`/whisper ${username} ${value}`).focus();
      return false;
    });
    this.container.on('contextmenu', '.users .user-entry', (e) => {
      const userinfo = this.chat.menus.get('user-info');
      if (userinfo) {
        userinfo.showUser(e, $(e.currentTarget));
        return false;
      }
      return true;
    });
    this.chat.source.on('JOIN', (data) => this.addAndRedraw(data));
    this.chat.source.on('QUIT', (data) => this.removeAndRedraw(data));
    this.chat.source.on('NAMES', (data) => this.addAll(data.users));
    this.chat.source.on('USERSDELTA', (data) => this.applyDelta(data));
    this.chat.source.on('UPDATEUSER', (data) => this.replaceAndRedraw(data));
    this.searchinput.on(
      'keyup',
      debounce(
        100,
        () => {
          this.searchterm = this.searchinput.val();
          this.filter();
          this.redraw();
        },
        { atBegin: false },
      ),
    );
  }

  show() {
    super.show();
    if (this.chat.isDesktop) {
      this.searchinput.focus();
    }
  }

  redraw() {
    if (this.visible) {
      const searching = this.searchterm.length > 0;
      if (searching && this.totalcount !== this.searchcount) {
        this.header.text(
          `Users (${this.searchcount} out of ${this.totalcount})`,
        );
        [...this.sections.values()].forEach((section) => {
          $(section.title).html(
            `${section.searchcount} out of ${section.users.children.length} ${
              section.data.name
            }${
              section.users.children.length === 1 ? '' : 's'
            }${this.buildFeatures(section.data.flairs)}`,
          );
          if (section.searchcount === 0) {
            $(section.container).hide();
          } else {
            $(section.container).show();
          }
        });
      } else {
        this.header.text(`Users (${this.totalcount})`);
        [...this.sections.values()].forEach((section) => {
          $(section.title).html(
            `${section.users.children.length} ${section.data.name}${
              section.users.children.length === 1 ? '' : 's'
            }${this.buildFeatures(section.data.flairs)}`,
          );
          if (section.users.children.length === 0) {
            $(section.container).hide();
          } else {
            $(section.container).show();
          }
        });
      }
      this.ui.toggleClass('search-in', searching);
    }
    super.redraw();
  }

  buildFeatures(flairs) {
    const features = flairs
      .filter((e) => this.chat.flairsMap.has(e))
      .map((e) => this.chat.flairsMap.get(e))
      .sort((a, b) => a.priority - b.priority)
      .reduce(
        (str, e) =>
          `${str}<i data-flair="${escapeHtml(e.name)}" class="flair ${escapeHtml(e.name)}" title="${escapeHtml(e.label)}"></i> `,
        '',
      );
    return features !== '' ? `<span class="features">${features}</span>` : '';
  }

  /**
   * Lay out the sections users get bucketed into. Called up front as well as
   * on NAMES: presence events can arrive before the first snapshot does, and
   * every user lookup needs the sections to already exist. The tier sections
   * take their flairs from flairs.json, which loads after the menu is built
   * and can change mid-session, so regroup() lays them out again when it does.
   */
  buildSections() {
    this.totalcount = 0;
    this.container.empty();
    this.sections = new Map();
    this.flairSection = new Map();
    userMenuSections(this.chat.flairs ?? []).forEach((data) => {
      this.addSection(data);
      data.flairs.forEach((flair) => {
        // A flair two sections hold, such as one flair given to two tiers,
        // puts its users in the first.
        if (!this.flairSection.has(flair)) {
          this.flairSection.set(flair, data.name);
        }
      });
    });
  }

  addAll(users) {
    this.buildSections();
    users.forEach((u) => this.addElement(u));
    this.sort();
    this.filter();
    this.redraw();
  }

  /**
   * Sort everyone listed into sections again, for when flairs.json changes
   * which flair a subscriber tier gives.
   */
  regroup() {
    this.addAll(
      [...this.container[0].querySelectorAll('.user-entry')]
        .map((el) => this.entryUsers.get(el))
        .filter((user) => user !== undefined),
    );
  }

  addAndRedraw(user) {
    if (!this.getElement(user)) {
      this.addElement(user, true);
      this.filter();
      this.redraw();
    }
  }

  removeAndRedraw(user) {
    const el = this.getElement(user);
    if (el) {
      this.removeElement(el);
      this.redraw();
    }
  }

  /**
   * Apply a batch of presence changes. The server sends these instead of
   * individual JOIN/QUIT events once enough of them land in one tick, so this
   * favours one bulk sort and a single redraw over per-user insertion and a
   * redraw each.
   * @param {{users?: object[], removed?: object[]}} data
   */
  applyDelta(data) {
    let changed = false;

    (data.removed ?? []).forEach((user) => {
      const el = this.getElement(user);
      if (el) {
        this.removeElement(el);
        changed = true;
      }
    });

    (data.users ?? []).forEach((user) => {
      if (!this.getElement(user)) {
        this.addElement(user);
        changed = true;
      }
    });

    if (changed) {
      this.sort();
      this.filter();
      this.redraw();
    }
  }

  replaceAndRedraw(user) {
    const el = this.getElement(user);
    if (el) {
      this.removeElement(el);
      this.addElement(user, true);
      this.filter();
      this.redraw();
    }
  }

  highestSection(user) {
    const flairs = [...this.flairSection.keys()];
    if (flairs.length > 0) {
      let lowestIndex = flairs.length + 1;
      for (let j = 0; j < user.features.length; j++) {
        const index = flairs.indexOf(user.features[j]);
        if (index >= 0) {
          // force to stay in lower section even if it has a higher flair (Bots).
          if (
            this.sections.get(this.flairSection.get(flairs[index])).data.force
          ) {
            lowestIndex = index;
            break;
          }

          if (index < lowestIndex) {
            lowestIndex = index;
          }
        }
      }
      return lowestIndex > flairs.length
        ? 'User'
        : this.flairSection.get(flairs[lowestIndex]);
    }
    return 'User';
  }

  addSection(data) {
    const section = $(
      `<div class="section" data-section="${data.name}"><p class="title">${data.name}</p><div class="users"></div></div>`,
    );
    this.sections.set(data.name, {
      data,
      searchcount: 0,
      container: section[0],
      title: section[0].children[0],
      users: section[0].children[1],
    });
    this.container.append(section);
  }

  /** @param {HTMLElement} element */
  removeElement(element) {
    element.remove();
    this.totalcount -= 1;
  }

  addElement(messageUser, sort = false) {
    const user = new ChatUser(messageUser);
    const label =
      !user.displayName || user.displayName === ''
        ? 'Anonymous'
        : user.displayName;
    const features =
      user.features.length === 0 ? 'nofeature' : user.features.join(' ');
    const usr = $(
      `<div class="user-entry" data-username="${user.username}" data-user-id="${user.id}"><span class="user ${features}">${label}</span><div class="user-actions"><i class="whisper-nick" data-tippy-content="Whisper"></i></div></div>`,
    );
    usr.find('[data-tippy-content]').each(function registerTippy() {
      tippy(this, {
        content: this.getAttribute('data-tippy-content'),
        arrow: roundArrow,
        duration: 0,
        maxWidth: 250,
        hideOnClick: false,
        theme: 'dgg',
      });
    });
    this.entryUsers.set(usr[0], messageUser);
    const section = this.sections.get(this.highestSection(user));

    if (sort && section.users.children.length > 0) {
      // Insert item in the correct order (instead of resorting the entire list)
      const items = section.users.children;
      let min = 0;
      let max = items.length;
      let index = Math.floor((min + max) / 2);
      while (max > min) {
        if (userComparator.apply(this, [usr[0], items[index]]) < 0) {
          max = index;
        } else {
          min = index + 1;
        }
        index = Math.floor((min + max) / 2);
      }
      if (index - 1 < 0) {
        usr.insertBefore(items[0]);
      } else {
        usr.insertAfter(items[index - 1]);
      }
    } else {
      section.users.append(usr[0]);
    }
    this.totalcount += 1;
  }

  getElement(user) {
    // Search every section: after UPDATEUSER the user's features point at their
    // new section while their entry is still in the old one.
    return this.container[0].querySelector(
      `.user-entry[data-user-id="${user.id}"]`,
    );
  }

  filter() {
    this.searchcount = 0;
    if (this.searchterm && this.searchterm.length > 0) {
      [...this.sections.values()].forEach((section) => {
        section.searchcount = 0;
        [...$(section.users.children)].forEach((user) => {
          const found =
            user
              .getAttribute('data-username')
              .toLowerCase()
              .indexOf(this.searchterm.toLowerCase()) >= 0;
          $(user).toggleClass('found', found);
          if (found) {
            section.searchcount += 1;
            this.searchcount += 1;
          }
        });
      });
    } else {
      this.container.children('.user-entry').removeClass('found');
    }
  }

  sort() {
    [...this.sections.values()].forEach((section) => {
      [...$(section.users.children)]
        .sort(userComparator.bind(this))
        .forEach((a) => a.parentNode.appendChild(a));
    });
  }
}
