/**
 * cam-translate-lib.js
 * -----------------------------------------------------------------------------
 * 카메라(또는 이미지) 속 영어를 읽어 한국어로 번역하는 브라우저용 라이브러리.
 *
 * 두 가지 엔진을 제공합니다.
 *  1) 무료 모드  : Tesseract.js(CDN)로 영어 OCR → 무료 번역 API(MyMemory, 예비 Google)
 *  2) Vision 모드: OpenAI / Google Gemini / Anthropic Claude 에 크롭 이미지를 보내
 *                  영어 원문과 한국어 번역을 한 번에 JSON 으로 받습니다.
 *
 * 의존성 없이 ES 모듈로 바로 import 해서 쓸 수 있고, 서버(백엔드)가 필요 없습니다.
 * Vision API 키는 호출하는 쪽에서 넘겨주기만 하며, 이 라이브러리는 어디에도 저장하지 않습니다.
 *
 * 사용 예)
 *   import CamTranslate from './src/cam-translate-lib.js';
 *
 *   // 1. 무료 모드
 *   const { english, korean } = await CamTranslate.recognizeAndTranslateFree(canvasEl, {
 *     onOcrProgress: (p) => console.log('OCR', Math.round(p * 100) + '%'),
 *   });
 *
 *   // 2. Vision 모드
 *   const image = CamTranslate.toDataUrl(canvasEl, { type: 'image/jpeg', quality: 0.9 });
 *   const result = await CamTranslate.recognizeWithVision({
 *     provider: 'openai',          // 'openai' | 'gemini' | 'claude'
 *     apiKey: 'sk-...',
 *     image,
 *   });
 *   console.log(result.english, result.korean);
 *
 * @module cam-translate-lib
 */

export const VERSION = '1.0.0';

/** Tesseract.js 기본 CDN 주소 (버전 고정) */
export const TESSERACT_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

/** 무료 번역 API 주소 */
export const TRANSLATE_ENDPOINTS = {
  mymemory: 'https://api.mymemory.translated.net/get',
  google: 'https://translate.googleapis.com/translate_a/single',
};

/** 언어 코드 → 사람이 읽는 이름 */
const LANG_NAMES = {
  ko: '한국어',
  en: '영어',
  ja: '일본어',
  zh: '중국어(간체)',
  'zh-TW': '중국어(번체)',
  es: '스페인어',
  fr: '프랑스어',
  de: '독일어',
};

/** Vision 제공자 정보. 모델 이름은 기본값이며 호출할 때 바꿀 수 있습니다. */
export const PROVIDERS = {
  openai: {
    id: 'openai',
    label: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'],
    keyHint: 'sk-...',
    keyUrl: 'https://platform.openai.com/api-keys',
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    defaultModel: 'gemini-2.0-flash',
    models: ['gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'],
    keyHint: 'AIza...',
    keyUrl: 'https://aistudio.google.com/app/apikey',
  },
  claude: {
    id: 'claude',
    label: 'Anthropic Claude',
    defaultModel: 'claude-haiku-4-5',
    models: ['claude-haiku-4-5', 'claude-sonnet-4-5'],
    keyHint: 'sk-ant-...',
    keyUrl: 'https://console.anthropic.com/settings/keys',
  },
};

/* ============================================================================
 * 오류
 * ==========================================================================*/

/**
 * 라이브러리 공통 오류. `code` 로 분기하면 화면에 맞는 안내를 보여주기 좋습니다.
 * code 목록: NO_API_KEY, NO_IMAGE, NO_FETCH, OCR_INIT, OCR_FAILED,
 *            TRANSLATE_QUOTA, TRANSLATE_FAILED, HTTP_401, HTTP_429, VISION_PARSE ...
 */
export class CamError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'CamError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

/* ============================================================================
 * 문자열 유틸
 * ==========================================================================*/

const HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  middot: '·',
  hellip: '…',
  mdash: '—',
  ndash: '–',
};

/**
 * 번역 API 가 돌려주는 HTML 엔티티(&quot; &#39; 등)를 실제 문자로 되돌립니다.
 * @param {string} text
 * @returns {string}
 */
export function decodeHtmlEntities(text) {
  if (text === null || text === undefined) return '';
  let out = String(text);
  out = out.replace(/&#x([0-9a-f]+);/gi, function (m, hex) {
    const code = parseInt(hex, 16);
    return Number.isFinite(code) ? String.fromCharCode(code) : m;
  });
  out = out.replace(/&#(\d+);/g, function (m, dec) {
    const code = parseInt(dec, 10);
    return Number.isFinite(code) ? String.fromCharCode(code) : m;
  });
  out = out.replace(/&([a-zA-Z][a-zA-Z0-9]*);/g, function (m, name) {
    const key = name.toLowerCase();
    return Object.prototype.hasOwnProperty.call(HTML_ENTITIES, key) ? HTML_ENTITIES[key] : m;
  });
  return out;
}

/** OCR 결과의 흔한 잡음을 정리합니다. (CRLF, 줄 끝 공백, 과도한 빈 줄) */
export function cleanOcrText(text) {
  if (!text) return '';
  return String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** 긴 한 줄을 공백 기준으로 limit 이하로 자릅니다. */
function splitLongSegment(segment, limit) {
  const parts = [];
  let rest = segment;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf(' ', limit);
    if (cut < Math.floor(limit * 0.5)) cut = limit;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\s+/, '');
  }
  if (rest) parts.push(rest);
  return parts;
}

