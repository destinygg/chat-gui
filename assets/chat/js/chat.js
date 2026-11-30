import { fetch } from 'whatwg-fetch';
import $ from 'jquery';
import { debounce } from 'throttle-debounce';
import moment from 'moment';
import tippy, { roundArrow } from 'tippy.js';
import * as linkify from 'linkifyjs';
import yargsParser from 'yargs-parser/browser';
import {
  KEYCODES,
  DATE_FORMATS,
  isKeyCode,
  tagcolors,
  errorstrings,
  hintstrings,
  settingsdefault,
} from './const';
import { Notification } from './notification';
import EventEmitter from './emitter';
import ChatSource from './source';
import ChatUser from './user';
import {
  MessageBuilder,
  MessageTypes,
  ChatMessage,
  checkIfPinWasDismissed,
} from './messages';
import {
  ChatMenu,
  ChatUserMenu,
  ChatWhisperUsers,
  ChatEmoteMenu,
  ChatEmoteTooltip,
  ChatSettingsMenu,
  ChatUserInfoMenu,
  ChatEventActionMenu,
  ChatMessageActionMenu,
  ChatWindowTabMenu,
} from './menus';
import ChatEventBar from './event-bar/EventBar';
import ChatAutoComplete from './autocomplete';
import ChatInputHistory from './history';
import ChatUserFocus from './focus';
import ChatStore from './store';
import Settings from './settings';
import { PENDING_KEY, SYNCED_KEY, resolveSettings } from './settingssync';
import ChatWindow from './window';
import { ChatPoll, parsePollFlags, parseQuestionAndTime } from './poll';
import { isMuteActive, MutedTimer } from './mutedtimer';
import EmoteService from './emotes';
import UserRoles from './roles';
import {
  UserInfoService,
  UserMessageService,
  YouTubeOEmbedService,
  XPostService,
} from './services';
import makeSafeForRegex, {
  regextime,
  nickmessageregex,
  nickregex,
  nsfwregex,
  nsflregex,
} from './regex';
import { HashLinkConverter, MISSING_ARG_ERROR } from './hashlinkconverter';
import ChatCommands, { getSlashCommand, removeSlashCommand } from './commands';
import MessageTemplateHTML from '../../views/templates.html';
import EventBarEvent from './event-bar/EventBarEvent';
import Mentions from './mentions';
import { buildLinkPreview } from './linkpreview';

// localStorage key for the open whisper windows (see saveWindowState).
const WINDOWS_KEY = 'chat.whisperwindows';

// Messages per page from /api/messages/usr/{username}/inbox; a shorter page
// means the conversation has no older messages.
const HISTORY_PAGE_SIZE = 25;

// What the chat server answers a MSG with instead of broadcasting it.
const MESSAGE_REJECTED_ERRORS = new Set([
  'needlogin',
  'nochatting',
  'msgempty',
  'msgtoolong',
  'invalidmsg',
  'muted',
  'submode',
  'throttled',
  'bannedphrase',
  'duplicate',
]);

class Chat {
  constructor(config) {
    this.config = {
      url: '',
      api: { base: '' },
      cdn: { base: '' },
      cacheKey: '',
      banAppealUrl: null,
      amazonTags: null,
      welcomeMessage: 'Welcome to chat!',
      stalkEnabled: true,
      mentionsEnabled: true,
      dggOrigin: '',
      ...config,
    };
    this.ui = null;
    this.css = null;
    this.output = null;
    this.input = null;
    this.subonlyicon = null;
    this.loginscrn = null;
    this.loadingscrn = null;
    this.showmotd = true;
    this.subonly = 0;
    this.authenticated = false;
    this.backlogloading = false;
    this.unresolved = [];

    this.flairs = [];
    this.flairsMap = new Map();
    this.emoteService = new EmoteService();
    this.cssLinks = new Map();
    this.userMessageService = new UserMessageService();
    this.userInfoService = new UserInfoService(this.config.api.base);
    this.youtubeOEmbedService = new YouTubeOEmbedService();
    this.xPostService = new XPostService();

    this.user = new ChatUser();
    this.users = new Map();
    this.whispers = new Map();
    this.windows = new Map();
    this.settings = new Map(settingsdefault);
    this.settingsLoadedFor = null;
    this.commands = new ChatCommands();
    this.autocomplete = new ChatAutoComplete();
    this.mentions = new Mentions();
    this.menus = new Map();
    this.taggednicks = new Map();
    this.taggednotes = new Map();
    this.ignoring = new Set();
    this.favoriteemotes = new Set();
    this.mainwindow = null;
    this.regexhighlightcustom = null;
    this.regexhighlightnicks = null;
    this.regexhighlightself = null;
    this.replyusername = null;
    this.watchingfocus = false;

    // An interface to tell the chat to do things via chat commands, or via emit
    // e.g. control.emit('CONNECT', 'ws://localhost:9001') is essentially chat.cmdCONNECT('ws://localhost:9001')
    this.control = new EventEmitter(this);

    // A converter to convert URLs into an embed hash link
    this.hashLinkConverter = new HashLinkConverter();

    // The websocket connection, emits events from the chat server
    this.source = config.source || new ChatSource();

    this.source.on('PING', (data) => this.source.send('PONG', data));
    this.source.on('CONNECTING', (data) => this.onCONNECTING(data));
    this.source.on('ME', (data) => this.onME(data));
    this.source.on('OPEN', (data) => this.onOPEN(data));
    this.source.on('DISPATCH', (data) => this.onDISPATCH(data));
    this.source.on('CLOSE', (data) => this.onCLOSE(data));
    this.source.on('NAMES', (data) => this.onNAMES(data));
    this.source.on('HISTORY', (data) => this.onHISTORY(data));
    this.source.on('PIN', (data) => this.onPIN(data));
    this.source.on('QUIT', (data) => this.onQUIT(data));
    this.source.on('USERSDELTA', (data) => this.onUSERSDELTA(data));
    this.source.on('MSG', (data) => this.onMSG(data));
    this.source.on('MUTE', (data) => this.onMUTE(data));
    this.source.on('UNMUTE', (data) => this.onUNMUTE(data));
    this.source.on('BAN', (data) => this.onBAN(data));
    this.source.on('UNBAN', (data) => this.onUNBAN(data));
    this.source.on('ERR', (data) => this.onERR(data));
    this.source.on('SOCKETERROR', (data) => this.onSOCKETERROR(data));
    this.source.on('SUBONLY', (data) => this.onSUBONLY(data));
    this.source.on('BROADCAST', (data) => this.onBROADCAST(data));
    this.source.on('RELOAD', () => this.onRELOAD());
    this.source.on('REFRESHCHATASSETS', (data) =>
      this.onREFRESHCHATASSETS(data),
    );
    this.source.on('PRIVMSGSENT', (data) => this.onPRIVMSGSENT(data));
    this.source.on('PRIVMSG', (data) => this.onPRIVMSG(data));
    this.source.on('POLLSTART', (data) => this.onPOLLSTART(data));
    this.source.on('POLLSTOP', (data) => this.onPOLLSTOP(data));
    this.source.on('VOTECAST', (data) => this.onVOTECAST(data));
    this.source.on('VOTECOUNTED', (data) => this.onVOTECOUNTED(data));
    this.source.on('SUBSCRIPTION', (data) => this.onSUBSCRIPTION(data));
    this.source.on('GIFTSUB', (data) => this.onGIFTSUB(data));
    this.source.on('MASSGIFT', (data) => this.onMASSGIFT(data));
    this.source.on('DONATION', (data) => this.onDONATION(data));
    this.source.on('XPOST', (data) => this.onXPOST(data));
    this.source.on('VESTABOARD_LEAD', (data) => this.onVESTABOARD_LEAD(data));
    this.source.on('VESTABOARD_HOURLY', (data) =>
      this.onVESTABOARD_HOURLY(data),
    );
    this.source.on('VESTABOARD_RESET', (data) => this.onVESTABOARD_RESET(data));
    this.source.on('UPDATEUSER', (data) => this.onUPDATEUSER(data));
    this.source.on('ADDPHRASE', (data) => this.onADDPHRASE(data));
    this.source.on('REMOVEPHRASE', (data) => this.onREMOVEPHRASE(data));
    this.source.on('DEATH', (data) => this.onDEATH(data));
    this.source.on('PAIDEVENTS', (data) => this.onPAIDEVENTS(data));
    this.source.on('SPOTLIGHT', (data) => this.onSPOTLIGHT(data));
    this.source.on('UNSPOTLIGHT', (data) => this.onUNSPOTLIGHT(data));
    this.source.on('SPOTLIGHTS', (data) => this.onSPOTLIGHTS(data));

    this.control.on('SEND', (data) => this.cmdSEND(data));
    this.control.on('HINT', (data) => this.cmdHINT(data));
    this.control.on('EMOTES', (data) => this.cmdEMOTES(data));
    this.control.on('HELP', (data) => this.cmdHELP(data));
    this.control.on('IGNORE', (data) => this.cmdIGNORE(data));
    this.control.on('UNIGNORE', (data) => this.cmdUNIGNORE(data));
    this.control.on('UNIGNOREALL', (data) => this.cmdUNIGNOREALL(data));
    this.control.on('MUTE', (data) => this.cmdMUTE(data));
    this.control.on('BAN', (data) => this.cmdBAN(data, 'BAN'));
    this.control.on('IPBAN', (data) => this.cmdBAN(data, 'IPBAN'));
    this.control.on('UNMUTE', (data) => this.cmdUNBAN(data, 'UNMUTE'));
    this.control.on('UNBAN', (data) => this.cmdUNBAN(data, 'UNBAN'));
    this.control.on('SUBONLY', (data) => this.cmdSUBONLY(data, 'SUBONLY'));
    this.control.on('MAXLINES', (data) => this.cmdMAXLINES(data, 'MAXLINES'));
    this.control.on('UNHIGHLIGHT', (data) =>
      this.cmdHIGHLIGHT(data, 'UNHIGHLIGHT'),
    );
    this.control.on('HIGHLIGHT', (data) =>
      this.cmdHIGHLIGHT(data, 'HIGHLIGHT'),
    );
    this.control.on('TIMESTAMPFORMAT', (data) => this.cmdTIMESTAMPFORMAT(data));
    this.control.on('BROADCAST', (data) => this.cmdBROADCAST(data));
    this.control.on('RELOADUSERS', () => this.cmdRELOADUSERS());
    this.control.on('CONNECT', (data) => this.cmdCONNECT(data));
    this.control.on('TAG', (data) => this.cmdTAG(data));
    this.control.on('UNTAG', (data) => this.cmdUNTAG(data));
    this.control.on('UNTAGALL', (data) => this.cmdUNTAGALL(data));
    this.control.on('EMBED', (data) => this.cmdEMBED(data));
    this.control.on('E', (data) => this.cmdEMBED(data));
    this.control.on('POSTEMBED', (data) => this.cmdPOSTEMBED(data));
    this.control.on('PE', (data) => this.cmdPOSTEMBED(data));
    this.control.on('BANINFO', (data) => this.cmdBANINFO(data));
    this.control.on('OPEN', (data) => this.cmdOPEN(data));
    this.control.on('O', (data) => this.cmdOPEN(data));
    this.control.on('EXIT', (data) => this.cmdEXIT(data));
    this.control.on('MESSAGE', (data) => this.cmdWHISPER(data));
    this.control.on('MSG', (data) => this.cmdWHISPER(data));
    this.control.on('WHISPER', (data) => this.cmdWHISPER(data));
    this.control.on('W', (data) => this.cmdWHISPER(data));
    this.control.on('TELL', (data) => this.cmdWHISPER(data));
    this.control.on('T', (data) => this.cmdWHISPER(data));
    this.control.on('NOTIFY', (data) => this.cmdWHISPER(data));
    this.control.on('R', (data) => this.cmdREPLY(data));
    this.control.on('REPLY', (data) => this.cmdREPLY(data));
    this.control.on('MENTIONS', (data) => this.cmdMENTIONS(data));
    this.control.on('M', (data) => this.cmdMENTIONS(data));
    this.control.on('STALK', (data) => this.cmdSTALK(data));
    this.control.on('S', (data) => this.cmdSTALK(data));
    this.control.on('SHOWPOLL', () => this.cmdSHOWPOLL());
    this.control.on('SHOWVOTE', () => this.cmdSHOWPOLL());
    this.control.on('V', (data) => this.cmdPOLL(data, 'POLL'));
    this.control.on('POLL', (data) => this.cmdPOLL(data, 'POLL'));
    this.control.on('VOTE', (data) => this.cmdPOLL(data, 'POLL'));
    this.control.on('SPOLL', (data) => this.cmdPOLL(data, 'SPOLL'));
    this.control.on('SVOTE', (data) => this.cmdPOLL(data, 'SPOLL'));
    this.control.on('POLLSTOP', (data) => this.cmdPOLLSTOP(data));
    this.control.on('VOTESTOP', (data) => this.cmdPOLLSTOP(data));
    this.control.on('VS', (data) => this.cmdPOLLSTOP(data));
    this.control.on('PIN', (data) => this.cmdPIN(data));
    this.control.on('MOTD', (data) => this.cmdPIN(data));
    this.control.on('UNPIN', () => this.cmdUNPIN());
    this.control.on('UNMOTD', () => this.cmdUNPIN());
    this.control.on('HOST', (data, args) => this.cmdHOST(data, args));
    this.control.on('UNHOST', () => this.cmdUNHOST());
    this.control.on('ADDPHRASE', (data) => this.cmdADDPHRASE(data));
    this.control.on('ADDBAN', (data) => this.cmdADDPHRASE(data));
    this.control.on('ADDMUTE', (data) => this.cmdADDPHRASE(data));
    this.control.on('REMOVEPHRASE', (data) => this.cmdREMOVEPHRASE(data));
    this.control.on('REMOVEBAN', (data) => this.cmdREMOVEPHRASE(data));
    this.control.on('REMOVEMUTE', (data) => this.cmdREMOVEPHRASE(data));
    this.control.on('DELETEPHRASE', (data) => this.cmdREMOVEPHRASE(data));
    this.control.on('DELETEBAN', (data) => this.cmdREMOVEPHRASE(data));
    this.control.on('DELETEMUTE', (data) => this.cmdREMOVEPHRASE(data));
    this.control.on('DPHRASE', (data) => this.cmdREMOVEPHRASE(data));
    this.control.on('DBAN', (data) => this.cmdREMOVEPHRASE(data));
    this.control.on('DMUTE', (data) => this.cmdREMOVEPHRASE(data));
    this.control.on('DIE', () => this.cmdDIE());
    this.control.on('SUICIDE', () => this.cmdDIE());
    this.control.on('BITLY', () => this.cmdDIE());
  }

