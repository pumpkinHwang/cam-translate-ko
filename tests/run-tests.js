/* 카메라 번역 라이브러리 단위 테스트
 * 브라우저에서 tests/index.html 을 열면 그대로 실행됩니다.
 * 외부 의존성 없이 문서 객체와 fetch 만 흉내 내어 검사합니다.
 */
import * as Lib from '../src/cam-translate-lib.js';
import CamTranslate, {
  CamError,
  PROVIDERS,
  VERSION,
  buildProviderRequest,
  buildVisionPrompt,
  chunkText,
  cleanOcrText,
  cropImage,
  decodeHtmlEntities,
  extractProviderText,
  normalizeRect,
  parseDataUrl,
  parseVisionJson,
  preprocessCanvas,
  recognizeWithVision,
  translateFree,
} from '../src/cam-translate-lib.js';

const tests = [];
const test = (name, fn, options) => tests.push({ name, fn, options: options || {} });
const assert = (condition, message) => {
  if (!condition) throw new Error(message || '조건이 거짓입니다');
};
const equal = (actual, expected, message) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error((message || '값이 다릅니다') + ' — 기대 ' + b + ', 실제 ' + a);
};

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const DATA_URL = 'data:image/png;base64,' + PNG_BASE64;

function mockResponse(body, status) {
  const code = status || 200;
  return {
    ok: code < 400,
    status: code,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

function jsonRequest(body) {
  return JSON.parse(body);
}

/* ── 문자열 ─────────────────────────────────────────────────────── */

test('VERSION 은 문자열', () => {
  assert(typeof VERSION === 'string' && VERSION.length > 0, 'VERSION 이 비어 있습니다');
});

test('decodeHtmlEntities: 이름/10진/16진 엔티티를 되돌린다', () => {
  equal(decodeHtmlEntities('&quot;Hi&quot; &amp; &#39;ok&#39; &#x2F;'), '"Hi" & \'ok\' /');
  equal(decodeHtmlEntities('모르는 &unknown; 엔티티는 그대로'), '모르는 &unknown; 엔티티는 그대로');
  equal(decodeHtmlEntities(null), '');
});

test('cleanOcrText: CRLF/줄 끝 공백/과한 빈 줄 정리', () => {
  equal(cleanOcrText('Hello  \r\nWorld\r\n\r\n\r\n\r\nEnd  '), 'Hello\nWorld\n\nEnd');
  equal(cleanOcrText(''), '');
});

test('chunkText: 짧은 글은 한 덩어리, 빈 글은 빈 배열', () => {
  equal(chunkText('Hello world'), ['Hello world']);
  equal(chunkText('   '), []);
});

test('chunkText: 긴 글을 limit 이하로 나누고 모든 단어를 보존', () => {
  const sentence = 'Camera translation makes menus readable for everyone. ';
  const text = sentence.repeat(30).trim();
  const chunks = chunkText(text, 120);
  assert(chunks.length > 1, '긴 글이 나뉘지 않았습니다');
  chunks.forEach((chunk) => {
    assert(chunk.length <= 120, '청크가 limit 을 넘었습니다: ' + chunk.length);
  });
  const joined = chunks.join(' ');
  const words = text.split(/\s+/);
  const joinedWords = joined.split(/\s+/);
  equal(joinedWords.length, words.length, '단어 수가 달라졌습니다');
  assert(joinedWords[joinedWords.length - 1] === words[words.length - 1], '마지막 단어가 사라졌습니다');
});

test('normalizeRect: 음수 크기를 뒤집고 경계를 넘지 않는다', () => {
  equal(normalizeRect({ x: 80, y: 40, w: -30, h: -10 }, { width: 100, height: 50 }), {
    x: 50,
    y: 30,
    w: 30,
    h: 10,
  });
  equal(normalizeRect({ x: 90, y: 45, w: 100, h: 100 }, { width: 100, height: 50 }), {
    x: 90,
    y: 45,
    w: 10,
    h: 5,
  });
  equal(normalizeRect(null, { width: 30, height: 20 }), { x: 0, y: 0, w: 0, h: 0 });
});

test('parseDataUrl: 데이터 URL 을 검사한다', () => {
  const parsed = parseDataUrl(DATA_URL);
  assert(parsed.mimeType === 'image/png', 'MIME 이 다릅니다');
  assert(parsed.base64 === PNG_BASE64, 'base64 본문이 다릅니다');
  let threw = false;
  try {
    parseDataUrl('https://example.com/a.png');
  } catch (err) {
    threw = err instanceof CamError && err.code === 'BAD_IMAGE';
  }
  assert(threw, '이미지가 아닌 URL 에서 CamError(BAD_IMAGE) 가 나지 않았습니다');
});

/* ── Vision 프롬프트/파싱 ───────────────────────────────────────── */

test('buildVisionPrompt: 한국어 키와 JSON 형식을 요구한다', () => {
  const prompt = buildVisionPrompt({ targetLang: 'ko' });
  assert(prompt.indexOf('"english"') >= 0, 'english 키가 없습니다');
  assert(prompt.indexOf('"korean"') >= 0, 'korean 키가 없습니다');
  assert(prompt.indexOf('한국어') >= 0, '한국어 번역 지시가 없습니다');
  assert(prompt.indexOf('JSON') >= 0, 'JSON 지시가 없습니다');
});

test('buildVisionPrompt: 한국어가 아닌 대상 언어는 translation 키를 쓴다', () => {
  const prompt = buildVisionPrompt({ targetLang: 'ja' });
  assert(prompt.indexOf('"translation"') >= 0, 'translation 키가 없습니다');
  assert(prompt.indexOf('일본어') >= 0, '일본어 지시가 없습니다');
});

test('parseVisionJson: 순수 JSON', () => {
  const parsed = parseVisionJson('{"english":"Hello","korean":"안녕"}');
  equal(parsed.english, 'Hello');
  equal(parsed.korean, '안녕');
  equal(parsed.translation, '안녕');
});

test('parseVisionJson: ```json 코드펜스와 앞뒤 설명', () => {
  const raw = 'Sure! Here you go:\n```json\n{\n  "english": "No parking",\n  "korean": "주차 금지"\n}\n```\nAnything else?';
  const parsed = parseVisionJson(raw);
  equal(parsed.english, 'No parking');
  equal(parsed.korean, '주차 금지');
});

test('parseVisionJson: 후행 쉼표와 중첩 result 객체', () => {
  const parsed = parseVisionJson('{"result": {"english": "Exit", "korean": "출구",},}');
  equal(parsed.english, 'Exit');
  equal(parsed.korean, '출구');
});

test('parseVisionJson: 키 이름 대소문자/별칭 허용', () => {
  const parsed = parseVisionJson('{"English":"Push","translation":"미시오"}');
  equal(parsed.english, 'Push');
  equal(parsed.korean, '미시오');
});

test('parseVisionJson: JSON 이 아니어도 라벨 형식이면 살린다', () => {
  const parsed = parseVisionJson('english: Thank you\nkorean: 감사합니다');
  equal(parsed.english, 'Thank you');
  equal(parsed.korean, '감사합니다');
});

test('parseVisionJson: 번역문이 없으면 빈 문자열로 둔다', () => {
  const parsed = parseVisionJson('{"english":"Push"}');
  equal(parsed.english, 'Push');
  equal(parsed.korean, '');
});

test('parseVisionJson: 해석 불가면 CamError(VISION_PARSE)', () => {
  let code = '';
  try {
    parseVisionJson('이미지가 흐려서 읽을 수 없습니다.');
  } catch (err) {
    code = err.code;
  }
  equal(code, 'VISION_PARSE');
});

test('parseVisionJson: 문자열이 아니면 CamError', () => {
  let code = '';
  try {
    parseVisionJson({ english: 'x' });
  } catch (err) {
    code = err.code;
  }
  equal(code, 'VISION_PARSE');
});

/* ── Vision 요청/응답 ──────────────────────────────────────────── */

test('buildProviderRequest: OpenAI 요청 형태', () => {
  const request = buildProviderRequest({
    provider: 'openai',
    apiKey: 'sk-test',
    image: DATA_URL,
    model: 'gpt-4o-mini',
  });
  equal(request.url, 'https://api.openai.com/v1/chat/completions');
  equal(request.headers.Authorization, 'Bearer sk-test');
  const body = jsonRequest(request.body);
  equal(body.model, 'gpt-4o-mini');
  equal(body.response_format.type, 'json_object');
  equal(body.messages[1].content[1].image_url.url, DATA_URL);
  assert(body.messages[1].content[0].text.indexOf('korean') >= 0, '프롬프트가 본문에 없습니다');
});

test('buildProviderRequest: Gemini 요청 형태', () => {
  const request = buildProviderRequest({
    provider: 'gemini',
    apiKey: 'AIza-test',
    image: DATA_URL,
    model: 'gemini-2.0-flash',
  });
  assert(
    request.url.indexOf('models/gemini-2.0-flash:generateContent') > 0,
    '모델 경로가 다릅니다: ' + request.url
  );
  equal(request.headers['x-goog-api-key'], 'AIza-test');
  const body = jsonRequest(request.body);
  equal(body.contents[0].parts[1].inline_data.mime_type, 'image/png');
  equal(body.contents[0].parts[1].inline_data.data, PNG_BASE64);
  equal(body.generationConfig.responseMimeType, 'application/json');
});

test('buildProviderRequest: Claude 요청 형태(브라우저 직접 호출 헤더)', () => {
  const request = buildProviderRequest({
    provider: 'claude',
    apiKey: 'sk-ant-test',
    image: DATA_URL,
    model: 'claude-haiku-4-5',
  });
  equal(request.url, 'https://api.anthropic.com/v1/messages');
  equal(request.headers['x-api-key'], 'sk-ant-test');
  equal(request.headers['anthropic-version'], '2023-06-01');
  equal(request.headers['anthropic-dangerous-direct-browser-access'], 'true');
  const body = jsonRequest(request.body);
  equal(body.messages[0].content[0].type, 'image');
  equal(body.messages[0].content[0].source.media_type, 'image/png');
  equal(body.max_tokens, 1200);
});

test('buildProviderRequest: 키가 없으면 CamError(NO_API_KEY)', () => {
  let code = '';
  try {
    buildProviderRequest({ provider: 'openai', image: DATA_URL });
  } catch (err) {
    code = err.code;
  }
  equal(code, 'NO_API_KEY');
});

test('buildProviderRequest: 모르는 제공자는 CamError(BAD_PROVIDER)', () => {
  let code = '';
  try {
    buildProviderRequest({ provider: 'midjourney', apiKey: 'x', image: DATA_URL });
  } catch (err) {
    code = err.code;
  }
  equal(code, 'BAD_PROVIDER');
});

test('PROVIDERS 기본 모델이 기획과 같다', () => {
  equal(PROVIDERS.openai.defaultModel, 'gpt-4o-mini');
  equal(PROVIDERS.gemini.defaultModel, 'gemini-2.0-flash');
  equal(PROVIDERS.claude.defaultModel, 'claude-haiku-4-5');
});

test('recognizeWithVision(OpenAI): 코드펜스 응답을 파싱하고 요청을 검증', async () => {
  let captured = null;
  const fetchImpl = async (url, init) => {
    captured = { url, init };
    return mockResponse({
      choices: [{ message: { content: '```json\n{"english":"Open 24 hours","korean":"24시간 영업"}\n```' } }],
      usage: { total_tokens: 812 },
    });
  };
  const result = await recognizeWithVision({
    provider: 'openai',
    apiKey: 'sk-test',
    image: DATA_URL,
    fetchImpl,
  });
  equal(result.english, 'Open 24 hours');
  equal(result.korean, '24시간 영업');
  equal(result.provider, 'openai');
  equal(result.model, 'gpt-4o-mini');
  assert(result.usage && result.usage.total_tokens === 812, 'usage 가 전달되지 않았습니다');
  equal(captured.url, 'https://api.openai.com/v1/chat/completions');
  equal(captured.init.method, 'POST');
});

test('recognizeWithVision(Claude): content 배열을 합쳐 파싱', async () => {
  const fetchImpl = async () =>
    mockResponse({ content: [{ type: 'text', text: '{"english":"Sold out","korean":"매진"}' }] });
  const result = await recognizeWithVision({
    provider: 'claude',
    apiKey: 'sk-ant',
    image: DATA_URL,
    fetchImpl,
  });
  equal(result.english, 'Sold out');
  equal(result.korean, '매진');
});

test('recognizeWithVision(Gemini): candidates parts 를 합쳐 파싱', async () => {
  const fetchImpl = async () =>
    mockResponse({
      candidates: [{ content: { parts: [{ text: '{"english":"Restroom"' }, { text: ',"korean":"화장실"}' }] } }],
    });
  const result = await recognizeWithVision({
    provider: 'gemini',
    apiKey: 'AIza',
    image: DATA_URL,
    fetchImpl,
  });
  equal(result.english, 'Restroom');
  equal(result.korean, '화장실');
});

test('recognizeWithVision: 401 은 CamError(HTTP_401)', async () => {
  const fetchImpl = async () => mockResponse({ error: { message: 'invalid key' } }, 401);
  let code = '';
  try {
    await recognizeWithVision({ provider: 'openai', apiKey: 'bad', image: DATA_URL, fetchImpl });
  } catch (err) {
    code = err.code;
  }
  equal(code, 'HTTP_401');
});

test('recognizeWithVision: 429 는 CamError(HTTP_429)', async () => {
  const fetchImpl = async () => mockResponse({ error: { message: 'rate limit' } }, 429);
  let code = '';
  try {
    await recognizeWithVision({ provider: 'openai', apiKey: 'k', image: DATA_URL, fetchImpl });
  } catch (err) {
    code = err.code;
  }
  equal(code, 'HTTP_429');
});

test('recognizeWithVision: 네트워크 실패는 CamError(VISION_NETWORK)', async () => {
  const fetchImpl = async () => {
    throw new TypeError('Failed to fetch');
  };
  let code = '';
  try {
    await recognizeWithVision({ provider: 'openai', apiKey: 'k', image: DATA_URL, fetchImpl });
  } catch (err) {
    code = err.code;
  }
  equal(code, 'VISION_NETWORK');
});

test('extractProviderText: Gemini 안전 차단은 CamError(VISION_BLOCKED)', () => {
  let code = '';
  try {
    extractProviderText('gemini', { promptFeedback: { blockReason: 'SAFETY' } });
  } catch (err) {
    code = err.code;
  }
  equal(code, 'VISION_BLOCKED');
});

test('extractProviderText: 빈 응답은 CamError(VISION_EMPTY)', () => {
  let code = '';
  try {
    extractProviderText('openai', { choices: [] });
  } catch (err) {
    code = err.code;
  }
  equal(code, 'VISION_EMPTY');
});

/* ── 무료 번역 ─────────────────────────────────────────────────── */

test('translateFree: MyMemory 응답을 디코드해 돌려준다', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return mockResponse({
      responseStatus: 200,
      responseData: { translatedText: '&quot;주차 금지&quot; 구역' },
    });
  };
  const result = await translateFree('"No parking" zone', { fetchImpl });
  equal(result.translated, '"주차 금지" 구역');
  equal(result.provider, 'mymemory');
  equal(result.chunks, 1);
  assert(calls[0].indexOf('api.mymemory.translated.net') > 0, 'MyMemory 를 부르지 않았습니다');
  assert(calls[0].indexOf('langpair=en%7Cko') > 0, '언어쌍이 없습니다: ' + calls[0]);
});

