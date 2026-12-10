import { fetchTimeout } from '@utils/fetch/fetch';
import { list } from '../index';

jest.mock('@utils/fetch/fetch', () => ({
  fetchTimeout: jest.fn(),
}));

const mockFetchTimeout = fetchTimeout as jest.Mock;

describe('self-host backup list', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns the backup names from a successful response', async () => {
    mockFetchTimeout.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(['a.backup', 'b.backup']),
    });

    await expect(list('http://host')).resolves.toEqual([
      'a.backup',
      'b.backup',
    ]);
    expect(mockFetchTimeout).toHaveBeenCalledWith(
      'http://host/list',
      expect.anything(),
    );
  });

  it('rejects with the HTTP status instead of parsing a failed response', async () => {
    const json = jest.fn();
    mockFetchTimeout.mockResolvedValue({ ok: false, status: 500, json });

    await expect(list('http://host')).rejects.toThrow('HTTP 500');
    expect(json).not.toHaveBeenCalled();
  });

  it('rejects when the request itself fails', async () => {
    mockFetchTimeout.mockRejectedValue(new Error('Network request failed'));

    await expect(list('http://host')).rejects.toThrow('Network request failed');
  });
});