  get isDesktop() {
    // return true when not in a mobile context
    return !/\bMobi/.test(window.navigator.userAgent);
  }

  setUser(user) {
    if (!user || user.username === '') {
      this.user = this.addUser({
        nick: `User${Math.floor(Math.random() * (99999 - 10000 + 1))}${10000}`,
      });
      this.authenticated = false;
    } else {
      this.user = this.addUser(user);
      this.authenticated = true;
    }
    this.commands
      .generateAutocomplete(this.user.hasModPowers())
      .forEach((command) => this.autocomplete.add(command));
    // Drives the visibility of anything only a moderator can use. Set here
    // rather than per message, so a change of powers reaches messages already
    // on screen instead of only the ones rendered afterwards.
    this.ui?.toggleClass('chat-mod', this.user.hasModPowers());
    this.setDefaultPlaceholderText();
    return this;
  }

  loadCachedSettings() {
    const settings = new Map(ChatStore.read('chat.settings') || []);
    this.setSettings(settings);
  }

  setSettings(settings) {
    // Loop through settings and apply them
    if (settings.size > 0) {
      [...this.settings.keys()]
        .filter(
          (k) => settings.get(k) !== undefined && settings.get(k) !== null,
        )
        .forEach((k) => this.settings.set(k, settings.get(k)));
    }
    // Upgrade if schema is out of date
    const oldversion = settings.has('schemaversion')
      ? parseInt(settings.get('schemaversion'), 10)
      : -1;
    const newversion = settingsdefault.get('schemaversion');
    if (oldversion !== -1 && newversion > oldversion) {
      Settings.upgrade(this, oldversion, newversion);
      this.settings.set('schemaversion', newversion);
      // Not saveSettings: an upgrade isn't a change the user made, so it
      // mustn't be marked pending and win over the profile copy.
      this.cacheSettings();
    }

    this.taggednicks = new Map(this.settings.get('taggednicks'));
    this.taggednotes = new Map(this.settings.get('taggednotes'));
    this.ignoring = new Set(this.settings.get('ignorenicks'));
    this.favoriteemotes = new Set(this.settings.get('favoriteemotes'));

    return this.applySettings(false);
  }

  withGui(template, appendTo = null) {
    this.ui = $(template);
    this.ui.prependTo(appendTo || 'body');
    $(MessageTemplateHTML).prependTo('body');

    // We use this style sheet to apply GUI updates via css (e.g. user focus)
    this.css = (() => {
      const link = document.createElement('style');
      link.id = 'chat-styles';
      link.type = 'text/css';
      document.getElementsByTagName('head')[0].appendChild(link);
      return link.sheet;
    })();

    // Tooltips
    tippy.setDefaultProps({ delay: 0 });
    tippy('[data-tippy-content]', {
      arrow: roundArrow,
      duration: 0,
      maxWidth: 250,
      hideOnClick: false,
      theme: 'dgg',
    });

    this.ishidden = (document.visibilityState || 'visible') !== 'visible';
    this.output = this.ui.find('#chat-output-frame');
    this.input = this.ui.find('#chat-input-control');
    this.subonlyicon = this.ui.find('#chat-input-subonly');
    this.loginscrn = this.ui.find('#chat-login-screen');
    this.loadingscrn = this.ui.find('#chat-loading');
    this.windowselect = this.ui.find('#chat-windows-select');
    this.inputhistory = new ChatInputHistory(this);
    this.userfocus = new ChatUserFocus(this, this.css);
    this.mainwindow = new ChatWindow('main').into(this);
    this.mutedtimer = new MutedTimer(this);
    this.chatpoll = new ChatPoll(this);

    this.eventBar = new ChatEventBar();
    this.eventBar.on('eventSelected', () => this.onEVENTSELECTED());
    this.eventBar.on('eventUnselected', () => this.onEVENTUNSELECTED());

    this.pinnedMessage = null;

    /**
     * Messages a moderator has spotlighted, keyed by message hash.
     *
     * This is kept separate from the event bar on purpose. The bar holds the
     * one-minute chips and is fully rebuilt from `PAIDEVENTS`; the emphasis
     * outlives the chip and is reconciled only from `SPOTLIGHTS`, `SPOTLIGHT`
     * and `UNSPOTLIGHT`. Because the emphasis is never derived from
     * `PAIDEVENTS`, a chip being removed cannot strip it.
     *
     * @type {Map<string, *>}
     */
    this.spotlights = new Map();

    this.windowToFront('main');

    this.menus.set(
      'settings',
      new ChatSettingsMenu(
        this.ui.find('#chat-settings'),
        this.ui.find('#chat-settings-btn'),
        this,
      ),
    );
    this.menus.set(
      'emotes',
      new ChatEmoteMenu(
        this.ui.find('#chat-emote-list'),
        this.ui.find('#chat-emoticon-btn'),
        this,
      ),
    );
    this.menus.set(
      'emote-tooltip',
      new ChatEmoteTooltip(
        this.ui.find('#chat-emote-tooltip'),
        this.output.find('.msg-user .text .emote'),
        this,
      ),
    );
    this.menus.set(
      'users',
      new ChatUserMenu(
        this.ui.find('#chat-user-list'),
        this.ui.find('#chat-users-btn'),
        this,
      ),
    );
    this.menus.set(
      'whisper-users',
      new ChatWhisperUsers(
        this.ui.find('#chat-whisper-users'),
        this.ui.find('#chat-whisper-btn'),
        this,
      ),
    );
    this.menus.set(
      'user-info',
      new ChatUserInfoMenu(
        this.ui.find('#chat-user-info'),
        this.output.find('.msg-user .user'),
        this,
      ),
    );
    this.menus.set(
      'message-action-menu',
      new ChatMessageActionMenu(
        this.ui.find('#message-action-menu'),
        this.ui.find('.message-actions-trigger'),
        this,
      ),
    );

    const eventActionMenu = new ChatEventActionMenu(
      this.ui.find('#event-action-menu'),
      this.ui.find('.msg-event .event-button'),
      this,
    );
    eventActionMenu.on('removeEvent', this.handleRemoveEvent.bind(this));
    eventActionMenu.on(
      'removeEvent',
      this.eventBar.unselect.bind(this.eventBar),
    );
    this.menus.set('event-action-menu', eventActionMenu);
    // The stream and vote layouts have no tabs to put a menu on.
    if (this.windowselect.length > 0) {
      this.menus.set(
        'window-tab-menu',
        new ChatWindowTabMenu(this.ui.find('#window-tab-menu'), $(), this),
      );
    }

    this.autocomplete.bind(this);

    // Chat input
    // Dynamically adjust input's height.
    this.input.on('keydown input', this.adjustInputHeight.bind(this));

    // Set initial height.
    this.adjustInputHeight();

    this.input.on('keypress', (e) => {
      if (isKeyCode(e, KEYCODES.ENTER) && !e.shiftKey && !e.ctrlKey) {
        e.preventDefault();
        e.stopPropagation();
        this.control.emit('SEND', this.input.val().toString().trim());
        this.adjustInputHeight();
        this.input.focus();
      }
    });

    // Watching focus
    this.ui.on('click touch', '#chat-watching-focus-btn', () => {
      this.watchingfocus = !this.watchingfocus;
      this.ui.toggleClass('watching-focus', this.watchingfocus);
      this.ui
        .find('#chat-watching-focus-btn > .btn-icon')
        .toggleClass('active');
    });

    // Chat focus / menu close when clicking on some areas
    let downinoutput = false;
    this.output.on('mousedown', () => {
      downinoutput = true;
    });
    this.output.on('mouseup', () => {
      if (downinoutput) {
        downinoutput = false;
        ChatMenu.closeMenus(this);
        this.focusIfNothingSelected();
      }
    });
    this.ui.on('click', '#chat-tools-wrap', () => {
      ChatMenu.closeMenus(this);
      this.focusIfNothingSelected();
    });

    // Link preview tooltip (YouTube, X posts, images)
    this.ui.on('mouseover', 'a.externallink', async (e) => {
      const { target } = e;

      // Is on mobile
      if (!this.isDesktop) {
        return;
      }

      // Already processed. Marked before the preview loads so hovering again
      // while it's in flight doesn't request and attach a second one.
      if (target.dataset.tipped) {
        return;
      }
      target.dataset.tipped = true;

      try {
        const content = await buildLinkPreview(
          target,
          {
            youtubeOEmbedService: this.youtubeOEmbedService,
            xPostService: this.xPostService,
          },
          { previewAllImages: this.settings.get('previewallimages') },
        );

        // Nothing was requested, so unmark the link: the viewer may turn on
        // previews for all images before hovering it again.
        if (!content) {
          delete target.dataset.tipped;
          return;
        }

        const previewTippy = tippy(target, {
          content,
          allowHTML: true,
          arrow: roundArrow,
          duration: 0,
          theme: 'dgg',
          maxWidth: 250,
        });

        // If still hovering show immediately.
        if (target.matches(':hover')) {
          previewTippy.show();
        }
      } catch {
        /* Do nothing */
      }
    });

    // ESC
    document.addEventListener('keydown', (e) => {
      if (isKeyCode(e, KEYCODES.ESC)) {
        const activeWindow = this.getActiveWindow();
        if (this.getActiveMenu()) {
          // ESC is a deliberate dismissal, so it closes the menus that a click
          // elsewhere leaves alone as well.
          ChatMenu.closeMenus(this, { all: true });
        } else if (this.eventBar.isEventSelected()) {
          this.eventBar.unselect();
        } else if (!activeWindow.isScrollPinned()) {
          activeWindow.scrollBottom();
        } else if (this.userfocus.isFocused()) {
          this.userfocus.clearFocus();
        }
      }
    });

    // Visibility
    document.addEventListener(
      'visibilitychange',
      debounce(
        100,
        () => {
          this.ishidden = (document.visibilityState || 'visible') !== 'visible';
          if (!this.ishidden) {
            this.focusIfNothingSelected();
          } else {
            ChatMenu.closeMenus(this);
          }
        },
        { atBegin: false },
      ),
      true,
    );

    // Resize
    let resizing = false;
    const onresizecomplete = debounce(
      100,
      () => {
        resizing = false;
        this.focusIfNothingSelected();
      },
      { atBegin: false },
    );
    const onresize = () => {
      if (!resizing) {
        resizing = true;
        ChatMenu.closeMenus(this);
      }
      onresizecomplete();
    };
    window.addEventListener('resize', onresize, false);

    // Chat user whisper tabs
    this.windowselect.on('click', '.tab-close', (e) => {
      ChatMenu.closeMenus(this);
      this.removeWindow($(e.currentTarget).parent().data('name').toLowerCase());
      if (this.isDesktop) {
        this.input.focus();
      }
      return false;
    });
    this.windowselect.on('click', '.tab', (e) => {
      ChatMenu.closeMenus(this);
      this.windowToFront($(e.currentTarget).data('name').toLowerCase());
      this.menus.get('whisper-users').redraw();
      if (this.isDesktop) {
        this.input.focus();
      }
      return false;
    });

    // TTS click-to-play (never autoplays)
    this.output.on('click', '.tts-play', (e) => {
      this.toggleTTSAudio(e.currentTarget);
      return false;
    });

    // Censored
    this.output.on('click', '.censored', (e) => {
      const nick = $(e.currentTarget).closest('.msg-chat').data('username');
      this.getActiveWindow()
        .getlines(`.censored[data-username="${nick}"]`)
        .forEach((line) => line.classList.remove('censored'));
      return false;
    });

    // Login
    this.loginscrn.on('click', '#chat-btn-login', () => {
      this.loginscrn.hide();
      try {
        window.top.showLoginModal();
      } catch {
        const uri = `${window.location.protocol}//${window.location.hostname}${
          window.location.port ? `:${window.location.port}` : ''
        }`;
        try {
          if (window.self === window.top) {
            window.location.href = `${uri}/login?follow=${encodeURIComponent(
              window.location.pathname,
            )}`;
          } else {
            window.location.href = `${uri}/login`;
          }
          return false;
        } catch {} // eslint-disable-line no-empty
        window.location.href = `${uri}/login`;
      }
      return false;
    });

    this.loginscrn.on('click', '#chat-btn-cancel', () => this.loginscrn.hide());
    this.output.on('click mousedown', '.msg-whisper a.user', (e) => {
      const msg = $(e.target).closest('.msg-chat');
      this.openConversation(msg.data('username').toString().toLowerCase());
      return false;
    });

    this.loadingscrn.fadeOut(250, () => this.loadingscrn.remove());
    this.mainwindow.update(true);

    this.setDefaultPlaceholderText();
    MessageBuilder.status(this.config.welcomeMessage).into(this);
    return Promise.resolve(this);
  }

  connect() {
    this.source.connect(this.config.url);
  }