test('translateFree: 긴 글은 나눠 요청하고 진행률을 알린다', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    return mockResponse({ responseStatus: 200, responseData: { translatedText: '번역' } });
  };
  const progress = [];
  const text = ('Fresh coffee and warm bread every morning. ').repeat(25).trim();
  const result = await translateFree(text, {
    fetchImpl,
    maxChunk: 100,
    onProgress: (p) => progress.push(p.done + '/' + p.total),
  });
  assert(urls.length > 1, '요청이 나뉘지 않았습니다');
  equal(result.chunks, urls.length);
  equal(progress[progress.length - 1], urls.length + '/' + urls.length);
  urls.forEach((url) => {
    const q = decodeURIComponent(url.split('q=')[1].split('&')[0]);
    assert(q.length <= 100, '요청 chunk 가 100자를 넘습니다: ' + q.length);
  });
});

test('translateFree: MyMemory 한도 초과면 Google 예비 경로로 넘어간다', async () => {
  const fetchImpl = async (url) => {
    if (url.indexOf('mymemory') > 0) {
      return mockResponse({
        responseStatus: 403,
        responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY' },
      });
    }
    return mockResponse([[['안녕하세요', 'Hello', null, null, 10]], null, 'en']);
  };
  const result = await translateFree('Hello', { fetchImpl });
  equal(result.translated, '안녕하세요');
  equal(result.provider, 'google');
});

