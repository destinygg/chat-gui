import ChatStore from './store';

describe('ChatStore.write', () => {
  afterEach(() => jest.restoreAllMocks());

  it('drops the write when storage refuses it', () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(() => ChatStore.write('chat.whisperwindows', {})).not.toThrow();
  });
});