  /**
   * Loads the settings saved to the user's profile and reconciles them with
   * this device's (see resolveSettings in settingssync.js). Uploads wait for
   * this to finish, so they can't replace the profile copy before it has been
   * read: a change made meanwhile is only marked pending, and goes up once
   * the load has decided what survives.
   */
  async loadSettings() {
    const userId = this.user.id;
    this.settingsLoadedFor = null;
    let data;
    try {
      const res = await fetch(`${this.config.api.base}/api/chat/me/settings`, {
        credentials: 'include',
      });
      if (!res.ok) {
        return;
      }
      data = await res.json();
    } catch {
      // A failed load must not look like an empty profile copy, or the
      // upload below would overwrite the real one.
      return;
    }
    if (!Array.isArray(data) || userId !== this.user.id) {
      return;
    }

    const { settings, upload } = resolveSettings(
      new Map(data),
      new Map(this.settings),
      {
        userId,
        syncedFor: ChatStore.read(SYNCED_KEY),
        pending: ChatStore.read(PENDING_KEY)?.user === userId,
      },
    );
    if (!upload) {
      // Whatever was pending is in the profile copy now, or was another
      // account's.
      ChatStore.remove(PENDING_KEY);
    }
    this.setSettings(settings);
    this.cacheSettings();
    ChatStore.write(SYNCED_KEY, userId);
    this.getActiveWindow()?.update(true);
    this.settingsLoadedFor = userId;
    if (upload) {
      this.uploadSettings();
    }
  }

  async loadEmotesAndFlairs() {
    await this.loadEmotes();
    await this.loadFlairs();
  }

  async loadEmotes() {
    this.loadCss(
      `${this.config.cdn.base}/emotes/emotes.css?_=${this.config.cacheKey}`,
      'emotes',
    );
    return fetch(
      `${this.config.cdn.base}/emotes/emotes.json?_=${this.config.cacheKey}`,
    )
      .then((res) => res.json())
      .then((json) => {
        this.setEmotes(json);
        this.refreshEmoteAutocomplete();
      })
      .catch(() => {});
  }

  async loadFlairs() {
    this.loadCss(
      `${this.config.cdn.base}/flairs/flairs.css?_=${this.config.cacheKey}`,
      'flairs',
    );
    return fetch(
      `${this.config.cdn.base}/flairs/flairs.json?_=${this.config.cacheKey}`,
    )
      .then((res) => res.json())
      .then((json) => {
        this.setFlairs(json);
      })
      .catch(() => {});
  }

  async loadUnreadCount() {
    fetch(`${this.config.api.base}/api/messages/unread-count`, {
      credentials: 'include',
    })
      .then((res) => res.json())
      .then((d) => {
        this.menus.get('whisper-users').seedUnread(Number(d?.data?.count) || 0);
      })
      .catch(() => {});
  }

  /**
   * Ensure a conversation exists in the whispers Map with the full shape the
   * conversations panel renders. Returns the entry.
   */
  ensureConversation(nick) {
    const normalized = nick.toLowerCase();
    if (!this.whispers.has(normalized)) {
      this.whispers.set(normalized, {
        id: null,
        nick,
        username: normalized,
        unread: 0,
        open: false,
        lastMessage: '',
        timestamp: null,
        lastMessageFromMe: false,
      });
    }
    return this.whispers.get(normalized);
  }

  setPreLoginText() {
    const chatText = ChatStore.read('chat.preLoginText');
    if (chatText === null) {
      return;
    }
    this.input.val(chatText);
    ChatStore.remove('chat.preLoginText');
  }

  setEmotes(emotes) {
    const previous = this.emoteService.prefixes;
    this.emoteService.setEmotes(emotes);
    const current = new Set(this.emoteService.prefixes);
    previous
      .filter((prefix) => !current.has(prefix))
      .forEach((prefix) => this.autocomplete.remove(prefix));
    return this;
  }

  refreshEmoteAutocomplete() {
    this.emoteService
      .emotesForUser(this.user)
      .map((e) => e.prefix)
      .forEach((e) => this.autocomplete.add(e, true));
  }

  setFlairs(flairs) {
    this.flairs = flairs;
    this.flairsMap = new Map();
    flairs.forEach((v) => this.flairsMap.set(v.name, v));
    return this;
  }

  saveSettings() {
    this.cacheSettings();
    if (this.authenticated) {
      this.uploadSettings();
    }
  }

  /**
   * Sends this device's settings to the profile. They stay marked pending
   * until the profile has them, including while the profile copy is still
   * loading, when nothing is sent. So a change that never got there (a failed
   * request, or a reload that cancelled it) is sent by the next load instead
   * of being replaced by the older profile copy.
   */
  uploadSettings() {
    const userId = this.user.id;
    const token = `${Date.now()}-${Math.random()}`;
    ChatStore.write(PENDING_KEY, { user: userId, token });
    if (this.settingsLoadedFor !== userId) {
      return;
    }

    const body = JSON.stringify([...this.settings]);
    // The browser's own fetch: the whatwg-fetch polyfill imported above is
    // XHR-based and ignores keepalive, which lets the request finish when the
    // page is reloaded or closed right after a change.
    const send = (keepalive) =>
      window.fetch(`${this.config.api.base}/api/chat/me/settings`, {
        body,
        credentials: 'include',
        method: 'POST',
        headers: { 'X-CSRF-Guard': 'YEE' },
        keepalive,
      });
    // Browsers refuse keepalive bodies over 64 KiB, so retry without it.
    send(true)
      .catch(() => send(false))
      .then((res) => {
        // Unless a newer change has been marked pending since.
        if (res.ok && ChatStore.read(PENDING_KEY)?.token === token) {
          ChatStore.remove(PENDING_KEY);
        }
      })
      .catch(() => {});
  }

  cacheSettings() {
    const cached = new Map(this.settings);
    cached.set('profilesettings', false);
    ChatStore.write('chat.settings', cached);
  }

  // De-bounced saveSettings
  commitSettings() {
    if (!this.debouncedsave) {
      this.debouncedsave = debounce(1000, () => this.saveSettings(), {
        atBegin: false,
      });
    }
    this.debouncedsave();
  }

  // Save settings if save=true then apply current settings to chat
  applySettings(save = true) {
    if (save) {
      this.saveSettings();
    }

    // Formats
    DATE_FORMATS.TIME = this.settings.get('timestampformat');

    // Ignore Regex
    const ignores = Array.from(this.ignoring.values()).map(makeSafeForRegex);
    this.ignoreregex =
      ignores.length > 0
        ? new RegExp(`\\b(?:${ignores.join('|')})\\b`, 'i')
        : null;

    // Highlight Regex
    const cust = [...(this.settings.get('customhighlight') || [])].filter(
      (a) => a !== '',
    );
    this.settings.set('customhighlight', cust); // clean up

    const nicks = [...(this.settings.get('highlightnicks') || [])].filter((a) =>
      nickregex.test(a),
    );
    this.settings.set('highlightnicks', nicks); // clean up

    this.regexhighlightself = this.user.displayName
      ? new RegExp(`\\b(?:${this.user.displayName})\\b`, 'i')
      : null;
    this.regexhighlightcustom =
      cust.length > 0 ? new RegExp(`\\b(?:${cust.join('|')})\\b`, 'i') : null;
    this.regexhighlightnicks =
      nicks.length > 0 ? new RegExp(`\\b(?:${nicks.join('|')})\\b`, 'i') : null;

    // Settings Css
    Array.from(this.settings.keys())
      .filter((key) => typeof this.settings.get(key) === 'boolean')
      .forEach((key) =>
        this.ui.toggleClass(`pref-${key}`, this.settings.get(key)),
      );

    // Update maxlines
    [...this.windows.values()].forEach((w) => {
      w.maxlines = this.settings.get('maxlines');
    });

    // Font scaling
    // TODO document.body :(
    const fontscale = this.settings.get('fontscale') || 'auto';
    $(document.body).toggleClass(`pref-fontscale`, fontscale !== 'auto');
    $(document.body).attr('data-fontscale', fontscale);

    for (const window of this.windows.values()) {
      window.updateMessages(this);
    }

    this.mentions.resimulateMessages(this.mainwindow.messages);

    return Promise.resolve(this);
  }

  addUser(data) {
    if (!data) {
      return null;
    }
    const normalized = data.nick.toLowerCase();
    let user = this.users.get(normalized);
    if (!user) {
      user = new ChatUser(data);
      this.users.set(normalized, user);
    } else {
      if (
        Object.hasOwn(data, 'features') &&
        !this.isArraysEqual(data.features, user.features)
      ) {
        user.features = data.features;
      }
      if (
        Object.hasOwn(data, 'roles') &&
        !this.isArraysEqual(data.roles, user.roles)
      ) {
        user.roles = data.roles;
      }
      if (
        Object.hasOwn(data, 'createdDate') &&
        data.createdDate !== user.createdDate
      ) {
        user.createdDate = data.createdDate;
      }
      if (
        Object.hasOwn(data, 'watching') &&
        !user.equalWatching(data.watching)
      ) {
        user.watching = data.watching;
      }
      if (Object.hasOwn(data, 'subscription')) {
        user.subscription = data.subscription ?? null;
      }
      if (Object.hasOwn(data, 'patreonMember')) {
        user.patreonMember = data.patreonMember ?? false;
      }
    }
    return user;
  }

  /**
   * Fill in the per-user state a message needs before it is rendered: /me,
   * own-message, mentions, tag and tag note.
   */
  populateMessage(message) {
    if (
      [
        MessageTypes.USER,
        MessageTypes.SUBSCRIPTION,
        MessageTypes.GIFTSUB,
        MessageTypes.MASSGIFT,
        MessageTypes.DONATION,
        MessageTypes.BROADCAST,
        MessageTypes.DEATH,
      ].includes(message.type)
    ) {
      // check if message is `/me ` or a death message
      message.slashme =
        message.message.substring(0, 4).toLowerCase() === '/me ' ||
        message.type === MessageTypes.DEATH;
      // check if this is the current users message
      message.isown = message.user?.username === this.user.username;
      // get mentions from message
      message.mentioned = this.extractNicks(message.message).filter((a) =>
        this.users.has(a.toLowerCase()),
      );
      // set tagged state
      message.tag = this.taggednicks.get(message.user?.username);
      // set tagged note
      message.title = this.taggednotes.get(message.user?.username) || '';
    }
  }

  /**
   * Insert older messages, in chronological order, above a window's loaded
   * history. Unlike addMessage this neither notifies nor tracks mentions: the
   * messages are old.
   */
  prependMessages(messages, win, keepPosition = true) {
    const fresh = messages.filter((m) => !win.containsMessage(m));
    fresh.forEach((message) => {
      this.populateMessage(message);
      if (message.type === MessageTypes.USER) {
        message.highlighted = this.shouldHighlightMessage(message);
      }
    });
    win.prependMessages(this, fresh, keepPosition);
  }

  addMessage(message, win = null) {
    if (win === null) {
      // eslint-disable-next-line no-param-reassign
      win = this.mainwindow;
    }

    if (win.containsMessage(message)) {
      return;
    }

    // Break the current combo if this message is not an emote
    // We don't need to check what type the current message is, we just know that its a new message, so the combo is invalid.
    if (
      win.lastmessage &&
      win.lastmessage.type === MessageTypes.EMOTE &&
      win.lastmessage.emotecount > 1
    ) {
      win.lastmessage.completeCombo();
    }

    this.populateMessage(message);

    // Populate highlight for this $message
    if (message.type === MessageTypes.USER) {
      // check if the last message was from the same user
      message.continued = win.isContinued(message);
      // set highlighted state
      message.highlighted = this.shouldHighlightMessage(message);
    }

    // The point where we actually add the message dom
    win.addMessage(this, message);

    // Hide the message if the user is ignored
    if (
      ![
        MessageTypes.UI,
        MessageTypes.INFO,
        MessageTypes.ERROR,
        MessageTypes.STATUS,
      ].includes(message.type) &&
      this.ignored(message.user?.username, message.message)
    ) {
      message.ignore();
    }

    // Track mentions for autocomplete
    this.mentions.processMessage(message);

    // Show desktop notification
    if (
      !this.backlogloading &&
      message.highlighted &&
      this.settings.get('notificationhighlight') &&
      this.ishidden &&
      !message.ignored
    ) {
      this.showNotification(
        `${message.user.displayName} said ...`,
        message.message,
        message.timestamp.valueOf(),
        this.settings.get('notificationtimeout'),
      );
    }

    win.update();
  }

  resolveMessage(nick, str, timestamp) {
    for (const message of this.unresolved) {
      if (
        this.user.username === nick.toLowerCase() &&
        message.message === str
      ) {
        this.unresolved.splice(this.unresolved.indexOf(message), 1);
        message.setTimestamp(timestamp);
        return true;
      }
    }
    return false;
  }

  windowToFront(name) {
    const win = this.windows.get(name);
    if (win !== null && win !== this.getActiveWindow()) {
      this.windows.forEach((w) => {
        if (w.visible) {
          w.hide();
        }
      });
      win.show();
      win.update();
      this.redrawWindowIndicators();
    }

    if (win.name === 'main' && this.mutedtimer.ticking) {
      this.mutedtimer.updatePlaceholderText();
    } else {
      this.setDefaultPlaceholderText();
    }

    return win;
  }

  getActiveWindow() {
    return [...this.windows.values()].filter((win) => win.visible)[0];
  }

  getWindow(name) {
    return this.windows.get(name);
  }

  addWindow(name, win) {
    this.windows.set(name, win);
    this.redrawWindowIndicators();
    this.saveWindowState();
  }

  removeWindow(name) {
    this.closeWindows([name]);
  }

