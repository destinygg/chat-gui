// @ts-nocheck
import { jest } from '@jest/globals';
import $ from 'jquery';
import ChatAutoComplete from './autocomplete';

function setup(mentions = []) {
  const ui = $('<div id="chat"><textarea></textarea></div>');
  $(document.body).empty().append(ui);
  const input = ui.find('textarea');
  const ac = new ChatAutoComplete();
  ac.bind({
    input,
    ui,
    mentions: { data: mentions },
    favoriteemotes: new Set(),
  });
  ac.add('OBJECTION', true);
  ac.add('OhBrother', true);
  ac.add('OhKrappa', true);
  ac.add('OhUser');
  return { ac, input: input[0] };
}

function key(input, type, name, keyCode, shiftKey = false) {
  const event = new KeyboardEvent(type, {
    key: name,
    keyCode,
    which: keyCode,
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
  input.dispatchEvent(event);
  return event;
}

function edit(
  input,
  value,
  inputType = 'insertText',
  data = null,
  caret = value.length,
  isComposing = false,
) {
  input.setRangeText(value, 0, input.value.length, 'end');
  input.setSelectionRange(caret, caret);
  input.dispatchEvent(
    new InputEvent('input', {
      bubbles: true,
      inputType,
      data,
      isComposing,
    }),
  );
}

function imeLetter(input, letter) {
  // Firefox/IBus can emit Process (229) and input without keypress or keyup.
  key(input, 'keydown', 'Process', 229);
  edit(input, input.value + letter, 'insertText', letter);
}

function typeText(input, text) {
  for (const letter of text) {
    const keyCode = letter.toUpperCase().charCodeAt(0);
    key(input, 'keydown', letter, keyCode);
    key(input, 'keypress', letter, letter.charCodeAt(0));
    edit(input, input.value + letter, 'insertText', letter);
    key(input, 'keyup', letter, keyCode);
  }
}

function results(ac) {
  return ac.results.map((result) => result.data);
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  $(document.body).empty();
});

describe('ChatAutoComplete input events', () => {
  it('refreshes after every IME-processed letter without keypress or keyup', () => {
    const { ac, input } = setup();
    imeLetter(input, 'o');
    expect(results(ac)).toContain('OBJECTION');
    expect(ac.ui.hasClass('active')).toBe(true);
    imeLetter(input, 'h');
    expect(results(ac)).not.toContain('OBJECTION');
    imeLetter(input, 'b');
    expect(results(ac)).toEqual(['OhBrother']);
    expect(ac.container.find('.autocomplete-entry__name').text()).toBe(
      'OhBrother',
    );
  });

  it('retains the Shift username filter during Process keys and restores emotes on release', () => {
    const { ac, input } = setup();
    key(input, 'keydown', 'Shift', 16, true);
    imeLetter(input, 'O');
    expect(results(ac)).toEqual(['OhUser']);
    key(input, 'keyup', 'Shift', 16);
    expect(results(ac)).toContain('OBJECTION');
    expect(results(ac)).toContain('OhBrother');
  });

  it('updates regular typing and highlights an exact emote match', () => {
    const { ac, input } = setup();
    typeText(input, 'OhBrother');
    expect(results(ac)).toEqual(['OhBrother']);
    expect(ac.selected).toBe(0);
    expect(ac.container.find('li.active')).toHaveLength(1);
  });

  it('updates deletions immediately, without waiting for keyup', () => {
    const { ac, input } = setup();
    edit(input, 'ohb');
    expect(results(ac)).toEqual(['OhBrother']);
    key(input, 'keydown', 'Backspace', 8);
    edit(input, 'oh', 'deleteContentBackward');
    expect(results(ac)).toContain('OhKrappa');
    edit(input, '', 'deleteContentBackward');
    expect(results(ac)).toEqual([]);
    expect(ac.ui.hasClass('active')).toBe(false);
  });

  it('handles pasting and cutting without any keyboard events', () => {
    const { ac, input } = setup();
    edit(input, 'ohbro', 'insertFromPaste', 'ohbro');
    expect(results(ac)).toEqual(['OhBrother']);
    edit(input, '', 'deleteByCut');
    expect(results(ac)).toEqual([]);
  });

  it('reads the actual value when selected text is replaced', () => {
    const { ac, input } = setup();
    typeText(input, 'ohk');
    expect(results(ac)).toEqual(['OhKrappa']);
    input.setSelectionRange(2, 3);
    key(input, 'keydown', 'b', 66);
    key(input, 'keypress', 'b', 98);
    input.setRangeText('b', 2, 3, 'end');
    input.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        inputType: 'insertText',
        data: 'b',
      }),
    );
    expect(input.value).toBe('ohb');
    expect(results(ac)).toEqual(['OhBrother']);
    expect(ac.criteria.orig).toBe('ohb');
    key(input, 'keydown', 'Tab', 9);
    expect(input.value).toBe('OhBrother ');
  });

  it('preserves Tab completion and cycling without replacing the search criteria', () => {
    const { ac, input } = setup();
    typeText(input, 'oh');
    const candidates = results(ac);
    expect(candidates.length).toBeGreaterThan(1);
    const tab = key(input, 'keydown', 'Tab', 9);
    expect(tab.defaultPrevented).toBe(true);
    expect(input.value).toBe(candidates[0] + ' ');
    key(input, 'keyup', 'Tab', 9);
    key(input, 'keydown', 'Tab', 9);
    expect(input.value).toBe(candidates[1] + ' ');
    expect(results(ac)).toEqual(candidates);
  });

  it('preserves recent-mention completion on Tab with empty input', () => {
    const { ac, input } = setup([
      { user: 'RecentUser', timestamp: new Date() },
    ]);
    key(input, 'keydown', 'Tab', 9);
    expect(results(ac)).toEqual(['RecentUser']);
    key(input, 'keydown', 'Tab', 9);
    expect(input.value).toBe('RecentUser ');
  });

  it('preserves user-only prefixes', () => {
    const { ac, input } = setup();
    typeText(input, '@oh');
    expect(results(ac)).toEqual(['OhUser']);
    input.value = '';
    input.setSelectionRange(0, 0);
    typeText(input, '>oh');
    expect(results(ac)).toEqual(['OhUser']);
  });

  it('resets autocomplete on Enter and after a line break', () => {
    const { ac, input } = setup();
    typeText(input, 'OhBrother');
    expect(ac.selected).toBe(0);
    key(input, 'keypress', 'Enter', 13);
    expect(results(ac)).toEqual([]);
    input.value = '';
    input.setSelectionRange(0, 0);
    typeText(input, 'oh');
    expect(ac.ui.hasClass('active')).toBe(true);
    key(input, 'keydown', 'Enter', 13, true);
    key(input, 'keypress', 'Enter', 13, true);
    edit(input, 'oh\n', 'insertLineBreak');
    key(input, 'keyup', 'Enter', 13, true);
    expect(ac.ui.hasClass('active')).toBe(false);
  });

  it('promotes an exact match when the user continues typing', () => {
    const { ac, input } = setup();
    typeText(input, 'OhBrother');
    const result = ac.results[0];
    expect(result.weight).toBe(1);
    typeText(input, ' ');
    expect(result.weight).toBeGreaterThan(1);
  });

  it('searches only once per ordinary typed letter', () => {
    const { ac, input } = setup();
    const search = jest.spyOn(ac, 'search');
    typeText(input, 'o');
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('updates during composition based on the actual field value', () => {
    const { ac, input } = setup();
    edit(input, 'oh', 'insertCompositionText', 'oh', 2, true);
    expect(results(ac)).toContain('OhBrother');
    edit(input, 'ohb', 'insertCompositionText', 'ohb', 3, true);
    expect(results(ac)).toEqual(['OhBrother']);
  });
});