/**
 * 번역 API 한 번에 보낼 수 있는 길이로 글을 나눕니다. (문장/줄 경계 우선)
 * @param {string} text
 * @param {number} [max=450] 한 덩어리 최대 글자 수
 * @returns {string[]}
 */
export function chunkText(text, max) {
  const limit = Math.max(20, Number(max) || 450);
  const src = String(text === null || text === undefined ? '' : text)
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!src) return [];
  if (src.length <= limit) return [src];

  const segments = [];
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) continue;
    // 문장 단위로 먼저 쪼개고, 그래도 길면 공백 단위로 자릅니다.
    const sentences = line.match(/[^.!?。！？]+[.!?。！？]*\s*/g) || [line];
    for (let j = 0; j < sentences.length; j += 1) {
      const sentence = sentences[j].trim();
      if (!sentence) continue;
      if (sentence.length <= limit) segments.push(sentence);
      else segments.push.apply(segments, splitLongSegment(sentence, limit));
    }
  }

  const chunks = [];
  let current = '';
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    if (!current) {
      current = segment;
    } else if (current.length + 1 + segment.length <= limit) {
      current += ' ' + segment;
    } else {
      chunks.push(current);
      current = segment;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/* ============================================================================
 * 이미지 유틸 (브라우저 Canvas)
 * ==========================================================================*/

function hasCanvasSupport() {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

function createCanvas(width, height) {
  if (!hasCanvasSupport()) {
    throw new CamError('NO_CANVAS', '이미지 처리는 브라우저(Canvas)에서만 사용할 수 있습니다.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

/**
 * 사각형을 이미지 경계 안으로 정리합니다. 음수 크기는 뒤집고, 넘치는 부분은 잘라냅니다.
 * @param {{x:number,y:number,w:number,h:number}} rect
 * @param {{width:number,height:number}} bounds
 * @returns {{x:number,y:number,w:number,h:number}}
 */
export function normalizeRect(rect, bounds) {
  const b = bounds || {};
  const bw = Number(b.width || b.w) || 0;
  const bh = Number(b.height || b.h) || 0;
  const r = rect || {};
  let x = Number(r.x) || 0;
  let y = Number(r.y) || 0;
  let w = Number(r.w !== undefined ? r.w : r.width) || 0;
  let h = Number(r.h !== undefined ? r.h : r.height) || 0;

  if (w < 0) {
    x += w;
    w = -w;
  }
  if (h < 0) {
    y += h;
    h = -h;
  }
  x = Math.max(0, Math.min(x, bw));
  y = Math.max(0, Math.min(y, bh));
  w = Math.max(0, Math.min(w, bw - x));
  h = Math.max(0, Math.min(h, bh - y));
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/**
 * 자를 영역이 너무 작을 때 OCR 이 잘 되도록 확대 배율을 계산합니다.
 * @param {number} width
 * @param {number} height
 * @param {{minWidth?:number, maxScale?:number}} [options]
 * @returns {number} 1 이상의 배율
 */
export function suggestScale(width, height, options) {
  const o = options || {};
  const minWidth = o.minWidth || 900;
  const maxScale = o.maxScale || 2.5;
  const shortSide = Math.min(width, height) || 1;
  if (width >= minWidth && shortSide >= 220) return 1;
  const scale = Math.max(minWidth / (width || 1), 220 / shortSide);
  return Math.min(maxScale, Math.max(1, Number(scale.toFixed(2))));
}

/**
 * Canvas/Image/Video 를 data URL 로 바꿉니다. 문자열이면 그대로 돌려줍니다.
 * @param {HTMLCanvasElement|HTMLImageElement|HTMLVideoElement|string} image
 * @param {{type?:string, quality?:number}} [options]
 * @returns {string}
 */
export function toDataUrl(image, options) {
  const o = options || {};
  const type = o.type || 'image/jpeg';
  const quality = typeof o.quality === 'number' ? o.quality : 0.9;
  if (!image) throw new CamError('NO_IMAGE', '이미지가 없습니다.');
  if (typeof image === 'string') return image;
  if (typeof image.toDataURL === 'function') return image.toDataURL(type, quality);

  const width = image.videoWidth || image.naturalWidth || image.width;
  const height = image.videoHeight || image.naturalHeight || image.height;
  if (!width || !height) throw new CamError('NO_IMAGE', '이미지 크기를 알 수 없습니다.');
  const canvas = createCanvas(width, height);
  canvas.getContext('2d').drawImage(image, 0, 0, width, height);
  return canvas.toDataURL(type, quality);
}

/**
 * 이미지를 지정 사각형만큼 잘라 새 canvas 로 돌려줍니다.
 * 작은 영역은 글자를 읽기 좋게 자동으로 확대합니다(최대 2.5배).
 * @param {HTMLCanvasElement|HTMLImageElement|HTMLVideoElement} source
 * @param {{x:number,y:number,w:number,h:number}} [rect] 생략하면 전체
 * @param {{minWidth?:number, maxScale?:number}} [options]
 * @returns {HTMLCanvasElement}
 */
export function cropImage(source, rect, options) {
  if (!source) throw new CamError('NO_IMAGE', '자를 이미지가 없습니다.');
  const sw = source.naturalWidth || source.videoWidth || source.width;
  const sh = source.naturalHeight || source.videoHeight || source.height;
  if (!sw || !sh) throw new CamError('NO_IMAGE', '이미지 크기를 알 수 없습니다.');

  const area = normalizeRect(rect || { x: 0, y: 0, w: sw, h: sh }, { width: sw, height: sh });
  const width = area.w || sw;
  const height = area.h || sh;
  const scale = suggestScale(width, height, options);
  const canvas = createCanvas(width * scale, height * scale);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, area.x, area.y, width, height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * 이미지를 최대 변 길이 이하로 줄인 복사본을 만듭니다. (Vision API 토큰/전송량 절약)
 * @param {HTMLCanvasElement|HTMLImageElement} source
 * @param {number} [maxSize=1568]
 * @returns {HTMLCanvasElement}
 */
export function resizeImage(source, maxSize) {
  const limit = Number(maxSize) || 1568;
  const sw = source.naturalWidth || source.width;
  const sh = source.naturalHeight || source.height;
  const longest = Math.max(sw, sh);
  if (longest <= limit) return source;
  const scale = limit / longest;
  const canvas = createCanvas(sw * scale, sh * scale);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** 그레이스케일 밝기 배열을 만듭니다. */
function toGray(data) {
  const gray = new Uint8ClampedArray(data.length / 4);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    gray[p] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
  }
  return gray;
}

/** Otsu 방법으로 흑/백 경계값을 구합니다. */
function otsuThreshold(gray) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < gray.length; i += 1) hist[gray[i]] += 1;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i += 1) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 128;
  for (let t = 0; t < 256; t += 1) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

/** 히스토그램 1%/99% 지점으로 명암을 늘립니다. */
function contrastStretch(gray) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < gray.length; i += 1) hist[gray[i]] += 1;
  const total = gray.length;
  const lowTarget = total * 0.01;
  const highTarget = total * 0.99;
  let acc = 0;
  let low = 0;
  let high = 255;
  for (let i = 0; i < 256; i += 1) {
    acc += hist[i];
    if (acc >= lowTarget) {
      low = i;
      break;
    }
  }
  acc = 0;
  for (let i = 255; i >= 0; i -= 1) {
    acc += hist[i];
    if (acc >= total - highTarget) {
      high = i;
      break;
    }
  }
  if (high - low < 10) return function (v) {
    return v;
  };
  const span = high - low;
  return function (v) {
    return Math.max(0, Math.min(255, ((v - low) * 255) / span));
  };
}

export const PREPROCESS_MODES = ['auto', 'gray', 'contrast', 'binary', 'off'];

/**
 * OCR 전에 이미지를 다듬습니다. (그레이스케일·명암·이진화)
 * @param {HTMLCanvasElement} source
 * @param {{mode?:'auto'|'gray'|'contrast'|'binary'|'off'}} [options]
 * @returns {HTMLCanvasElement} 새 canvas (mode 가 off 면 원본)
 */
export function preprocessCanvas(source, options) {
  const mode = (options && options.mode) || 'auto';
  if (mode === 'off') return source;
  if (!source || !source.width) throw new CamError('NO_IMAGE', '전처리할 이미지가 없습니다.');

  const canvas = createCanvas(source.width, source.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imageData.data;
  const gray = toGray(data);
  const stretch = mode === 'binary' || mode === 'contrast' || mode === 'auto' ? contrastStretch(gray) : null;
  const threshold = mode === 'binary' ? otsuThreshold(gray) : -1;

  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    let value = stretch ? stretch(gray[p]) : gray[p];
    if (threshold >= 0) value = value > threshold ? 255 : 0;
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
  }
  ctx.putImageData(imageData, 0, 0);
  return canvas;
}

/* ============================================================================
 * 무료 번역 (MyMemory / Google 비공식)
 * ==========================================================================*/

function assertFetch(fetchImpl) {
  const fn = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fn) throw new CamError('NO_FETCH', '이 환경에서는 네트워크 요청(fetch)을 사용할 수 없습니다.');
  return fn;
}

async function readErrorBody(response) {
  try {
    const text = await response.text();
    return text ? text.slice(0, 300) : '';
  } catch (err) {
    return '';
  }
}

function httpError(response, body, what) {
  const status = response.status;
  let hint = '';
  if (status === 401 || status === 403) hint = '키나 권한을 확인해 주세요.';
  else if (status === 429) hint = '요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요.';
  else if (status >= 500) hint = '제공자 서버에 일시적인 문제가 있습니다.';
  return new CamError('HTTP_' + status, (what || '요청') + ' 실패 (' + status + ')' + (hint ? ' — ' + hint : ''), body);
}

async function translateWithMyMemory(chunk, options) {
  const from = options.from;
  const to = options.to;
  let url =
    TRANSLATE_ENDPOINTS.mymemory +
    '?q=' +
    encodeURIComponent(chunk) +
    '&langpair=' +
    encodeURIComponent(from + '|' + to);
  if (options.email) url += '&de=' + encodeURIComponent(options.email);

  const response = await options.fetchImpl(url, { method: 'GET', signal: options.signal });
  if (!response.ok) {
    throw httpError(response, await readErrorBody(response), '무료 번역');
  }
  const data = await response.json();
  const status = Number(data && data.responseStatus);
  const raw = data && data.responseData ? data.responseData.translatedText : '';
  const text = decodeHtmlEntities(raw || '').trim();
  const upper = text.toUpperCase();

  if (!text) {
    throw new CamError('TRANSLATE_EMPTY', '번역 결과가 비어 있습니다.');
  }
  if (upper.indexOf('MYMEMORY WARNING') === 0 || upper.indexOf('ALL AVAILABLE FREE TRANSLATIONS') >= 0) {
    throw new CamError('TRANSLATE_QUOTA', '무료 번역 일일 한도를 모두 사용했습니다. Vision 모드를 쓰거나 내일 다시 시도해 주세요.');
  }
  if (upper.indexOf('PLEASE SELECT TWO DISTINCT') >= 0 || upper.indexOf('INVALID LANGUAGE PAIR') >= 0) {
    throw new CamError('TRANSLATE_BAD_LANG', '지원하지 않는 언어 조합입니다.');
  }
  if (status !== 200 && status !== 0) {
    throw new CamError('TRANSLATE_FAILED', text || '무료 번역에 실패했습니다 (' + status + ').');
  }
  return { text: text, warning: text === chunk ? '번역문이 원문과 같습니다.' : '' };
}

async function translateWithGoogle(chunk, options) {
  const url =
    TRANSLATE_ENDPOINTS.google +
    '?client=gtx&sl=' +
    encodeURIComponent(options.from) +
    '&tl=' +
    encodeURIComponent(options.to) +
    '&dt=t&q=' +
    encodeURIComponent(chunk);
  const response = await options.fetchImpl(url, { method: 'GET', signal: options.signal });
  if (!response.ok) {
    throw httpError(response, await readErrorBody(response), '무료 번역(예비)');
  }
  const data = await response.json();
  const rows = Array.isArray(data) && Array.isArray(data[0]) ? data[0] : [];
  const text = rows
    .map(function (row) {
      return Array.isArray(row) && typeof row[0] === 'string' ? row[0] : '';
    })
    .join('')
    .trim();
  if (!text) throw new CamError('TRANSLATE_EMPTY', '번역 결과가 비어 있습니다.');
  return { text: text, warning: '' };
}

/**
 * 무료 공개 API 로 글을 번역합니다. MyMemory 를 먼저 쓰고, 실패하면 Google 비공식
 * 엔드포인트를 예비로 시도합니다. 긴 글은 문장 단위로 나눠 순서대로 요청합니다.
 *
 * @param {string} text
 * @param {{
 *   from?:string, to?:string, email?:string,
 *   endpoint?:'mymemory'|'google', maxChunk?:number,
 *   fetchImpl?:Function, signal?:AbortSignal,
 *   onProgress?:(p:{done:number,total:number})=>void
 * }} [options]
 * @returns {Promise<{translated:string, provider:string, chunks:number, warnings:string[]}>}
 */
export async function translateFree(text, options) {
  const o = options || {};
  const source = String(text === null || text === undefined ? '' : text).trim();
  if (!source) return { translated: '', provider: '', chunks: 0, warnings: [] };

  const from = o.from || 'en';
  const to = o.to || 'ko';
  const fetchImpl = assertFetch(o.fetchImpl);
  const chunks = chunkText(source, o.maxChunk || 450);
  const order = o.endpoint ? [o.endpoint] : ['mymemory', 'google'];
  const translated = [];
  const warnings = [];
  let provider = '';

  for (let i = 0; i < chunks.length; i += 1) {
    let result = null;
    let lastError = null;
    const errors = [];
    for (let j = 0; j < order.length; j += 1) {
      const endpoint = order[j];
      try {
        const requestOptions = {
          from: from,
          to: to,
          email: o.email,
          fetchImpl: fetchImpl,
          signal: o.signal,
        };
        result =
          endpoint === 'google'
            ? await translateWithGoogle(chunks[i], requestOptions)
            : await translateWithMyMemory(chunks[i], requestOptions);
        provider = endpoint;
        break;
      } catch (err) {
        lastError = err;
        errors.push(err);
        // 한도 초과/네트워크 오류면 다음 엔드포인트로 넘어갑니다.
      }
    }
    if (!result) {
      // 예비 경로의 500 보다 "무료 한도 소진/요청 과다" 쪽이 사용자에게 유용합니다.
      const preferred = errors.find(function (err) {
        return err instanceof CamError && (err.code === 'TRANSLATE_QUOTA' || err.code === 'HTTP_429');
      });
      if (preferred) throw preferred;
      if (lastError instanceof CamError) throw lastError;
      if (lastError instanceof TypeError) {
        throw new CamError('TRANSLATE_NETWORK', '번역 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.', String(lastError.message || lastError));
      }
      throw new CamError('TRANSLATE_FAILED', '번역에 실패했습니다.', lastError);
    }
    if (result.warning) warnings.push(result.warning);
    translated.push(result.text);
    if (typeof o.onProgress === 'function') {
      o.onProgress({ done: i + 1, total: chunks.length });
    }
  }

  return {
    translated: translated.join(' ').replace(/\s+([,.!?])/g, '$1'),
    provider: provider,
    chunks: chunks.length,
    warnings: Array.from(new Set(warnings)),
  };
}

/* ============================================================================
 * Vision API (OpenAI / Gemini / Claude)
 * ==========================================================================*/

/**
 * Vision 프롬프트를 만듭니다. 영어 원문은 그대로, 번역은 자연스럽게 라는 규칙을 담습니다.
 * @param {{targetLang?:string}} [options]
 * @returns {string}
 */
export function buildVisionPrompt(options) {
  const target = (options && options.targetLang) || 'ko';
  const langName = LANG_NAMES[target] || target;
  const translationKey = target === 'ko' ? 'korean' : 'translation';
  return [
    'You are an OCR and translation engine inside a camera app.',
    'Read every piece of visible text in the image: signs, menus, labels, packages, screens, documents, handwriting.',
    '',
    'Rules:',
    '1. "english": transcribe the original text exactly as it appears. Keep line breaks, punctuation, numbers, units and letter case. Never translate, summarize or explain this field.',
    '2. "' +
      translationKey +
      '": a natural, idiomatic ' +
      langName +
      ' translation of the same text. Translate the meaning, not word by word. Keep brand names, product names and personal names as they are.',
    '3. If some words are blurry, do your best and keep only what you can reasonably read. Never invent text.',
    '4. If the image contains no readable Latin-script text, return empty strings for both fields.',
    '5. Do not add notes, markdown or code fences.',
    '',
    'Reply with only this JSON object:',
    '{"english": "original text", "' + translationKey + '": "translation"}',
  ].join('\n');
}

/**
 * Vision 응답 텍스트를 { english, korean, translation } 로 해석합니다.
 * 코드펜스(```json ... ```), 앞뒤 설명 문장, 작은따옴표/후행 쉼표 정도는 감당합니다.
 * @param {string} raw
 * @returns {{english:string, korean:string, translation:string}}
 */
export function parseVisionJson(raw) {
  if (typeof raw !== 'string') {
    throw new CamError('VISION_PARSE', 'Vision 응답이 문자열이 아닙니다.');
  }
  const text = raw.replace(/^\uFEFF/, '').trim();
  if (!text) throw new CamError('VISION_PARSE', 'Vision 응답이 비어 있습니다.');

  const candidates = [];
  candidates.push(text);

  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) candidates.push(fenceMatch[1].trim());

  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(text.slice(first, last + 1).trim());

  let parsed = null;
  let lastError = null;
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const attempts = [candidate, candidate.replace(/,\s*([}\]])/g, '$1')];
    for (let j = 0; j < attempts.length; j += 1) {
      try {
        parsed = JSON.parse(attempts[j]);
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (parsed) break;
  }

  if (!parsed || typeof parsed !== 'object') {
    // JSON 이 아니어도 "english: ... / korean: ..." 형태면 살립니다.
    const labelMatch = text.match(/english\s*[:：]\s*([\s\S]*?)(?:\n\s*(?:korean|translation)\s*[:：]|$)/i);
    const transMatch = text.match(/(?:korean|translation)\s*[:：]\s*([\s\S]*)$/i);
    if (labelMatch || transMatch) {
      return pickFields({
        english: labelMatch ? labelMatch[1].trim() : '',
        korean: transMatch ? transMatch[1].trim() : '',
      });
    }
    throw new CamError(
      'VISION_PARSE',
      'Vision 응답을 JSON 으로 해석하지 못했습니다. 모델이 JSON 만 출력하도록 다시 시도해 주세요.',
      lastError ? String(lastError.message || lastError) : text.slice(0, 200)
    );
  }

  const source = parsed && typeof parsed === 'object' && parsed.result && typeof parsed.result === 'object' ? parsed.result : parsed;
  return pickFields(source);
}

