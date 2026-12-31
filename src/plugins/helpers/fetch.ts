import { getUserAgent } from '@hooks/persisted/useUserAgent';
import NativeFile from '@modules/native-file';
import { parse as parseProto } from 'protobufjs';
import {
  isChallengeResponse,
  isPluginSiteCheckSuppressed,
  noteSiteCheckDidNotHelp,
  requestChallengeVerification,
} from './challengeVerification';

export type FetchInit = {
  headers?: Record<string, string> | Headers;
  method?: string;
  body?: FormData | string;
  [x: string]: string | Record<string, string> | undefined | FormData | Headers;
};

const makeInit = (init?: FetchInit) => {
  const defaultHeaders = {
    Connection: 'keep-alive',
    Accept: '*/*',
    'Accept-Language': '*',
    'Sec-Fetch-Mode': 'cors',
    'Accept-Encoding': 'gzip, deflate',
    'Cache-Control': 'max-age=0',
    'User-Agent': getUserAgent(),
  };
  if (init?.headers) {
    if (init.headers instanceof Headers) {
      if (!init.headers.get('User-Agent') && defaultHeaders['User-Agent']) {
        init.headers.set('User-Agent', defaultHeaders['User-Agent']);
      }
    } else {
      init.headers = {
        ...defaultHeaders,
        ...init.headers,
      };
    }
  } else {
    init = {
      ...init,
      headers: defaultHeaders,
    };
  }
  return init;
};

const headerValue = (
  headers: FetchInit['headers'],
  name: string,
): string | undefined => {
  if (!headers) {
    return undefined;
  }
  if (headers instanceof Headers) {
    return headers.get(name) ?? undefined;
  }
  // A plugin's own header can differ in case from the default it overrides,
  // so both are present; the plugin's comes later and is the one that counts.
  const key = Object.keys(headers)
    .filter(k => k.toLowerCase() === name.toLowerCase())
    .pop();
  return key ? headers[key] : undefined;
};

/**
 * Fetches, and when the site answers with a check only the person can pass,
 * shows it to them and asks once more. The second answer is returned as it is.
 */
const fetchPassingSiteCheck = async (
  url: string,
  init: FetchInit,
  pluginId?: string,
): Promise<Response> => {
  const res = await fetch(url, init);
  if (
    isPluginSiteCheckSuppressed(pluginId) ||
    !(await isChallengeResponse(res))
  ) {
    return res;
  }
  // The check is on the page the request ended on: after a redirect (to
  // https, or to www) that is another origin than the one asked for.
  const checked = res.url || url;
  const passed = await requestChallengeVerification(
    checked,
    headerValue(init.headers, 'User-Agent'),
    pluginId,
  );
  if (!passed) {
    return res;
  }
  const retried = await fetch(url, init);
  if (await isChallengeResponse(retried)) {
    noteSiteCheckDidNotHelp(retried.url || checked);
  }
  return retried;
};

export const fetchApi = async (
  url: string,
  init?: FetchInit,
  pluginId?: string,
): Promise<Response> => {
  init = makeInit(init);
  return await fetchPassingSiteCheck(url, init, pluginId);
};

const FILE_READER_PREFIX_LENGTH = 'data:application/octet-stream;base64,'
  .length;

export const downloadFile = async (
  url: string,
  destPath: string,
  init?: FetchInit,
): Promise<void> => {
  init = makeInit(init);
  return NativeFile.downloadFile(
    url,
    destPath,
    init.method || 'get',
    init.headers as Record<string, string>,
    init.body?.toString(),
  );
};

/**
 *
 * @param url
 * @param init
 * @param encoding link: https://developer.mozilla.org/en-US/docs/Web/API/TextDecoder/encoding
 * @returns plain text
 */
export const fetchText = async (
  url: string,
  init?: FetchInit,
  encoding?: string,
  pluginId?: string,
): Promise<string> => {
  init = makeInit(init);
  try {
    const res = await fetchPassingSiteCheck(url, init, pluginId);
    if (!res.ok) {
      throw new Error();
    }
    const blob = await res.blob();
    return await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onloadend = () => {
        resolve(fr.result as string);
      };
      fr.onerror = () => reject();
      fr.onabort = () => reject();
      fr.readAsText(blob, encoding);
    });
  } catch {
    return '';
  }
};

function base64ToBytesArr(str: string) {
  const abc = [
    ...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',
  ]; // base64 alphabet
  const result = [];

  for (let i = 0; i < str.length / 4; i++) {
    const chunk = [...str.slice(4 * i, 4 * i + 4)];
    const bin = chunk
      .map(x => abc.indexOf(x).toString(2).padStart(6, '0'))
      .join('');
    const bytes = bin.match(/.{1,8}/g)?.map(x => +('0b' + x)) || [];
    result.push(
      ...bytes.slice(
        0,
        3 - Number(str[4 * i + 2] === '=') - Number(str[4 * i + 3] === '='),
      ),
    );
  }
  return result;
}

interface ProtoRequestInit {
  // merged .proto file
  proto: string;
  requestType: string;
  requestData?: any;
  responseType: string;
}

const BYTE_MARK = BigInt((1 << 8) - 1);

export const fetchProto = async function (
  protoInit: ProtoRequestInit,
  url: string,
  init?: FetchInit,
) {
  const protoRoot = parseProto(protoInit.proto).root;
  const RequestMessge = protoRoot.lookupType(protoInit.requestType);
  if (RequestMessge.verify(protoInit.requestData)) {
    throw new Error('Invalid Proto');
  }
  // encode request data
  const encodedrequest = RequestMessge.encode(protoInit.requestData).finish();
  const requestLength = BigInt(encodedrequest.length);
  const headers = new Uint8Array(
    Array(5)
      .fill(0)
      .map((v, idx) => {
        if (idx === 0) {
          return 0;
        }
        return Number((requestLength >> BigInt(8 * (5 - idx - 1))) & BYTE_MARK);
      }),
  );
  init = await makeInit(init);
  const bodyArray = new Uint8Array(headers.length + encodedrequest.length);
  bodyArray.set(headers, 0);
  bodyArray.set(encodedrequest, headers.length);

  return fetch(url, {
    method: 'POST',
    ...init,
    body: bodyArray,
  } as RequestInit)
    .then(r => r.blob())
    .then(blob => {
      // decode response data
      return new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onloadend = () => {
          const payload = new Uint8Array(
            base64ToBytesArr(
              fr.result?.slice(FILE_READER_PREFIX_LENGTH) as string,
            ),
          );
          const length = Number(
            BigInt(payload[1] << 24) |
              BigInt(payload[2] << 16) |
              BigInt(payload[3] << 8) |
              BigInt(payload[4]),
          );
          const ResponseMessage = protoRoot.lookupType(protoInit.responseType);
          resolve(ResponseMessage.decode(payload.slice(5, 5 + length)));
        };
        fr.onerror = () => reject();
        fr.onabort = () => reject();
        fr.readAsDataURL(blob);
      });
    });
};
