import NativeZipArchive from '@modules/native-zip-archive';
import { download, upload } from '../index';

jest.mock('@modules/native-zip-archive', () => ({
  __esModule: true,
  default: {
    remoteZip: jest.fn().mockResolvedValue(undefined),
    remoteUnzip: jest.fn().mockResolvedValue(undefined),
  },
}));

const host = 'http://192.168.1.2:8000';

describe('self-host backup urls', () => {
  it('upload encodes the backup folder name', async () => {
    await upload(host, 'my backup #1?.backup', 'data.zip', '/tmp/src');
    expect(NativeZipArchive.remoteZip).toHaveBeenCalledWith(
      '/tmp/src',
      `${host}/upload/my%20backup%20%231%3F.backup&&data.zip`,
      {},
    );
  });

  it('download encodes the backup folder name', async () => {
    await download(host, 'a/b%c.backup', 'data.zip', '/tmp/dist');
    expect(NativeZipArchive.remoteUnzip).toHaveBeenCalledWith(
      '/tmp/dist',
      `${host}/download/a%2Fb%25c.backup&&data.zip`,
      {},
    );
  });

  it('keeps plain names unchanged', async () => {
    await upload(host, 'lnreader_2026.backup', 'data.zip', '/tmp/src');
    expect(NativeZipArchive.remoteZip).toHaveBeenCalledWith(
      '/tmp/src',
      `${host}/upload/lnreader_2026.backup&&data.zip`,
      {},
    );
  });
});