  /**
   * Close several windows at once (never `main`). If the active one goes,
   * `keep` comes to front, falling back to the last remaining window. Only one
   * window is brought to front, so none that is about to close is shown — which
   * would fetch its history and mark it read.
   */
  closeWindows(names, keep = null) {
    let closedActive = false;
    names.forEach((name) => {
      const win = this.windows.get(name);
      if (!win || name === 'main') {
        return;
      }
      closedActive = closedActive || win.visible;
      this.windows.delete(name);
      win.destroy();
    });
    if (closedActive) {
      const keys = [...this.windows.keys()];
      const next =
        keep && this.windows.has(keep) ? keep : keys[keys.length - 1];
      this.windowToFront(next);
    } else {
      this.redrawWindowIndicators();
    }
    this.saveWindowState();
  }

  /**
   * Remember the open whisper windows, in tab order, so a reload reopens them.
   */
  saveWindowState() {
    if (!this.authenticated || this.restoringWindows) {
      return;
    }
    const windows = [...this.windows.values()]
      .filter((w) => w.name !== 'main')
      .map((w) => ({ name: w.name, nick: w.label || w.name }));
    ChatStore.write(WINDOWS_KEY, {
      username: this.user.username,
      windows,
    });
  }

  /**
   * Reopen the whisper windows saved by saveWindowState. Runs once per page
   * load: ME arrives again on every reconnect. The main window stays in
   * front and the restored ones stay hidden, so their history is fetched (and
   * marked read) only when they are shown.
   */
  restoreWindowState() {
    if (this.windowsRestored) {
      return;
    }
    this.windowsRestored = true;
    const state = ChatStore.read(WINDOWS_KEY);
    if (!state || state.username !== this.user.username) {
      return;
    }
    this.restoringWindows = true;
    try {
      (state.windows || []).forEach(({ name, nick }) => {
        if (typeof name !== 'string' || this.windows.has(name)) {
          return;
        }
        const conv = this.ensureConversation(nick || name);
        this.createConversation(conv, nick || name, name);
      });
    } finally {
      this.restoringWindows = false;
    }
    this.saveWindowState();
    // The tabs' unread counts are the server's, which come with the
    // conversation list. Unread conversations are recent, so the first page
    // has them.
    if (this.windows.size > 1) {
      this.menus
        .get('whisper-users')
        .loadFirstPage()
        .then(() => this.redrawWindowIndicators());
    }
  }

  redrawWindowIndicators() {
    if (this.windows.size > 1) {
      this.windowselect.empty();
      this.windows.forEach((w) => {
        if (w.name === 'main') {
          this.windowselect.append(
            `<span title="Destiny GG" data-name="main" class="tab win-main tag-${
              w.tag
            } ${w.visible ? 'active' : ''}"><i class="dgg-icon"></i></span>`,
          );
        } else {
          const conv = this.whispers.get(w.name) || { unread: 0 };
          this.windowselect.append(`<span title="${w.label}" data-name="${
            w.name
          }" class="tab win-${w.name} tag-${w.tag} ${
            w.visible ? 'active' : ''
          } ${conv.unread > 0 ? 'unread' : ''}">
                    <span>${w.label}${
                      conv.unread > 0 ? ` (${conv.unread})` : ''
                    }</span>
                    <i class="tab-close" title="Close" />
                    </span>`);
        }
      });
    }

    this.windowselect.toggle(this.windows.size > 1);

    if (this.mainwindow !== null) {
      this.mainwindow.update();
    }
  }

  getActiveMenu() {
    return [...this.menus.values()].find((menu) => menu.visible);
  }

  censor(nick) {
    for (const message of this.mainwindow.messages) {
      if (message.user?.username === nick.toLowerCase()) {
        message.censor(parseInt(this.settings.get('showremoved') || '1', 10));
      }
    }

    this.mainwindow.update();
  }

  ignored(username, text = null) {
    if (username === this.user.username) {
      return false;
    }
    const ignore = this.ignoring.has(username);
    if (!ignore && text !== null) {
      return (
        (this.settings.get('ignorementions') &&
          this.ignoreregex &&
          this.ignoreregex.test(text)) ||
        (this.settings.get('hidensfl') && nsflregex.test(text)) ||
        (this.settings.get('hidensfw') && nsfwregex.test(text))
      );
    }
    return ignore;
  }

  ignore(nick, ignore = true) {
    const normalizedNick = nick.toLowerCase();
    if (ignore) {
      const user = this.users.get(normalizedNick);
      if (user?.isBot()) {
        return;
      }
    }
    const exists = this.ignoring.has(normalizedNick);
    if (ignore && !exists) {
      this.ignoring.add(normalizedNick);
    } else if (!ignore && exists) {
      this.ignoring.delete(normalizedNick);
    }
    this.settings.set('ignorenicks', [...this.ignoring]);
    this.applySettings();
  }

  unignoreall() {
    this.ignoring.clear();
    this.settings.set('ignorenicks', [...this.ignoring]);
    this.applySettings();
  }

  toggleFavoriteEmote(emote) {
    const exists = this.favoriteemotes.has(emote);
    if (!exists) {
      this.favoriteemotes.add(emote);
    } else {
      this.favoriteemotes.delete(emote);
    }
    this.settings.set('favoriteemotes', [...this.favoriteemotes]);
    this.applySettings();
    this.menus.get('emotes').buildEmoteMenu();
    return !exists;
  }

  focusIfNothingSelected() {
    if (!this.isDesktop) {
      return;
    }

    if (this.debounceFocus === undefined) {
      this.debounceFocus = debounce(10, (c) => c.input.focus(), {
        atBegin: false,
      });
    }
    if (window.getSelection().isCollapsed && !this.input.is(':focus')) {
      this.debounceFocus(this);
    }
  }

  setDefaultPlaceholderText() {
    const placeholderText = this.authenticated
      ? `Write something ${this.user.displayName} ...`
      : `Write something ...`;
    this.input.attr('placeholder', placeholderText);
  }

  adjustInputHeight() {
    // Check if the input exists on the page and return if it doesn't.
    if (this.input.length === 0) {
      return;
    }

    const maxHeightPixels = this.input.css('maxHeight');
    const maxHeight = parseInt(maxHeightPixels.slice(0, -2), 10);

    this.input.css('height', '');
    const calculatedHeight = this.input.prop('scrollHeight');

    // Show scrollbars if the input's height exceeds the max.
    this.input.css(
      'overflow-y',
      calculatedHeight >= maxHeight ? 'scroll' : 'hidden',
    );

    this.input.css('height', calculatedHeight);
    this.getActiveWindow().update();
  }

  /**
   * EVENTS
   */

  onDISPATCH({ data }) {
    if (data && typeof data === 'object') {
      let users = [];
      if (data.users) {
        users = users.concat(data.users.map((d) => this.addUser(d)));
      }
      if (data.user) {
        users.push(this.addUser(data.user));
      } else if (data.nick) {
        users.push(this.addUser(data));
      }
      // For sub recipients in `GIFTSUB` events.
      if (data.recipient) {
        users.push(this.addUser(data.recipient));
      }
      users.forEach((u) => {
        if (this.ignored(u.username)) {
          return;
        }
        this.autocomplete.add(u.displayName, false, Date.now());
      });
    }
  }

  onCLOSE(retryMilli) {
    if (this.chatpoll.isPollStarted()) {
      this.chatpoll.endPoll();
    } // end poll on disconnect so it is not there forever.
    if (retryMilli > 0) {
      MessageBuilder.error(
        `Disconnected, retry in ${Math.round(retryMilli / 1000)} seconds ...`,
      ).into(this);
    } else {
      MessageBuilder.error(`Disconnected.`).into(this);
    }
  }

  onCONNECTING(url) {
    MessageBuilder.status(
      `Connecting to ${this.extractHostname(url)} ...`,
    ).into(this);
  }

  onME(data) {
    this.setUser(data);
    this.setPreLoginText();
    // Load locally cached settings
    this.loadCachedSettings();
    if (this.authenticated) {
      // If is a logged in user.
      this.loadSettings();
      this.loadUnreadCount();
      this.menus.get('whisper-users').invalidate();
      this.restoreWindowState();
      this.refreshEmoteAutocomplete();
    }
  }

  onOPEN() {
    // MessageBuilder.status(`Connection established.`).into(this)
  }

  onNAMES(data) {
    // A fresh connection: anyone who left while we were disconnected (or who
    // was only ever seen in an event, like a sub bought on the website) has no
    // QUIT coming, so drop everyone who isn't in the new list.
    const present = new Set(data.users.map((u) => u.nick.toLowerCase()));
    for (const [normalized, user] of this.users) {
      if (!present.has(normalized) && normalized !== this.user?.username) {
        this.users.delete(normalized);
        this.autocomplete.remove(user.displayName, true);
      }
    }

    MessageBuilder.status(
      `Connected as ${
        this.authenticated ? this.user.displayName : 'Guest'
      }. Serving ${data.connectioncount || 0} connections and ${
        data.users.length
      } users.`,
    ).into(this);
    if (this.showmotd) {
      this.cmdHINT([Math.floor(Math.random() * hintstrings.size)]);
      this.showmotd = false;
    }
  }

  onHISTORY(messages) {
    if (messages && messages.length > 0) {
      this.backlogloading = true;
      messages.forEach((data) => this.source.parseAndDispatch({ data }));
      this.backlogloading = false;
      this.mainwindow.update(true);
    }
  }

  onPIN(msg) {
    if (this.pinnedMessage?.uuid === msg.uuid) {
      return;
    }
    this.pinnedMessage?.unpin();
    if (!msg.data) {
      return;
    }

    const usr = this.users.get(msg.nick.toLowerCase()) ?? new ChatUser(msg);
    this.pinnedMessage = MessageBuilder.pinned(
      msg.data,
      usr,
      msg.timestamp,
      msg.uuid,
    )
      .into(this)
      .pin(this, !checkIfPinWasDismissed(msg.uuid));
  }

  onQUIT(data) {
    const normalized = data.nick.toLowerCase();
    if (this.users.has(normalized)) {
      this.users.delete(normalized);
      this.autocomplete.remove(data.nick, true);
    }
  }

  /**
   * A batch of presence changes, sent in place of individual JOIN/QUIT events
   * when a lot of them land at once (a chat restart, say). Joiners arrive under
   * `users` and are already picked up by `onDISPATCH`, which harvests that key
   * from any event — only the departures need handling here.
   * @param {{users?: object[], removed?: object[]}} data
   */
  onUSERSDELTA(data) {
    (data.removed ?? []).forEach((user) => this.onQUIT(user));
  }

  onMSG(data) {
    const textonly = removeSlashCommand(data.data);
    const usr = this.users.get(data.nick.toLowerCase());
    const win = this.mainwindow;

    const message = MessageBuilder.message(data.data, usr, data.timestamp);
    if (win.containsMessage(message)) {
      return;
    }

    const isCombo =
      this.emoteService.canUserUseEmote(usr, textonly) &&
      removeSlashCommand(win.lastmessage?.message) === textonly;

    if (isCombo && win.lastmessage?.type === MessageTypes.EMOTE) {
      win.lastmessage.add(message);

      if (this.user.equalWatching(usr.watching)) {
        win.lastmessage.ui.classList.toggle('watching-same', true);
      }

      this.mainwindow.update();
      return;
    }

    if (isCombo && win.lastmessage?.type === MessageTypes.USER) {
      const lastMessage = win.lastmessage;
      win.removeLastMessage();
      const msg = MessageBuilder.emote(textonly, lastMessage.timestamp, [
        lastMessage,
        message,
      ]).into(this);

      if (this.user.equalWatching(usr.watching)) {
        msg.ui.classList.add('watching-same');
      }
      return;
    }

    if (!this.resolveMessage(data.nick, data.data, data.timestamp)) {
      message.into(this);
    }
  }

  onPOLLSTART(data) {
    this.chatpoll.startPoll(data);
  }

  onPOLLSTOP(data) {
    this.chatpoll.endPoll(data);
  }

  onVOTECAST(data) {
    this.chatpoll.castVote(data);
  }

  onVOTECOUNTED(data) {
    this.chatpoll.markVote(data.vote);
  }

  onMUTE(data) {
    // data.data is the nick which has been banned
    if (this.user.username === data.data.toLowerCase()) {
      MessageBuilder.command(
        `You have been muted by ${data.nick}.`,
        data.timestamp,
      ).into(this);

      // Every cached mute message calls `onMUTE()`. We perform this check
      // to avoid setting the timer for mutes that have already expired.
      if (isMuteActive(data)) {
        this.mutedtimer.setTimer(data.duration);
        this.mutedtimer.startTimer();
      }
    } else {
      MessageBuilder.command(
        `${data.data} muted by ${data.nick}.`,
        data.timestamp,
      ).into(this);
    }
    this.censor(data.data);
  }

  onUNMUTE(data) {
    // Chat sends this as System when the website lifts the mute (subscribing,
    // donating): there is no moderator to name.
    const by = new ChatUser(data).isSystem() ? '' : ` by ${data.nick}`;
    if (this.user.username === data.data.toLowerCase()) {
      MessageBuilder.command(
        `You have been unmuted${by}.`,
        data.timestamp,
      ).into(this);

      this.mutedtimer.stopTimer();
    } else {
      MessageBuilder.command(
        by ? `${data.data} unmuted${by}.` : `${data.data} has been unmuted.`,
        data.timestamp,
      ).into(this);
    }
  }

  onBAN(data) {
    // data.data is the nick which has been banned, no info about duration
    if (this.user.username === data.data.toLowerCase()) {
      MessageBuilder.command(
        `You have been banned by ${data.nick}. Check your profile for more information.`,
        data.timestamp,
      ).into(this);
      this.cmdBANINFO();
    } else {
      MessageBuilder.command(
        `${data.data} banned by ${data.nick}.`,
        data.timestamp,
      ).into(this);
    }
    this.censor(data.data);
  }