function pickFields(obj) {
  if (!obj || typeof obj !== 'object') {
    throw new CamError('VISION_PARSE', 'Vision 응답에서 텍스트를 찾지 못했습니다.');
  }
  const lower = {};
  Object.keys(obj).forEach(function (key) {
    lower[key.toLowerCase()] = obj[key];
  });
  const english = firstString([lower.english, lower.original, lower.text, lower.ocr]);
  const korean = firstString([lower.korean, lower.translation, lower.translated, lower.ko, lower.target]);
  if (english === '' && korean === '') {
    throw new CamError('VISION_PARSE', 'Vision 응답에 english / korean 필드가 없습니다.', Object.keys(obj));
  }
  return {
    english: english,
    korean: korean,
    translation: korean,
  };
}

function firstString(values) {
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (typeof value === 'string') return value.trim();
    if (Array.isArray(value)) {
      const joined = value
        .map(function (item) {
          return typeof item === 'string' ? item : '';
        })
        .join('\n')
        .trim();
      if (joined) return joined;
    }
  }
  return '';
}

/** data URL 에서 MIME 타입과 base64 본문을 뽑습니다. */
export function parseDataUrl(image) {
  const value = typeof image === 'string' ? image.trim() : '';
  const match = value.match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    throw new CamError('BAD_IMAGE', '이미지는 data:image/...;base64 형식이어야 합니다.');
  }
  return {
    dataUrl: value,
    mimeType: match[1].toLowerCase(),
    base64: match[2].replace(/\s+/g, ''),
  };
}