test('translateFree: 두 경로 모두 실패하면 한도/과다 오류를 우선해 알린다', async () => {
  const fetchImpl = async (url) => mockResponse('server error', url.indexOf('mymemory') > 0 ? 429 : 500);
  let code = '';
  try {
    await translateFree('Hello', { fetchImpl });
  } catch (err) {
    code = err.code;
  }
  equal(code, 'HTTP_429');
});

test('translateFree: 네트워크 실패는 CamError(TRANSLATE_NETWORK)', async () => {
  const fetchImpl = async () => {
    throw new TypeError('Failed to fetch');
  };
  let code = '';
  try {
    await translateFree('Hello', { fetchImpl });
  } catch (err) {
    code = err.code;
  }
  equal(code, 'TRANSLATE_NETWORK');
});

test('translateFree: 빈 문자열은 요청 없이 빈 결과', async () => {
  let called = false;
  const result = await translateFree('   ', {
    fetchImpl: async () => {
      called = true;
      return mockResponse({});
    },
  });
  equal(result.translated, '');
  equal(called, false);
});

/* ── 캔버스(브라우저) ──────────────────────────────────────────── */

test(
  'cropImage: 영역을 자르고 작은 영역은 확대한다',
  () => {
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 200, 100);
    ctx.fillStyle = '#000000';
    ctx.fillRect(50, 25, 100, 50);

    const crop = cropImage(canvas, { x: 50, y: 25, w: 100, h: 50 }, { minWidth: 200, maxScale: 2 });
    equal([crop.width, crop.height], [200, 100]);
    const pixel = crop.getContext('2d').getImageData(10, 10, 1, 1).data;
    assert(pixel[0] === 0 && pixel[1] === 0 && pixel[2] === 0, '자른 영역이 검정이 아닙니다');
  },
  { browserOnly: true }
);