  onUNBAN(data) {
    if (this.user.username === data.data.toLowerCase()) {
      MessageBuilder.command(
        `You have been unbanned by ${data.nick}.`,
        data.timestamp,
      ).into(this);

      // Unbanning a user unmutes them, too.
      this.mutedtimer.stopTimer();
    } else {
      MessageBuilder.command(
        `${data.data} unbanned by ${data.nick}.`,
        data.timestamp,
      ).into(this);
    }
  }

  // not to be confused with an error the chat.source may send onSOCKETERROR.
  onERR(data) {
    const desc = data.description;
    if (desc === 'toomanyconnections' || desc === 'banned') {
      this.source.retryOnDisconnect = false;
    }

    // A rejected message is never echoed back, so stop waiting for it. The
    // error doesn't say which message it was for, but it's the one just sent
    // that trips the throttle and duplicate checks (`unresolved` is newest
    // first).
    if (MESSAGE_REJECTED_ERRORS.has(desc)) {
      this.unresolved.shift();
    }

    let message;

    switch (desc) {
      case 'banned': {
        let messageText =
          'You have been banned! Check your <a target="_blank" class="externallink" href="/profile" rel="nofollow">profile</a> for more information. <a target="_blank" class="externallink" href="/subscribe" rel="nofollow">Subscribing</a> or <a target="_blank" class="externallink" href="/donate" rel="nofollow">donating</a> removes non-permanent bans.';

        // Append ban appeal hint if a URL was provided.
        if (this.config.banAppealUrl) {
          messageText += ` Visit <a target="_blank" class="externallink" href="${this.config.banAppealUrl}" rel="nofollow">this page</a> to appeal.`;
        }

        // Use an unformatted `ChatMessage` to preserve the message's embedded HTML.
        message = new ChatMessage(messageText, null, MessageTypes.ERROR, true);
        break;
      }
      case 'muted': {
        this.mutedtimer.setTimer(data.muteTimeLeft);
        this.mutedtimer.startTimer();
        const messageText = `You are temporarily muted! You can chat again ${this.mutedtimer.getReadableDuration()}. <a target="_blank" class="externallink" href="/subscribe" rel="nofollow">Subscribe</a>, or <a target="_blank" class="externallink" href="/donate" rel="nofollow">donate</a>, to remove the mute immediately.`;

        message = new ChatMessage(messageText, null, MessageTypes.ERROR, true);
        break;
      }
      case 'submode': {
        const tier = data.tier || 1;
        const smTierText = tier > 1 ? ` (Tier ${tier}+)` : '';
        message = MessageBuilder.error(
          `The channel is currently in subscriber only mode${smTierText}`,
        );
        break;
      }
      case 'bannedphrase': {
        message = MessageBuilder.error(
          `Your message was blocked because it contained this banned phrase: "${data.filtered}".`,
        );
        break;
      }
      default:
        message = MessageBuilder.error(errorstrings.get(desc) || desc);
    }

    message.into(this, this.getActiveWindow());
  }

  onSOCKETERROR(/* e */) {
    // There is no information on the Error event of the socket.
    // We rely on the socket close event to tell us more about what happened.
    // MessageBuilder.error(errorstrings.get('socketerror')).into(this, this.getActiveWindow())
    // console.error(e)
  }

  onSUBONLY(data) {
    const isOn = data.data === 'on';
    this.subonly = isOn ? data.tier || 1 : 0;
    const tierText = this.subonly > 1 ? ` (Tier ${this.subonly}+)` : '';
    MessageBuilder.command(
      `Subscriber only mode${tierText} ${isOn ? 'enabled' : 'disabled'}${
        data.nick ? ` by ${data.nick}` : ''
      }.`,
      data.timestamp,
    ).into(this);
    if (
      this.subonly &&
      !this.user.isPrivileged() &&
      this.user.subTier < this.subonly
    ) {
      this.subonlyicon.attr(
        'title',
        this.subonly > 1
          ? `Subscriber only mode (Tier ${this.subonly}+)`
          : 'Subscriber only mode',
      );
      this.subonlyicon.show();
    } else {
      this.subonlyicon.hide();
    }
  }

  onBROADCAST(data) {
    MessageBuilder.broadcast(
      data.data,
      new ChatUser(data.user),
      data.uuid,
      data.timestamp,
    ).into(this);
  }

  onRELOAD() {
    const retryMilli = Math.floor(Math.random() * 30000) + 4000;
    setTimeout(() => window.location.reload(true), retryMilli);

    MessageBuilder.broadcast(
      `Reload incoming in ${Math.round(retryMilli / 1000)} seconds...`,
      new ChatUser({
        nick: 'System',
        id: -1,
      }),
      '',
    ).into(this);
  }

  async onREFRESHCHATASSETS(data) {
    if (!data?.cacheKey || data.cacheKey === this.config.cacheKey) {
      return;
    }
    this.config.cacheKey = data.cacheKey;
    await this.loadEmotesAndFlairs();
  }

  onSUBSCRIPTION(data) {
    MessageBuilder.subscription(data).into(this);

    // Don't add events when loading messages from history because the
    // `PAIDEVENTS` payload will contain those events
    if (!this.backlogloading) {
      const eventBarEvent = new EventBarEvent(
        this,
        MessageTypes.SUBSCRIPTION,
        data,
      );
      this.eventBar.add(eventBarEvent);
      if (this.eventBar.length === 1) {
        this.mainwindow.update();
      }
    }
  }

  onGIFTSUB(data) {
    MessageBuilder.gift(data).into(this);

    if (!this.backlogloading) {
      const eventBarEvent = new EventBarEvent(this, MessageTypes.GIFTSUB, data);
      this.eventBar.add(eventBarEvent);
      if (this.eventBar.length === 1) {
        this.mainwindow.update();
      }
    }
  }

  onMASSGIFT(data) {
    MessageBuilder.massgift(data).into(this);

    if (!this.backlogloading) {
      const eventBarEvent = new EventBarEvent(
        this,
        MessageTypes.MASSGIFT,
        data,
      );
      this.eventBar.add(eventBarEvent);
      if (this.eventBar.length === 1) {
        this.mainwindow.update();
      }
    }
  }

  onDONATION(data) {
    MessageBuilder.donation(data).into(this);

    if (!this.backlogloading) {
      const eventBarEvent = new EventBarEvent(
        this,
        MessageTypes.DONATION,
        data,
      );
      this.eventBar.add(eventBarEvent);
      if (this.eventBar.length === 1) {
        this.mainwindow.update();
      }
    }
  }

  toggleTTSAudio(button) {
    const url = button.dataset.audio;
    if (!url) {
      return;
    }
    if (this.ttsAudio && this.ttsAudioButton === button) {
      if (this.ttsAudio.paused) {
        this.ttsAudio.play().catch(() => {});
      } else {
        this.ttsAudio.pause();
      }
      return;
    }
    if (this.ttsAudio) {
      this.ttsAudio.pause();
    }
    const audio = new Audio(url);
    this.ttsAudio = audio;
    this.ttsAudioButton = button;
    const stopped = () => {
      button.classList.remove('playing');
      button.textContent = 'Play TTS';
    };
    audio.addEventListener('play', () => {
      button.classList.add('playing');
      button.textContent = 'Pause TTS';
    });
    audio.addEventListener('pause', stopped);
    audio.addEventListener('ended', stopped);
    audio.addEventListener('error', stopped);
    audio.play().catch(stopped);
  }

  onXPOST(data) {
    MessageBuilder.xpost(data).into(this);

    if (!this.backlogloading) {
      const eventBarEvent = new EventBarEvent(this, MessageTypes.XPOST, data);
      this.eventBar.add(eventBarEvent);
      if (this.eventBar.length === 1) {
        this.mainwindow.update();
      }
    }
  }

  onVESTABOARD_LEAD(data) {
    this.handleVestaboard(MessageTypes.VESTABOARD_LEAD, data);
  }

  onVESTABOARD_HOURLY(data) {
    this.handleVestaboard(MessageTypes.VESTABOARD_HOURLY, data);
  }

  onVESTABOARD_RESET(data) {
    this.handleVestaboard(MessageTypes.VESTABOARD_RESET, data);
  }

  handleVestaboard(type, data) {
    MessageBuilder.vestaboard(type, data).into(this);

    if (!this.backlogloading) {
      const eventBarEvent = new EventBarEvent(this, type, data);
      this.eventBar.add(eventBarEvent);
      if (this.eventBar.length === 1) {
        this.mainwindow.update();
      }
    }
  }

  onSPOTLIGHT(data) {
    this.applySpotlight(data);

    if (!this.backlogloading) {
      const eventBarEvent = new EventBarEvent(
        this,
        MessageTypes.SPOTLIGHT,
        data,
      );
      this.eventBar.add(eventBarEvent);
      if (this.eventBar.length === 1) {
        this.mainwindow.update();
      }
    }
  }

  onUNSPOTLIGHT(data) {
    this.removeSpotlight(data.key);
  }

  /**
   * Reconciles the spotlighted messages against the server's list, which is
   * replayed on every connection.
   *
   * Unlike `onPAIDEVENTS` this never touches the event bar: a spotlight older
   * than a minute has no chip left but still carries its emphasis.
   */
  onSPOTLIGHTS(spotlights) {
    const list = spotlights ?? [];
    const active = new Set(list.map((data) => data.key));

    for (const key of [...this.spotlights.keys()]) {
      if (!active.has(key)) {
        this.removeSpotlight(key);
      }
    }

    for (const data of list) {
      this.applySpotlight(data);
    }
  }

  /**
   * Marks a message as spotlighted.
   *
   * This re-asserts rather than diffing: on a reconnect `this.spotlights`
   * survives in memory while the window may have been rebuilt, so "already
   * known" must not be taken to mean "already on the DOM".
   */
  applySpotlight(data) {
    this.spotlights.set(data.key, data);
    this.findSpotlightedMessage(data.key)?.setSpotlight(
      data.key,
      data.spotlightedBy,
    );
  }

  removeSpotlight(key) {
    this.spotlights.delete(key);
    this.findSpotlightedMessage(key)?.setSpotlight(null);
  }

  /**
   * The message may legitimately be missing: it can predate the server's
   * backlog, or have been pruned from the window. The spotlight payload carries
   * the quoted text precisely so the chip and its card still work when it is.
   */
  findSpotlightedMessage(key) {
    return this.mainwindow.messages.find((message) => message.md5 === key);
  }

  onPAIDEVENTS(lines) {
    const events = lines.map((l) => {
      const { eventname, data } = this.source.parse({ data: l });
      return new EventBarEvent(this, eventname, data);
    });
    this.eventBar.replaceEvents(events);

    this.mainwindow.update();
    this.eventBar.sort();
  }

  onADDPHRASE(data) {
    MessageBuilder.command(`Phrase "${data.data}" added.`, data.timestamp).into(
      this,
    );
  }

  onREMOVEPHRASE(data) {
    MessageBuilder.command(
      `Phrase "${data.data}" removed.`,
      data.timestamp,
    ).into(this);
  }

  onPRIVMSGSENT() {
    if (this.mainwindow.visible) {
      MessageBuilder.info('Your message has been sent.').into(this);
    }
  }

  onPRIVMSG(data) {
    const normalized = data.nick.toLowerCase();
    if (!this.ignored(normalized, data.data)) {
      const conv = this.ensureConversation(data.nick);
      conv.nick = data.nick;
      conv.lastMessage = data.data;
      conv.timestamp = data.timestamp;
      conv.lastMessageFromMe = false;

      const user = this.users.get(normalized) || new ChatUser(data.nick);
      const messageid = Object.hasOwn(data, 'messageid')
        ? data.messageid
        : null;
      const whisperMenu = this.menus.get('whisper-users');

      if (this.settings.get('showhispersinchat')) {
        MessageBuilder.whisper(
          data.data,
          user,
          this.user.username,
          data.timestamp,
          messageid,
        ).into(this);
      }
      if (this.settings.get('notificationwhisper') && this.ishidden) {
        this.showNotification(
          `${data.nick} whispered ...`,
          data.data,
          data.timestamp,
          this.settings.get('notificationtimeout'),
        );
      }

      const win = this.getWindow(normalized);
      if (win) {
        const message = MessageBuilder.historical(
          data.data,
          user,
          data.timestamp,
        );
        // Matched against the history page, which may hold it too.
        message.messageId = messageid;
        message.into(this, win);
      }
      if (win === this.getActiveWindow()) {
        fetch(`${this.config.api.base}/api/messages/msg/${messageid}/open`, {
          credentials: 'include',
          method: 'POST',
          headers: { 'X-CSRF-Guard': 'YEE' },
        }).catch();
      } else {
        conv.unread += 1;
        whisperMenu.incrementUnread(1);
      }
      this.replyusername = user.displayName;
      whisperMenu.bumpConversation(normalized);
      this.redrawWindowIndicators();
    }
  }

  /**
   * COMMANDS
   */