/**
 * Vision 제공자별 HTTP 요청(URL, 헤더, 본문)을 만듭니다. 테스트/커스텀 호출에 유용합니다.
 * @param {{
 *   provider:'openai'|'gemini'|'claude', apiKey:string, image:string|HTMLCanvasElement,
 *   model?:string, targetLang?:string, prompt?:string, maxTokens?:number
 * }} options
 * @returns {{provider:string, model:string, url:string, headers:Object, body:string}}
 */
export function buildProviderRequest(options) {
  const o = options || {};
  const provider = o.provider || 'openai';
  const config = PROVIDERS[provider];
  if (!config) throw new CamError('BAD_PROVIDER', '지원하지 않는 Vision 제공자입니다: ' + provider);
  if (!o.apiKey) throw new CamError('NO_API_KEY', config.label + ' API 키가 없습니다.');
  if (!o.image) throw new CamError('NO_IMAGE', '이미지가 없습니다.');

  const model = o.model || config.defaultModel;
  const prompt = o.prompt || buildVisionPrompt({ targetLang: o.targetLang || 'ko' });
  const maxTokens = o.maxTokens || 1200;
  const image = parseDataUrl(toDataUrl(o.image, { type: 'image/jpeg', quality: 0.9 }));

  if (provider === 'openai') {
    return {
      provider: provider,
      model: model,
      url: 'https://api.openai.com/v1/chat/completions',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + o.apiKey,
      },
      body: JSON.stringify({
        model: model,
        temperature: 0,
        max_tokens: maxTokens,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'You are a precise OCR and translation engine. Reply only with the requested JSON object.',
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: image.dataUrl, detail: 'high' } },
            ],
          },
        ],
      }),
    };
  }

  if (provider === 'gemini') {
    return {
      provider: provider,
      model: model,
      url: 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': o.apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: prompt }, { inline_data: { mime_type: image.mimeType, data: image.base64 } }],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: maxTokens,
          responseMimeType: 'application/json',
        },
      }),
    };
  }

  return {
    provider: 'claude',
    model: model,
    url: 'https://api.anthropic.com/v1/messages',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': o.apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: model,
      max_tokens: maxTokens,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.base64 } },
            { type: 'text', text: prompt },
          ],
        },
      ],
    }),
  };
}