test(
  'preprocessCanvas: 그레이스케일 모드는 R=G=B 로 만든다',
  () => {
    const canvas = document.createElement('canvas');
    canvas.width = 10;
    canvas.height = 10;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgb(200, 60, 20)';
    ctx.fillRect(0, 0, 10, 10);
    const out = preprocessCanvas(canvas, { mode: 'gray' });
    const d = out.getContext('2d').getImageData(5, 5, 1, 1).data;
    assert(d[0] === d[1] && d[1] === d[2], '그레이스케일이 아닙니다: ' + d[0] + ',' + d[1] + ',' + d[2]);
    assert(d[0] > 80 && d[0] < 140, '밝기 변환이 이상합니다: ' + d[0]);
  },
  { browserOnly: true }
);

/* ── 묶음 export ───────────────────────────────────────────────── */

test('CamTranslate 네임스페이스가 모든 공개 함수를 담는다', () => {
  const expected = [
    'VERSION',
    'PROVIDERS',
    'CamError',
    'chunkText',
    'decodeHtmlEntities',
    'cleanOcrText',
    'normalizeRect',
    'cropImage',
    'resizeImage',
    'toDataUrl',
    'preprocessCanvas',
    'translateFree',
    'buildVisionPrompt',
    'parseVisionJson',
    'buildProviderRequest',
    'recognizeWithVision',
    'loadTesseract',
    'recognizeFree',
    'recognizeAndTranslateFree',
    'copyToClipboard',
  ];
  expected.forEach((key) => {
    assert(CamTranslate[key] !== undefined, 'CamTranslate.' + key + ' 가 없습니다');
  });
  equal(CamTranslate.VERSION, VERSION);
});

test('기본 export 와 네임스페이스가 같다', () => {
  assert(Lib.default === Lib.CamTranslate, 'default export 가 CamTranslate 와 다릅니다');
  equal(Lib.default.VERSION, VERSION);
});

/* ── 실행기 ────────────────────────────────────────────────────── */

export async function runTests() {
  const results = [];
  for (let i = 0; i < tests.length; i += 1) {
    const item = tests[i];
    if (item.options.browserOnly && typeof document === 'undefined') continue;
    const started = performance.now();
    try {
      await item.fn();
      results.push({ name: item.name, ok: true, ms: Math.round(performance.now() - started) });
    } catch (err) {
      results.push({
        name: item.name,
        ok: false,
        ms: Math.round(performance.now() - started),
        error: err && err.stack ? err.stack : String(err),
      });
    }
  }
  const failed = results.filter((r) => !r.ok).length;
  return { total: results.length, passed: results.length - failed, failed, results };
}

export const testNames = tests.map((t) => t.name);