  cmdSEND(raw) {
    if (raw !== '') {
      const win = this.getActiveWindow();
      const slashCommand = getSlashCommand(raw);
      const isMeCommand = slashCommand === 'ME';
      const textOnly = removeSlashCommand(raw);

      // COMMAND
      if (slashCommand && !isMeCommand) {
        // Clear the input and add to history, before we do the emit
        // This makes it possible for commands to change the input.value, else it would be cleared after the command is run.
        this.inputhistory.add(raw);
        this.input.val('');

        if (win !== this.mainwindow && slashCommand !== 'EXIT') {
          MessageBuilder.error(
            `No commands in private windows. Try /exit`,
          ).into(this, win);
        } else if (this.control.listeners.has(slashCommand)) {
          const argsString = raw.substring(slashCommand.length + 1) || '';
          const parts = argsString.match(/([^ ]+)/g);
          const parsedArgs = yargsParser(argsString);
          this.control.emit(slashCommand, parts || [], parsedArgs);
        } else {
          MessageBuilder.error(`Unknown command. Try /help`).into(this, win);
        }
      }
      // LOGIN
      else if (!this.authenticated) {
        ChatStore.write('chat.preLoginText', raw);
        this.loginscrn.show();
      }
      // WHISPER
      else if (win !== this.mainwindow) {
        MessageBuilder.message(raw, this.user).into(this, win);
        this.source.send('PRIVMSG', { nick: win.name, data: raw });
        this.recordSentWhisper(win.name, raw);
        this.input.val('');
      }
      // VOTE
      else if (
        this.chatpoll.isPollStarted() &&
        this.chatpoll.isMsgVoteCastFmt(textOnly)
      ) {
        if (this.chatpoll.poll.canVote) {
          MessageBuilder.info(`Your vote has been cast!`).into(this);
          this.source.send('CASTVOTE', { vote: raw });
          this.input.val('');
        } else {
          MessageBuilder.error(`You have already voted!`).into(this);
          this.input.val('');
        }
      }
      // EMOTE SPAM
      else if (
        this.source.isConnected() &&
        this.emoteService.getEmote(textOnly)
      ) {
        // Its easier to deal with combos with the this.unresolved flow
        this.source.send('MSG', { data: raw });
        this.inputhistory.add(raw);
        this.input.val('');
      }
      // MESSAGE
      else {
        // We add the message to the gui immediately
        // But we will also get the MSG event, so we need to make sure we dont add the message to the gui again.
        // We do this by storing the message in the unresolved array
        // The onMSG then looks in the unresolved array for the message using the nick + message
        // If found, the message is not added to the gui, its removed from the unresolved array and the message.resolve method is run on the message
        const message = MessageBuilder.message(raw, this.user).into(this);
        this.unresolved.unshift(message);
        this.source.send('MSG', { data: raw });
        this.inputhistory.add(raw);
        this.input.val('');
      }
    }
  }

  onUPDATEUSER(data) {
    if (this.user?.id === data.id) {
      this.setUser(data);
      for (const window of this.windows.values()) {
        window.updateMessages(this);
      }
    }
  }

  onDEATH(data) {
    const user =
      this.users.get(data.nick.toLowerCase()) ?? new ChatUser(data.nick);
    if (this.user.username === data.nick.toLowerCase()) {
      if (isMuteActive(data)) {
        this.mutedtimer.setTimer(data.duration);
        this.mutedtimer.startTimer();
      }
    }
    this.censor(data.nick);
    MessageBuilder.death(data.data, user, data.timestamp).into(this);
  }

  onEVENTSELECTED() {
    // Hide full pinned message interface to make everything look nice
    if (this.pinnedMessage) {
      this.pinnedMessage.hidden = true;
    }
  }

  onEVENTUNSELECTED() {
    if (this.pinnedMessage) {
      this.pinnedMessage.hidden = false;
    }
  }

  cmdSHOWPOLL() {
    if (this.chatpoll.poll) {
      this.chatpoll.show();
    } else {
      MessageBuilder.error("There hasn't been a poll yet.").into(this);
    }
  }

  cmdPOLL(args, command) {
    const slashCommand = `/${command.toLowerCase()}`;
    const { hidden, parts } = parsePollFlags(args);
    const textOnly = parts.join(' ');

    try {
      // Assume the command's format is invalid if an exception is thrown.
      parseQuestionAndTime(textOnly);
    } catch {
      MessageBuilder.info(
        `Usage: ${slashCommand} [--hidden] <question>? <option 1> or <option 2> [or <option 3> [or <option 4> ... [or <option n>]]] [<time>].`,
      ).into(this);
      return;
    }

    if (this.chatpoll.isPollStarted()) {
      MessageBuilder.error('Poll already started.').into(this);
      return;
    }

    if (!this.chatpoll.hasPermission(this.user)) {
      MessageBuilder.error('You do not have permission to start a poll.').into(
        this,
      );
      return;
    }

    const { question, options, time } = parseQuestionAndTime(textOnly);
    const dataOut = {
      weighted: slashCommand === '/spoll',
      hidden,
      time,
      question,
      options,
    };
    this.source.send('STARTPOLL', dataOut);
  }

  cmdPOLLSTOP() {
    if (!this.chatpoll.isPollStarted()) {
      MessageBuilder.error('No poll started.').into(this);
      return;
    }
    if (!this.chatpoll.hasPermission(this.user)) {
      MessageBuilder.error(
        'You do not have permission to stop this poll.',
      ).into(this);
      return;
    }

    this.source.send('STOPPOLL', {});
  }

  cmdEMOTES() {
    MessageBuilder.info(
      `Available emotes: ${this.emoteService.prefixes.join(', ')}.`,
    ).into(this);
  }

  cmdHELP() {
    MessageBuilder.info(this.commands.generateUserHelpStrings()).into(this);
    if (this.user.hasModPowers()) {
      MessageBuilder.info(this.commands.generateAdminHelpStrings()).into(this);
    }
  }

  cmdHINT(parts) {
    const arr = [...hintstrings];
    const i = parts && parts[0] ? parseInt(parts[0], 10) - 1 : -1;
    if (i > 0 && i < hintstrings.size) {
      MessageBuilder.info(arr[i][1]).into(this);
    } else {
      if (
        this.lasthintindex === undefined ||
        this.lasthintindex === arr.length - 1
      ) {
        this.lasthintindex = 0;
      } else {
        this.lasthintindex += 1;
      }
      MessageBuilder.info(arr[this.lasthintindex][1]).into(this);
    }
  }

  cmdIGNORE(parts) {
    if (!parts[0]) {
      if (this.ignoring.size <= 0) {
        MessageBuilder.info('Your ignore list is empty.').into(this);
      } else {
        MessageBuilder.info(
          `Ignoring the following people: ${Array.from(
            this.ignoring.values(),
          ).join(', ')}.`,
        ).into(this);
      }
    } else if (
      parts.some((username) => username.toLowerCase() === this.user.username)
    ) {
      MessageBuilder.info("You can't add yourself to your ignore list.").into(
        this,
      );
    } else {
      // this is a little ugly, but it allows us to not ignore anything if there's an invalid nick in there
      // think that's less confusing/nicer compared to partially ignoring
      const validUsernames = new Set();
      // .some() stops iterating over the array if the inner function returns true
      // which is perfect for our use case
      const failure = parts.some((username) => {
        if (!nickregex.test(username)) {
          MessageBuilder.info(
            `${username} is not a valid nick - /ignore <nick> OR /ignore <nick_1> <nick_2> ... <nick_n>.`,
          ).into(this);
          return true;
        }
        validUsernames.add(username);
        return false;
      });
      if (!failure) {
        validUsernames.forEach((username) => {
          const user = this.users.get(username);
          if (user?.isBot()) {
            MessageBuilder.info(
              `You cannot ignore ${username} because they are a bot.`,
            ).into(this);
            validUsernames.delete(username);
            return;
          }
          this.ignore(username, true);
          if (user) {
            this.autocomplete.remove(user.displayName, true);
          }
        });
        const resultArray = Array.from(validUsernames.values());
        if (validUsernames.size === 0) {
          return;
        }
        const resultMessage =
          validUsernames.size === 1
            ? `Ignoring ${resultArray[0]}`
            : `Added the following people to your ignore list: ${resultArray.join(
                ', ',
              )}`;
        MessageBuilder.status(resultMessage).into(this);
      }
    }
  }

  cmdUNIGNORE(parts) {
    if (parts.length > 0) {
      // see comment in cmdIGNORE for explanation
      const validUsernames = new Set();
      const failure = parts.some((username) => {
        if (!nickregex.test(username)) {
          MessageBuilder.info(
            `${username} is not a valid nick - /unignore <nick> OR /unignore <nick_1> <nick_2> ... <nick_n>.`,
          ).into(this);
          return true;
        }
        validUsernames.add(username);
        return false;
      });
      if (!failure) {
        validUsernames.forEach((username) => {
          this.ignore(username, false);
          const user = this.users.get(username);
          if (user) {
            this.autocomplete.add(user.displayName, false, Date.now());
          }
        });
        const haveOrHas = parts.length === 1 ? 'has' : 'have';
        MessageBuilder.status(
          `${Array.from(validUsernames.values()).join(
            ', ',
          )} ${haveOrHas} been removed from your ignore list`,
        ).into(this);
      }
    } else {
      MessageBuilder.error(
        'Invalid nick - /unignore <nick> OR /unignore <nick_1> <nick_2> ... <nick_n>',
      ).into(this);
    }
  }

  cmdUNIGNOREALL(parts) {
    const confirmation = parts[0] || null;
    if (
      !confirmation ||
      (confirmation.toLowerCase() !== 'yes' &&
        confirmation.toLowerCase() !== 'y')
    ) {
      MessageBuilder.error(
        'This command requires confirmation - /unignoreall yes OR /unignoreall y',
      ).into(this);
    } else {
      this.unignoreall();
      MessageBuilder.status(`Your ignore list has been cleared.`).into(this);
    }
  }

  cmdMUTE(parts) {
    if (parts.length === 0) {
      MessageBuilder.info(`Usage: /mute <nick> [<time>].`).into(this);
    } else if (!nickregex.test(parts[0])) {
      MessageBuilder.info(`Invalid nick - /mute <nick> [<time>].`).into(this);
    } else {
      const duration = parts[1] ? this.parseTimeInterval(parts[1]) : null;
      if (duration && duration > 0) {
        this.source.send('MUTE', { data: parts[0], duration });
      } else {
        this.source.send('MUTE', { data: parts[0] });
      }
    }
  }

  cmdBAN(parts, command) {
    if (parts.length === 0 || parts.length < 3) {
      MessageBuilder.info(
        `Usage: /${command} <nick> <time> <reason> (time can be 'permanent').`,
      ).into(this);
    } else if (!nickregex.test(parts[0])) {
      MessageBuilder.info('Invalid nick.').into(this);
    } else if (!parts[2]) {
      MessageBuilder.error('Providing a reason is mandatory.').into(this);
    } else {
      const payload = {
        nick: parts[0],
        reason: parts.slice(2, parts.length).join(' '),
      };
      if (/^perm/i.test(parts[1])) {
        payload.ispermanent = true;
      } else {
        payload.duration = this.parseTimeInterval(parts[1]);
      }

      payload.banip = command === 'IPBAN';

      this.source.send('BAN', payload);
    }
  }

  cmdUNBAN(parts, command) {
    if (parts.length === 0) {
      MessageBuilder.info(`Usage: /${command} <nick>.`).into(this);
    } else if (!nickregex.test(parts[0])) {
      MessageBuilder.info('Invalid nick.').into(this);
    } else {
      this.source.send(command, { data: parts[0] });
    }
  }

  cmdSUBONLY(parts, command) {
    if (/^off$/i.test(parts[0])) {
      this.source.send(command.toUpperCase(), { data: 'off' });
    } else if (/^on$/i.test(parts[0])) {
      this.source.send(command.toUpperCase(), { data: 'on', tier: 1 });
    } else if (/^[1-5]$/.test(parts[0])) {
      this.source.send(command.toUpperCase(), {
        data: 'on',
        tier: parseInt(parts[0], 10),
      });
    } else {
      MessageBuilder.error(
        `Invalid argument - /${command.toLowerCase()} on | off | <tier 1-5>`,
      ).into(this);
    }
  }

  cmdMAXLINES(parts, command) {
    if (parts.length === 0) {
      MessageBuilder.info(
        `Maximum lines stored: ${this.settings.get('maxlines')}.`,
      ).into(this);
      return;
    }
    const newmaxlines = Math.abs(parseInt(parts[0], 10));
    if (!newmaxlines) {
      MessageBuilder.info(
        `Invalid argument - /${command} is expecting a number.`,
      ).into(this);
    } else {
      this.settings.set('maxlines', newmaxlines);
      this.applySettings();
      MessageBuilder.info(`Set maximum lines to ${newmaxlines}.`).into(this);
    }
  }

  cmdHIGHLIGHT(parts, command) {
    const highlights = this.settings.get('highlightnicks');
    if (parts.length === 0) {
      if (highlights.length > 0) {
        MessageBuilder.info(
          `Currently highlighted users: ${highlights.join(',')}.`,
        ).into(this);
      } else {
        MessageBuilder.info(`No highlighted users.`).into(this);
      }
      return;
    }

    if (!nickregex.test(parts[0])) {
      MessageBuilder.error(`Invalid nick - /${command} nick`).into(this);
      return;
    }

    const nick = parts[0].toLowerCase();
    const i = highlights.indexOf(nick);
    switch (command) {
      case 'UNHIGHLIGHT':
        if (i !== -1) {
          highlights.splice(i, 1);
        }
        break;
      case 'HIGHLIGHT':
      default:
        if (i === -1) {
          highlights.push(nick);
        }
        break;
    }

    MessageBuilder.info(
      command.toUpperCase() === 'HIGHLIGHT'
        ? `Highlighting ${nick}.`
        : `No longer highlighting ${nick}.`,
    ).into(this);

    this.settings.set('highlightnicks', highlights);
    this.applySettings();
  }

  cmdTIMESTAMPFORMAT(parts) {
    if (parts.length === 0) {
      MessageBuilder.info(
        `Current format: ${this.settings.get(
          'timestampformat',
        )} (the default is 'HH:mm', for more info: http://momentjs.com/docs/#/displaying/format/)`,
      ).into(this);
    } else {
      const format = parts.join(' ');
      if (!/^[a-z :.,-\\*]+$/i.test(format)) {
        MessageBuilder.error(
          'Invalid format, see: http://momentjs.com/docs/#/displaying/format/',
        ).into(this);
      } else {
        this.settings.set('timestampformat', format);
        this.applySettings();
        MessageBuilder.info(`New format: ${format}.`).into(this);
      }
    }
  }