/** 제공자 응답 JSON 에서 모델이 쓴 텍스트만 꺼냅니다. */
export function extractProviderText(provider, data) {
  if (!data) throw new CamError('VISION_EMPTY', 'Vision 응답이 비어 있습니다.');
  if (provider === 'openai') {
    const choice = data.choices && data.choices[0];
    const content = choice && choice.message ? choice.message.content : '';
    let text = '';
    if (typeof content === 'string') text = content;
    else if (Array.isArray(content)) {
      text = content
        .map(function (part) {
          return part && typeof part.text === 'string' ? part.text : '';
        })
        .join('');
    }
    if (!text.trim()) throw new CamError('VISION_EMPTY', 'OpenAI 응답에 텍스트가 없습니다.');
    return text;
  }
  if (provider === 'gemini') {
    const candidate = data.candidates && data.candidates[0];
    if (data.promptFeedback && data.promptFeedback.blockReason) {
      throw new CamError('VISION_BLOCKED', 'Gemini 가 이미지를 거부했습니다: ' + data.promptFeedback.blockReason);
    }
    const parts = candidate && candidate.content ? candidate.content.parts : null;
    if (Array.isArray(parts)) {
      const text = parts
        .map(function (part) {
          return part && typeof part.text === 'string' ? part.text : '';
        })
        .join('');
      if (text.trim()) return text;
    }
    throw new CamError('VISION_EMPTY', 'Gemini 응답에 텍스트가 없습니다.');
  }
  if (provider === 'claude') {
    if (Array.isArray(data.content)) {
      const text = data.content
        .map(function (part) {
          return part && typeof part.text === 'string' ? part.text : '';
        })
        .join('');
      if (text.trim()) return text;
    }
    throw new CamError('VISION_EMPTY', 'Claude 응답에 텍스트가 없습니다.');
  }
  throw new CamError('BAD_PROVIDER', '지원하지 않는 Vision 제공자입니다: ' + provider);
}

/**
 * 크롭한 이미지를 Vision API 로 보내 영어 원문과 한국어 번역을 한 번에 받습니다.
 * @param {{
 *   provider?:'openai'|'gemini'|'claude', apiKey:string,
 *   image:string|HTMLCanvasElement, model?:string,
 *   targetLang?:string, prompt?:string, maxTokens?:number,
 *   fetchImpl?:Function, signal?:AbortSignal, timeoutMs?:number
 * }} options
 * @returns {Promise<{english:string, korean:string, translation:string,
 *   provider:string, model:string, raw:string, usage:Object|null}>}
 */
export async function recognizeWithVision(options) {
  const o = options || {};
  const request = buildProviderRequest(o);
  const fetchImpl = assertFetch(o.fetchImpl);

  let response;
  let timer = null;
  const controller = o.timeoutMs && typeof AbortController === 'function' ? new AbortController() : null;
  if (controller) {
    timer = setTimeout(function () {
      controller.abort();
    }, o.timeoutMs);
  }
  try {
    response = await fetchImpl(request.url, {
      method: 'POST',
      headers: request.headers,
      body: request.body,
      signal: controller ? controller.signal : o.signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new CamError('VISION_TIMEOUT', 'AI 응답이 너무 늦어요. 잠시 뒤 다시 시도해 주세요.');
    }
    throw new CamError('VISION_NETWORK', 'AI 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.', String(err && err.message ? err.message : err));
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (!response.ok) {
    const body = await readErrorBody(response);
    const config = PROVIDERS[request.provider];
    throw new CamError(
      'HTTP_' + response.status,
      config.label + ' 호출 실패 (' + response.status + ')' +
        (response.status === 401 || response.status === 403
          ? ' — API 키와 결제/권한 설정을 확인해 주세요.'
          : response.status === 429
          ? ' — 사용량 한도에 걸렸습니다. 잠시 뒤 다시 시도해 주세요.'
          : ''),
      body
    );
  }

  const data = await response.json();
  const raw = extractProviderText(request.provider, data);
  const parsed = parseVisionJson(raw);
  const usage = data.usage || (data.usageMetadata ? data.usageMetadata : null);
  return {
    english: parsed.english,
    korean: parsed.korean,
    translation: parsed.translation,
    provider: request.provider,
    model: request.model,
    raw: raw,
    usage: usage,
  };
}

/* ============================================================================
 * 무료 OCR (Tesseract.js)
 * ==========================================================================*/

let tesseractPromise = null;
const workerCache = {};

/**
 * Tesseract.js 를 CDN 에서 불러옵니다. 이미 로드돼 있으면 그대로 씁니다.
 * @param {string} [url]
 * @returns {Promise<any>} window.Tesseract
 */
export function loadTesseract(url) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new CamError('NO_WINDOW', 'Tesseract.js 는 브라우저에서만 불러올 수 있습니다.'));
  }
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractPromise) return tesseractPromise;

  tesseractPromise = new Promise(function (resolve, reject) {
    const script = document.createElement('script');
    script.src = url || TESSERACT_CDN;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = function () {
      if (window.Tesseract) resolve(window.Tesseract);
      else {
        tesseractPromise = null;
        reject(new CamError('TESSERACT_LOAD', 'Tesseract.js 를 불러왔지만 초기화되지 않았습니다.'));
      }
    };
    script.onerror = function () {
      tesseractPromise = null;
      reject(new CamError('TESSERACT_LOAD', 'Tesseract.js 를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.'));
    };
    document.head.appendChild(script);
  });
  return tesseractPromise;
}