  cmdBROADCAST(parts) {
    this.source.send('BROADCAST', { data: parts.join(' ') });
  }

  cmdRELOADUSERS() {
    this.source.send('RELOADUSERS', {});
  }

  cmdWHISPER(parts) {
    if (!parts[0] || !nickregex.test(parts[0])) {
      MessageBuilder.error('Invalid nick - /msg nick message').into(this);
    } else if (parts[0].toLowerCase() === this.user.username) {
      MessageBuilder.error('Cannot send a message to yourself').into(this);
    } else {
      const data = parts.slice(1, parts.length).join(' ');
      this.replyusername = parts[0];
      this.source.send('PRIVMSG', { nick: parts[0], data });
      this.recordSentWhisper(parts[0], data);
    }
  }

  /**
   * Record a whisper the user just sent so its conversation shows the latest
   * message and floats to the top of the list. Never touches the unread badge
   * — sending does not create unread mail for the sender.
   */
  recordSentWhisper(nick, text) {
    const conv = this.ensureConversation(nick);
    conv.lastMessage = text;
    conv.timestamp = Date.now();
    conv.lastMessageFromMe = true;
    this.menus.get('whisper-users').bumpConversation(nick.toLowerCase());
  }

  cmdCONNECT(parts) {
    this.source.connect(parts[0]);
  }

  cmdTAG(parts) {
    if (parts.length === 0) {
      if (this.taggednicks.size > 0) {
        let tags = 'Tagged nicks\n\n';
        this.taggednicks.forEach((color, nick) => {
          const note = this.taggednotes.has(nick)
            ? this.taggednotes.get(nick)
            : '';
          tags += `    ${nick} (${color}) ${note}\n`;
        });
        MessageBuilder.info(`${tags}\n`).into(this);
      } else {
        MessageBuilder.info(`No tagged nicks.`).into(this);
      }
      MessageBuilder.info(
        `Usage. /tag <nick> [<color>, <note>]\n(Available colors: ${tagcolors.join(
          ', ',
        )})`,
      ).into(this);
      return;
    }
    if (!nickregex.test(parts[0])) {
      MessageBuilder.error('Invalid nick - /tag <nick> [<color>, <note>]').into(
        this,
      );
      return;
    }
    const n = parts[0].toLowerCase();
    if (n === this.user.username) {
      MessageBuilder.error('Cannot tag yourself').into(this);
      return;
    }
    if (!this.users.has(n)) {
      MessageBuilder.error('User must be present in chat to tag.').into(this);
      return;
    }
    if (this.taggednicks.has(n) && parts.length === 1) {
      const note = this.taggednotes.has(n) ? this.taggednotes.get(n) : '';
      const color = this.taggednicks.get(n);
      MessageBuilder.info(`${n} (${color}) ${note}`).into(this);
      MessageBuilder.info(
        `Usage. /tag <nick> [<color>, <note>]\n(Available colors: ${tagcolors.join(
          ', ',
        )})`,
      ).into(this);
      return;
    }

    let color;
    let note = this.taggednotes.has(n) ? this.taggednotes.get(n) : '';
    if (parts[1]) {
      if (tagcolors.indexOf(parts[1].toLowerCase()) !== -1) {
        color = parts[1].toLowerCase();
        note = parts[2] ? parts.slice(2, parts.length).join(' ') : note;
      } else {
        color = tagcolors[Math.floor(Math.random() * tagcolors.length)];
        note = parts[1] ? parts.slice(1, parts.length).join(' ') : note;
      }
      if (note.length > 100) {
        note = note.substr(0, 100);
      }
    } else {
      color = tagcolors[Math.floor(Math.random() * tagcolors.length)];
    }

    this.taggednicks.set(n, color);
    this.taggednotes.set(n, note);
    this.settings.set('taggednicks', [...this.taggednicks]);
    this.settings.set('taggednotes', [...this.taggednotes]);
    this.applySettings();
    MessageBuilder.info(`Tagged ${parts[0]} as ${color}.`).into(this);
  }

  cmdUNTAG(parts) {
    if (parts.length === 0) {
      if (this.taggednicks.size > 0) {
        let tags = 'Tagged nicks\n\n';
        this.taggednicks.forEach((color, nick) => {
          const note = this.taggednotes.has(nick)
            ? this.taggednotes.get(nick)
            : '';
          tags += `    ${nick} (${color}) ${note}\n`;
        });
        MessageBuilder.info(`${tags}\n`).into(this);
      } else {
        MessageBuilder.info(`No tagged nicks.`).into(this);
      }
      MessageBuilder.info(`Usage. /untag <nick>`).into(this);
      return;
    }
    if (!nickregex.test(parts[0])) {
      MessageBuilder.error(
        'Invalid nick - /untag <nick> [<color>, <note>]',
      ).into(this);
      return;
    }
    const n = parts[0].toLowerCase();

    this.mainwindow
      .getlines(`.msg-user[data-username="${n}"]`)
      .forEach((line) => {
        const classesToRemove = this.removeClasses(
          'msg-tagged',
          line.classList.value,
        );
        classesToRemove.forEach((className) =>
          line.classList.remove(className),
        );
        line.querySelector('.user').removeAttribute('title');
      });

    this.taggednicks.delete(n);
    this.taggednotes.delete(n);
    this.settings.set('taggednicks', [...this.taggednicks]);
    this.settings.set('taggednotes', [...this.taggednotes]);
    this.applySettings();
    MessageBuilder.info(`Un-tagged ${n}.`).into(this);
  }

  cmdUNTAGALL(parts) {
    const confirmation = parts[0] || null;
    if (
      !confirmation ||
      (confirmation.toLowerCase() !== 'yes' &&
        confirmation.toLowerCase() !== 'y')
    ) {
      MessageBuilder.error(
        'This command requires confirmation - /untagall yes OR /untagall y',
      ).into(this);
    } else {
      [...this.taggednicks.keys()].forEach((n) => {
        this.mainwindow
          .getlines(`.msg-user[data-username="${n}"]`)
          .forEach((line) => {
            const classesToRemove = this.removeClasses(
              'msg-tagged',
              line.classList.value,
            );
            classesToRemove.forEach((className) =>
              line.classList.remove(className),
            );
            line.querySelector('.user').removeAttribute('title');
          });
      });
      this.taggednicks.clear();
      this.taggednotes.clear();
      this.settings.set('taggednicks', [...this.taggednicks]);
      this.settings.set('taggednotes', [...this.taggednotes]);
      this.applySettings();
      MessageBuilder.status(`Your tags have been cleared.`).into(this);
    }
  }

  cmdEMBED(parts) {
    const { location } = window.top || window.parent || window;
    try {
      location.hash = this.hashLinkConverter.convert(parts[0]);
    } catch (error) {
      MessageBuilder.error(error.message).into(this);
      MessageBuilder.info(
        'Usage: /embed <link> OR /e <link> (Valid links: Twitch streams, VODs, clips, Youtube, Rumble, Kick streams, AngelThump streams)',
      ).into(this);
    }
  }

  cmdPOSTEMBED(parts) {
    const { location } = window.top || window.parent || window;
    try {
      const hashLink = this.hashLinkConverter.convert(parts[0]);
      this.source.send('MSG', {
        data: `${hashLink} ${parts.slice(1).join(' ')}`,
      });
    } catch (error) {
      if (location.hash) {
        this.source.send('MSG', {
          data: `${location.hash} ${parts.join(' ')}`,
        });
      } else {
        if (error.message === MISSING_ARG_ERROR) {
          MessageBuilder.error('Nothing embedded').into(this);
        } else {
          MessageBuilder.error(error.message).into(this);
        }
        MessageBuilder.info(
          'Usage: /postembed [<link>] [<message>] (Alias: /pe) (Valid links: Twitch streams, VODs, clips, Youtube, Rumble, Kick streams, AngelThump streams)',
        ).into(this);
      }
    }
  }

  cmdBANINFO() {
    MessageBuilder.info('Loading ban info ...').into(this);
    fetch(`${this.config.api.base}/api/chat/me/ban`, { credentials: 'include' })
      .then((res) => res.json())
      .then((data) => {
        if (data === 'bannotfound') {
          MessageBuilder.info(`You have no active bans. Thank you.`).into(this);
          return;
        }
        const b = {
          id: 0,
          userid: 0,
          username: '',
          targetuserid: '',
          targetusername: '',
          ipaddress: '',
          reason: '',
          starttimestamp: '',
          endtimestamp: '',
          ...data,
        };
        const by = b.username ? b.username : 'Chat';
        const start = moment
          .utc(b.starttimestamp)
          .local()
          .format(DATE_FORMATS.FULL);
        if (!b.endtimestamp) {
          MessageBuilder.info(
            `Permanent ban by ${by} started on ${start}.`,
          ).into(this);
        } else {
          const end = moment.utc(b.endtimestamp).local().calendar();
          MessageBuilder.info(
            `Temporary ban by ${by} started on ${start} and ending by ${end}.`,
          ).into(this);
        }
        if (b.reason) {
          const m = MessageBuilder.message(
            b.reason,
            new ChatUser(by),
            b.starttimestamp,
          );
          m.historical = true;
          m.into(this);
        }
        MessageBuilder.info(`End of ban information.`).into(this);
      })
      .catch(() =>
        MessageBuilder.error(
          'Error loading ban info. Check your profile.',
        ).into(this),
      );
  }

  cmdOPEN(parts) {
    if (!parts[0]) {
      MessageBuilder.error(
        'No nick specified - /open <nick> OR /o <nick>',
      ).into(this);
      return;
    }

    if (parts.length > 1) {
      MessageBuilder.error(
        'Too many arguments provided - /open <nick> OR /o <nick>',
      ).into(this);
      return;
    }

    const normalized = parts[0].toLowerCase();

    if (!nickregex.test(normalized)) {
      MessageBuilder.error('Invalid nick - /open <nick> OR /o <nick>').into(
        this,
      );
      return;
    }

    if (normalized === this.user.username) {
      MessageBuilder.error(
        "Can't open a convo with yourself - /open <nick> OR /o <nick>",
      ).into(this);
      return;
    }

    const win = this.getWindow(normalized);
    if (win != null) {
      this.windowToFront(normalized);
    } else {
      this.ensureConversation(normalized);
      this.openConversation(normalized);
    }
  }

  cmdEXIT() {
    const win = this.getActiveWindow();
    if (win !== this.mainwindow) {
      this.windowToFront(this.mainwindow.name);
      this.removeWindow(win.name);
    }
  }

  cmdREPLY() {
    const win = this.getActiveWindow();
    const lastuser =
      win.lastmessage && win.lastmessage.user
        ? win.lastmessage.user.displayName
        : null;
    const username =
      this.replyusername !== null && this.replyusername !== ''
        ? this.replyusername
        : lastuser;
    if (username === null) {
      MessageBuilder.info(`No one to reply to. :(`).into(this);
    } else {
      this.input.val(`/w ${username} `);
    }
    this.input.focus();
  }

  cmdSTALK(parts) {
    if (!this.config.stalkEnabled) {
      MessageBuilder.error('The `/stalk` command is disabled.').into(this);
      return;
    }

    if (parts[0] && /^\d+$/.test(parts[0])) {
      parts[1] = parts[0];
      parts[0] = this.user.username;
    }
    if (!parts[0] || !nickregex.test(parts[0].toLowerCase())) {
      MessageBuilder.error('Invalid nick - /stalk <nick> <limit>').into(this);
      return;
    }
    if (this.busystalk) {
      MessageBuilder.error(`Still busy stalking ${[parts[0]]} ...`).into(this);
      return;
    }
    this.busystalk = true;
    const limit = parts[1] ? parseInt(parts[1], 10) : 3;
    MessageBuilder.info(`Getting messages from ${[parts[0]]} ...`).into(this);

    fetch(
      `${this.config.api.base}/api/chat/stalk?username=${encodeURIComponent(
        parts[0],
      )}&limit=${limit}`,
      { credentials: 'include' },
    )
      .then((res) => res.json())
      .then((d) => {
        if (!d.success || !d.data?.lines || d.data.lines.length === 0) {
          MessageBuilder.info(`No messages from ${parts[0]}.`).into(this);
        } else {
          const date = moment
            .utc(d.data.lines[d.data.lines.length - 1].timestamp * 1000)
            .local()
            .format(DATE_FORMATS.FULL);
          MessageBuilder.info(`Stalked ${parts[0]} last seen ${date}.`).into(
            this,
          );
          d.data.lines.forEach((a) =>
            MessageBuilder.historical(
              a.text,
              new ChatUser(d.data.nick),
              a.timestamp * 1000,
            ).into(this),
          );
        }
      })
      .catch(() =>
        MessageBuilder.error(
          `No messages from ${parts[0]} received. Try again later.`,
        ).into(this),
      )
      .then(() => {
        this.busystalk = false;
      });
  }