async function getWorker(Tesseract, lang, options) {
  const key = lang + '|' + (options && options.reuse === false ? 'once' : 'cache');
  if (workerCache[key]) return workerCache[key];

  const logger = function (message) {
    if (options && typeof options.onProgress === 'function') {
      options.onProgress({
        status: message.status,
        progress: typeof message.progress === 'number' ? message.progress : 0,
      });
    }
  };

  const creating = (async function () {
    const createWorker = Tesseract.createWorker || Tesseract.createWorkerAsync;
    if (typeof createWorker !== 'function') {
      throw new CamError('OCR_INIT', 'Tesseract.js createWorker 를 찾지 못했습니다.');
    }
    const worker = await createWorker(lang, 1, { logger: logger });
    return worker;
  })();

  workerCache[key] = creating;
  try {
    const worker = await creating;
    workerCache[key] = worker;
    return worker;
  } catch (err) {
    delete workerCache[key];
    if (err instanceof CamError) throw err;
    throw new CamError('OCR_INIT', 'OCR 엔진을 시작하지 못했습니다. 인터넷 연결 후 다시 시도해 주세요.', String(err && err.message ? err.message : err));
  }
}

/**
 * 무료 OCR 엔진을 메모리에서 해제합니다. (언어 팩을 바꾸거나 정리할 때)
 * @param {string} [lang]
 */
export async function releaseFreeWorker(lang) {
  const keys = Object.keys(workerCache);
  for (let i = 0; i < keys.length; i += 1) {
    if (lang && keys[i].indexOf(lang + '|') !== 0) continue;
    try {
      const worker = await workerCache[keys[i]];
      if (worker && typeof worker.terminate === 'function') await worker.terminate();
    } catch (err) {
      // 이미 끝난 워커는 무시
    }
    delete workerCache[keys[i]];
  }
}

/**
 * 무료 모드 OCR. Tesseract.js 로 영어(기본) 글자를 읽습니다.
 * @param {HTMLCanvasElement|HTMLImageElement|Blob|string} image
 * @param {{
 *   lang?:string, onProgress?:(p:{status:string,progress:number})=>void,
 *   reuse?:boolean, tesseditPagesegMode?:string, tesseractUrl?:string, tesseract?:any
 * }} [options]
 * @returns {Promise<{text:string, confidence:number, raw:Object}>}
 */
export async function recognizeFree(image, options) {
  const o = options || {};
  if (!image) throw new CamError('NO_IMAGE', '읽을 이미지가 없습니다.');

  let Tesseract = o.tesseract;
  if (!Tesseract) Tesseract = await loadTesseract(o.tesseractUrl);

  const lang = o.lang || 'eng';
  const worker = await getWorker(Tesseract, lang, o);
  const input = typeof image === 'string' ? image : toDataUrl(image, { type: 'image/png' });

  let data;
  try {
    const result = await worker.recognize(input);
    data = result && result.data ? result.data : result;
  } catch (err) {
    // 워커가 죽었으면 캐시에서 빼고 한 번만 다시 시도합니다.
    await releaseFreeWorker(lang);
    try {
      const retryWorker = await getWorker(Tesseract, lang, o);
      const retry = await retryWorker.recognize(input);
      data = retry && retry.data ? retry.data : retry;
    } catch (retryError) {
      throw new CamError('OCR_FAILED', '글자를 읽지 못했습니다. 다시 시도해 주세요.', String(retryError && retryError.message ? retryError.message : retryError));
    }
  }

  if (o.reuse === false) {
    try {
      if (worker && typeof worker.terminate === 'function') await worker.terminate();
    } catch (err) {
      /* noop */
    }
    Object.keys(workerCache).forEach(function (key) {
      if (workerCache[key] === worker) delete workerCache[key];
    });
  }

  const text = cleanOcrText(data && data.text ? data.text : '');
  return {
    text: text,
    confidence: data && typeof data.confidence === 'number' ? Math.round(data.confidence * 10) / 10 : 0,
    raw: data || null,
  };
}

/**
 * 무료 모드 전체 흐름: (필요하면 전처리) → OCR → 한국어 번역.
 * @param {HTMLCanvasElement|HTMLImageElement|string} image
 * @param {{
 *   preprocess?:'auto'|'gray'|'contrast'|'binary'|'off',
 *   ocrLang?:string, from?:string, to?:string, email?:string,
 *   onOcrProgress?:(p:{status:string,progress:number})=>void,
 *   onTranslateProgress?:(p:{done:number,total:number})=>void,
 *   fetchImpl?:Function, signal?:AbortSignal
 * }} [options]
 * @returns {Promise<{english:string, korean:string, confidence:number, engine:string, warnings:string[]}>}
 */
export async function recognizeAndTranslateFree(image, options) {
  const o = options || {};
  let prepared = image;
  if (o.preprocess && o.preprocess !== 'off' && typeof image !== 'string') {
    prepared = preprocessCanvas(image, { mode: o.preprocess });
  }

  const ocr = await recognizeFree(prepared, {
    lang: o.ocrLang || 'eng',
    onProgress: o.onOcrProgress,
  });
  if (!ocr.text) {
    return {
      english: '',
      korean: '',
      confidence: ocr.confidence,
      engine: 'free',
      warnings: ['글자를 찾지 못했습니다.'],
    };
  }

  const translation = await translateFree(ocr.text, {
    from: o.from || 'en',
    to: o.to || 'ko',
    email: o.email,
    fetchImpl: o.fetchImpl,
    signal: o.signal,
    onProgress: o.onTranslateProgress,
  });

  return {
    english: ocr.text,
    korean: translation.translated,
    confidence: ocr.confidence,
    engine: 'free-' + (translation.provider || 'mymemory'),
    warnings: translation.warnings,
  };
}

/* ============================================================================
 * 클립보드
 * ==========================================================================*/

/**
 * 글자를 클립보드에 복사합니다. Clipboard API 가 없으면 textarea 로 대체합니다.
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyToClipboard(text) {
  const value = String(text === null || text === undefined ? '' : text);
  if (!value) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch (err) {
      // 권한이 없으면 아래 대체 방법으로
    }
  }
  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-1000px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  textarea.setSelectionRange(0, value.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch (err) {
    ok = false;
  }
  document.body.removeChild(textarea);
  return ok;
}

/* ============================================================================
 * 네임스페이스 export
 * ==========================================================================*/

export const CamTranslate = {
  VERSION: VERSION,
  PROVIDERS: PROVIDERS,
  TESSERACT_CDN: TESSERACT_CDN,
  CamError: CamError,
  // 문자열
  decodeHtmlEntities: decodeHtmlEntities,
  cleanOcrText: cleanOcrText,
  chunkText: chunkText,
  // 이미지
  normalizeRect: normalizeRect,
  suggestScale: suggestScale,
  toDataUrl: toDataUrl,
  cropImage: cropImage,
  resizeImage: resizeImage,
  preprocessCanvas: preprocessCanvas,
  PREPROCESS_MODES: PREPROCESS_MODES,
  // 무료 번역
  translateFree: translateFree,
  // Vision
  buildVisionPrompt: buildVisionPrompt,
  parseVisionJson: parseVisionJson,
  parseDataUrl: parseDataUrl,
  buildProviderRequest: buildProviderRequest,
  extractProviderText: extractProviderText,
  recognizeWithVision: recognizeWithVision,
  // 무료 OCR
  loadTesseract: loadTesseract,
  recognizeFree: recognizeFree,
  recognizeAndTranslateFree: recognizeAndTranslateFree,
  releaseFreeWorker: releaseFreeWorker,
  // 편의
  copyToClipboard: copyToClipboard,
};

export default CamTranslate;