  cmdMENTIONS(parts) {
    if (!this.config.mentionsEnabled) {
      MessageBuilder.error('The `/mentions` command is disabled.').into(this);
      return;
    }

    if (parts[0] && /^\d+$/.test(parts[0])) {
      parts[1] = parts[0];
      parts[0] = this.user.username;
    }
    if (!parts[0]) {
      parts[0] = this.user.username;
    }
    if (!parts[0] || !nickregex.test(parts[0].toLowerCase())) {
      MessageBuilder.error('Invalid nick - /mentions <nick> <limit>').into(
        this,
      );
      return;
    }
    if (this.busymentions) {
      MessageBuilder.error(`Still busy getting ${[parts[0]]}'s mentions`).into(
        this,
      );
      return;
    }
    this.busymentions = true;
    const limit = parts[1] ? parseInt(parts[1], 10) : 3;
    MessageBuilder.info(`Getting mentions for ${[parts[0]]} ...`).into(this);
    fetch(
      `${this.config.api.base}/api/chat/mentions?username=${encodeURIComponent(
        parts[0],
      )}&limit=${limit}`,
      { credentials: 'include' },
    )
      .then((res) => res.json())
      .then((d) => {
        if (!d.success || !d.data || d.data.length === 0) {
          MessageBuilder.info(`No mentions for ${parts[0]}.`).into(this);
        } else {
          const date = moment
            .utc(d.data[d.data.length - 1].date * 1000)
            .local()
            .format(DATE_FORMATS.FULL);
          MessageBuilder.info(
            `Mentions for ${parts[0]} last seen ${date}.`,
          ).into(this);
          d.data.forEach((a) =>
            MessageBuilder.historical(
              a.text,
              new ChatUser(a.nick),
              a.date * 1000,
            ).into(this),
          );
        }
      })
      .catch(() =>
        MessageBuilder.error(
          `No mentions for ${parts[0]} received. Try again later.`,
        ).into(this),
      )
      .then(() => {
        this.busymentions = false;
      });
  }

  cmdHOST(_, args) {
    let url = args._[0];
    const { displayName, title } = args;

    if (
      !this.user.hasAnyRoles(
        UserRoles.ADMIN,
        UserRoles.MODERATOR,
        UserRoles.HOST,
      )
    ) {
      MessageBuilder.error(errorstrings.get('nopermission')).into(this);
      return;
    }

    if (!url) {
      MessageBuilder.error(
        'No argument provided - /host [--display-name <display-name>] [--title <title>] <url>',
      ).into(this);
      return;
    }

    try {
      // new URL() will throw an invalid error if the provided url
      // does not start with http(s)//.
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        url = `https://${url}`;
      }

      new URL(url);
    } catch {
      MessageBuilder.error(
        'Invalid url - /host [--display-name <display-name>] [--title <title>] <url>',
      ).into(this);
      return;
    }

    fetch(`${this.config.api.base}/api/stream/host`, {
      body: JSON.stringify({ url, displayName, title }),
      credentials: 'include',
      method: 'POST',
      headers: { 'X-CSRF-Guard': 'YEE' },
    })
      .then((res) => res.json())
      .then((data) => {
        if (!data.success) {
          MessageBuilder.error(data.message).into(this);
        }
      });
  }

  cmdUNHOST() {
    if (
      !this.user.hasAnyRoles(
        UserRoles.ADMIN,
        UserRoles.MODERATOR,
        UserRoles.HOST,
      )
    ) {
      MessageBuilder.error(errorstrings.get('nopermission')).into(this);
      return;
    }

    fetch(`${this.config.api.base}/api/stream/unhost`, {
      credentials: 'include',
      method: 'POST',
      headers: { 'X-CSRF-Guard': 'YEE' },
    })
      .then((res) => res.json())
      .then((data) => {
        if (!data.success) {
          MessageBuilder.error(data.message).into(this);
        }
      });
  }

  cmdPIN(parts) {
    if (!parts.length) {
      MessageBuilder.error('No message provided - /pin <message>').into(this);
      return;
    }
    this.source.send('PIN', { data: parts.join(' ') });
  }

  cmdUNPIN() {
    this.source.send('PIN', { data: '' });
  }

  cmdADDPHRASE(parts) {
    if (!this.user.hasModPowers()) {
      MessageBuilder.error(errorstrings.get('nopermission')).into(this);
      return;
    }

    if (!parts.length) {
      MessageBuilder.error('No phrase provided - /addphrase <phrase>').into(
        this,
      );
      return;
    }

    this.source.send('ADDPHRASE', { data: parts.join(' ') });
  }

  cmdREMOVEPHRASE(parts) {
    if (!this.user.hasModPowers()) {
      MessageBuilder.error(errorstrings.get('nopermission')).into(this);
      return;
    }

    if (!parts.length) {
      MessageBuilder.error('No phrase provided - /removephrase <phrase>').into(
        this,
      );
      return;
    }

    this.source.send('REMOVEPHRASE', { data: parts.join(' ') });
  }

  cmdDIE() {
    this.source.send('DIE', { data: '' });
  }

  openConversation(nick) {
    const normalized = nick.toLowerCase();
    const conv = this.whispers.get(normalized);
    if (conv) {
      ChatMenu.closeMenus(this);
      if (!this.windows.has(normalized)) {
        this.createConversation(conv, nick, normalized);
      }
      this.windowToFront(normalized);
      this.menus.get('whisper-users').redraw();
      if (this.isDesktop) {
        this.input.focus();
      }
    }
  }

  createConversation(conv, nick, normalized) {
    const user = this.users.get(normalized) || new ChatUser(nick);
    const win = new ChatWindow(
      normalized,
      'chat-output-whisper',
      user.displayName,
    ).into(this);
    win.dayDividers = true;
    // `failed` holds off filling the view after an error, until a page loads.
    const history = {
      loading: false,
      more: false,
      oldest: null,
      failed: false,
      error: null,
    };

    const fetchHistory = (before = null) => {
      const url = new URL(
        `${this.config.api.base}/api/messages/usr/${encodeURIComponent(
          user.displayName,
        )}/inbox`,
        window.location.href,
      );
      if (before) {
        url.searchParams.set('last-timestamp', before);
      }
      return fetch(url.toString(), { credentials: 'include' })
        .then((res) => res.json())
        .then((data) => {
          if (data.error) {
            const error = new Error(data.error);
            // Written for people, unlike a network or parse error.
            error.fromServer = true;
            throw error;
          }
          return Array.isArray(data) ? data : [];
        });
    };

    const failure = (e, fallback) =>
      MessageBuilder.error(e.fromServer ? e.message : fallback);

    const toMessages = (data) =>
      [...data].reverse().map((e) => {
        const inboxUser =
          this.users.get(e.from.toLowerCase()) || new ChatUser(e.from);
        const message = MessageBuilder.historical(
          e.message,
          inboxUser,
          e.timestamp,
        );
        // The server's own string, passed back verbatim to page further: a
        // reformatted time could shift by the server's time zone.
        message.historyTimestamp = e.timestamp;
        message.messageId = e.id;
        return message;
      });

    const beginning = () =>
      MessageBuilder.info('This is the beginning of the conversation.');

    const loadOlder = () => {
      const before = win.oldestHistoryTimestamp() || history.oldest;
      if (history.loading || !history.more || !before) {
        return;
      }
      history.loading = true;
      if (history.error) {
        win.removeMessage(history.error, true);
        history.error = null;
      }
      // Left where it lands, at the top of the view, so it can be seen.
      const loading = MessageBuilder.info('Loading...');
      this.prependMessages([loading], win, false);
      fetchHistory(before)
        .then((data) => {
          history.more = data.length >= HISTORY_PAGE_SIZE;
          const messages = toMessages(data);
          if (messages.length > 0) {
            history.oldest = messages[0].historyTimestamp;
          }
          if (!history.more) {
            messages.unshift(beginning());
          }
          this.prependMessages(messages, win);
          history.failed = false;
        })
        .catch((e) => {
          // At the top, where the reader is. Scrolling up again retries.
          history.error = failure(e, `Failed to load older messages :(`);
          this.prependMessages([history.error], win, false);
          history.failed = true;
        })
        .finally(() => {
          win.removeMessage(loading, true);
          history.loading = false;
          fillViewport();
        });
    };

    // With too little history to scroll there is no scroll event to page on.
    const fillViewport = () => {
      const { scrollHeight, clientHeight } = win.lines;
      if (
        win.visible &&
        history.more &&
        !history.failed &&
        scrollHeight <= clientHeight
      ) {
        loadOlder();
      }
    };

    win.on('scrolltop', loadOlder);
    // Trimming takes the oldest lines, perhaps the start of the conversation,
    // so there is something to load again.
    win.on('trim', () => {
      history.more = true;
    });

    let once = true;
    win.on('show', () => {
      if (once) {
        once = false;
        const loading = MessageBuilder.info('Loading...').into(this, win);
        fetchHistory()
          .then((data) => {
            win.removeMessage(loading);
            history.more = data.length >= HISTORY_PAGE_SIZE;
            if (data.length > 0) {
              history.oldest = data[data.length - 1].timestamp;
            }
            // Whispers can arrive before the window is first shown, or while
            // this page loads. The page goes in above them, minus any of them
            // it holds as well.
            const shown = new Set(
              win.messages.map((m) => m.messageId).filter((id) => id != null),
            );
            const messages = toMessages(data).filter(
              (m) => !shown.has(m.messageId),
            );
            if (!history.more) {
              messages.unshift(beginning());
            }
            this.prependMessages(messages, win, false);
            win.update(true);
            fillViewport();
          })
          .catch((e) => {
            win.removeMessage(loading);
            failure(e, `Failed to load messages :(`).into(this, win);
          });
      } else {
        // A page that came in while the window was hidden couldn't tell
        // whether it filled the view.
        fillViewport();
        if (conv.unread > 0) {
          fetchHistory().catch(() =>
            MessageBuilder.error(`Failed to mark messages as read :(`).into(
              this,
              win,
            ),
          );
        }
      }
      if (conv.unread > 0) {
        this.menus.get('whisper-users').decrementUnread(conv.unread);
      }
      conv.unread = 0;
      conv.open = true;
    });
    win.on('hide', () => {
      conv.open = false;
    });
  }

  /**
   * @param {ChatUserMessage} message
   */
  shouldHighlightMessage(message) {
    if (message.isown) {
      return false;
    }

    let selfMentioned = false;
    let someoneElseMentioned = false;
    let customHighlightMentioned = false;

    if (this.regexhighlightself && this.settings.get('highlight')) {
      selfMentioned = this.regexhighlightself.test(
        this.removeLinksFromText(message.message),
      );
    }

    if (this.regexhighlightnicks) {
      someoneElseMentioned = this.regexhighlightnicks.test(
        message.user.username,
      );
    }

    if (this.regexhighlightcustom) {
      customHighlightMentioned = this.regexhighlightcustom.test(
        `${message.user.username} ${message.message}`,
      );
    }

    return selfMentioned || someoneElseMentioned || customHighlightMentioned;
  }

  isBigscreenEmbed() {
    try {
      return this.bigscreenPath === window.top.location.pathname;
    } catch {
      return false;
    }
  }

  get bigscreenPath() {
    return '/bigscreen';
  }

  extractNicks(text) {
    const uniqueNicks = new Set(
      this.removeLinksFromText(text).match(nickmessageregex),
    );
    return [...uniqueNicks];
  }

  removeLinksFromText(text) {
    const links = linkify.find(text);
    if (links.length === 0) {
      return text;
    }

    return links.reduceRight(
      (acc, cur) => acc.slice(0, cur.start) + acc.slice(cur.end),
      text,
    );
  }

  removeClasses(search, classList) {
    return (
      classList.match(new RegExp(`\\b${search}(?:[A-z-]+)?\\b`, 'g')) || []
    );
  }

  isArraysEqual(a, b) {
    return !a || !b
      ? a.length !== b.length || a.sort().toString() !== b.sort().toString()
      : false;
  }

  showNotification(title, message, timestamp, timeout = false) {
    if (Notification.permission === 'granted') {
      const n = new Notification(title, {
        body: message,
        tag: `dgg${timestamp}`,
        icon: '/notifyicon.png?v2',
        dir: 'auto',
      });
      if (timeout) {
        setTimeout(() => n.close(), 8000);
      }
    }
  }

  parseTimeInterval(str) {
    const { number, unit } = str.match(regextime)?.groups ?? {};
    return (
      moment
        .duration(number, (unit ?? 'seconds').toLowerCase())
        .asMilliseconds() * 1e6
    );
  }

  /**
   * @param {string} url
   * @param {string} [key] Replaces the stylesheet previously loaded under this
   *   key once the new one has loaded, so reloading doesn't flash unstyled.
   */
  loadCss(url, key) {
    const link = document.createElement('link');
    link.href = url;
    link.type = 'text/css';
    link.rel = 'stylesheet';
    link.media = 'screen';
    if (key) {
      link.dataset.chatCss = key;
      this.cssLinks.set(key, link);
      const removeStale = () => {
        // A newer reload may have superseded this one; it cleans up instead.
        if (this.cssLinks.get(key) !== link) {
          return;
        }
        document
          .querySelectorAll(`link[data-chat-css="${key}"]`)
          .forEach((el) => el !== link && el.remove());
      };
      link.addEventListener('load', removeStale, { once: true });
      link.addEventListener('error', removeStale, { once: true });
    }
    document.getElementsByTagName('head')[0].appendChild(link);
    return link;
  }

  reqParam(name) {
    const sanitizedName = name.replace(/[[\]]/g, '\\$&');
    const url = window.location || window.location.href || null;
    const regex = new RegExp(`[?&]${sanitizedName}(=([^&#]*)|&|#|$)`);
    const results = regex.exec(url);
    if (!results || !results[2]) {
      return null;
    }
    return decodeURIComponent(results[2].replace(/\+/g, ' '));
  }

  extractHostname(url) {
    let hostname =
      url.indexOf('://') > -1 ? url.split('/')[2] : url.split('/')[0];
    hostname = hostname.split(':')[0];
    hostname = hostname.split('?')[0];
    return hostname;
  }

  handleRemoveEvent(eventUuid) {
    ChatMenu.closeMenus(this);
    this.source.send('REMOVEEVENT', { data: eventUuid });
  }
}

export default Chat;
