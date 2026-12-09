# 카메라 번역 (cam-translate-ko)

카메라로 영어를 비추고, **원하는 부분만 손가락으로 골라** 한국어로 번역하는 웹 앱 + 재사용 가능한 JavaScript 라이브러리입니다.
서버(백엔드)가 없고, GitHub Pages 같은 정적 호스팅에 그대로 올려 PWA로 설치해 쓸 수 있습니다.

- 웹 앱: `index.html`
- 라이브러리: `src/cam-translate-lib.js` (의존성 없는 ES 모듈)

## 주요 기능

- **카메라 → 촬영 → 영역 드래그**: 얼린 화면 위에서 번역할 부분만 드래그해 고릅니다. (삼성 원형 검색처럼) 그냥 번역하면 화면 전체를 읽습니다.
- **두 가지 엔진**
  - **무료 엔진(기본)**: Tesseract.js(CDN)로 영어 OCR + 무료 번역 API(MyMemory, 예비 Google)로 한국어. API 키가 필요 없습니다.
  - **Vision 엔진(선택)**: OpenAI / Google Gemini / Anthropic Claude 에 크롭 이미지를 바로 보내 **영어 원문 + 한국어 번역을 한 번에** 받습니다. 키는 브라우저 `localStorage`에만 저장됩니다.
- **결과 화면**: 영어 원문과 한국어 번역을 각각 고칠 수 있는 입력창으로 보여 주고, **한글 복사 / 영어 복사** 버튼과 **자동 복사(한글·영어·끄기)** 설정을 제공합니다.
- **바로 다시 비추기**: 결과 화면에서 한 번에 카메라로 돌아갑니다.
- **PWA**: 매니페스트 + 서비스 워커. HTML은 Network-first(항상 최신), 정적 파일은 Cache-first(빠른 로드·오프라인).

## 쓰는 법 (웹 앱)

1. **HTTPS 주소**로 엽니다. (카메라는 `https://` 또는 `localhost`에서만 동작합니다. GitHub Pages는 HTTPS입니다.)
2. 브라우저가 카메라 권한을 물으면 **허용**합니다.
3. 영어에 카메라를 비추고 가운데 동그란 **셔터**를 누릅니다.
   - 카메라를 못 쓰는 상황이면 상단 **사진** 버튼으로 앨범 사진을 골라도 됩니다.
4. 얼린 화면에서 **번역할 부분을 손가락으로 드래그**합니다. 선택을 지우려면 **선택 해제**, 전체를 읽으려면 **전체 번역**.
5. **선택 영역 번역**을 누르면 잠시 뒤 영어 원문과 한국어 번역이 나옵니다.
6. **한글 복사 / 영어 복사**로 클립보드에 담습니다. 결과 글자는 직접 고쳐서 복사해도 됩니다.
7. **다시 비추기**로 카메라로 돌아가 다음 문장을 찍습니다.

### 설정(⚙)

| 항목 | 설명 |
| --- | --- |
| 번역 엔진 | 무료 / OpenAI / Gemini / Claude 중 선택 |
| API 키 | Vision 엔진을 고르면 입력칸이 나옵니다. 이 브라우저에만 저장(localStorage)되고 어디로도 전송되지 않습니다(해당 AI 제공자 호출 제외). |
| 모델 | `gpt-4o-mini`, `gemini-2.0-flash`, `claude-haiku-4-5` 등. 직접 입력도 가능합니다. |
| 무료 OCR 전처리 | 자동(그레이스케일+명암 보정) / 이진화 / 그레이스케일 / 끄기 |
| 자동 복사 | 끄기 / 한글 복사 / 영어 복사 — 번역이 끝나면 자동으로 클립보드에 넣습니다. |

### 홈 화면에 설치

- **Android(Chrome)**: 주소창 메뉴 → **앱 설치** 또는 **홈 화면에 추가**
- **iPhone(Safari)**: 공유 버튼 → **홈 화면에 추가**
- 설치 후에는 주소창 없이 전체 화면으로 열립니다.

### 내 컴퓨터에서 바로 켜기

```bash
cd cam-translate-ko
python3 -m http.server 8080
# 크롬에서 http://localhost:8080/ 열기 (localhost 는 카메라 허용)
```

휴대폰에서 보려면 GitHub Pages 같은 **HTTPS 주소**가 필요합니다. (`http://192.168.x.x` 같은 사설 주소는 카메라가 막힙니다.)

## 두 엔진 비교

| | 무료 엔진 (기본) | Vision 엔진 |
| --- | --- | --- |
| 준비물 | 없음 | 제공자 API 키 |
| 동작 | Tesseract.js OCR → 무료 번역 API | 이미지를 AI에 보내 OCR+번역을 한 번에 |
| 정확도 | 인쇄된 또렷한 글자에 강함, 손글씨·기울어진 글씨에 약함 | 흐린 사진·손글씨·표·메뉴판에 강함 |
| 비용 | 무료(MyMemory 하루 글자/단어 한도 있음) | 제공자 요금(이미지 1장, gpt-4o-mini 기준 매우 저렴) |
| 개인정보 | 무료 번역 API에 **텍스트만** 전송 | 크롭한 **이미지**가 해당 AI 제공자로 전송 |
| 속도 | 첫 실행 시 OCR 엔진·영어 데이터(수 MB)를 내려받고 이후엔 캐시, 보통 수 초 | 보통 2~5초 |

> 무료 번역은 MyMemory의 공개 한도(익명 기준 하루 수천 단어 수준)에 걸릴 수 있습니다. 한도에 걸리면 앱이 자동으로 Google 비공식 엔드포인트를 한 번 더 시도하고, 그래도 안 되면 안내 문구를 보여 줍니다. 긴 문서를 자주 번역한다면 Vision 엔진이 안정적입니다.

## 라이브러리로 쓰기

`src/cam-translate-lib.js`는 DOM에 의존하지 않는 순수 함수(문자열·요청 생성·응답 파싱)와 브라우저 Canvas 함수로 나뉘어 있습니다.
ES 모듈을 지원하는 환경(브라우저, Vite/webpack, Node의 ESM)에서 그대로 import 합니다.

```js
import CamTranslate from './src/cam-translate-lib.js';
// 또는: import { recognizeAndTranslateFree, recognizeWithVision } from './src/cam-translate-lib.js';
```

### 1) 무료 모드: 크롭 → OCR → 번역

```js
const canvas = CamTranslate.cropImage(videoOrCanvas, { x: 120, y: 80, w: 600, h: 220 });
const prepared = CamTranslate.preprocessCanvas(canvas, { mode: 'auto' });

const { english, korean, confidence } = await CamTranslate.recognizeAndTranslateFree(prepared, {
  onOcrProgress: (p) => {
    if (p.status === 'recognizing text') console.log('OCR', Math.round(p.progress * 100) + '%');
  },
});
console.log(english, korean, confidence);
```

### 2) Vision 모드: 이미지를 AI로

```js
const image = CamTranslate.toDataUrl(CamTranslate.resizeImage(canvas, 1536), {
  type: 'image/jpeg',
  quality: 0.9,
});

const result = await CamTranslate.recognizeWithVision({
  provider: 'openai',            // 'openai' | 'gemini' | 'claude'
  apiKey: 'sk-...',
  image,                          // data URL 또는 canvas
  targetLang: 'ko',
  timeoutMs: 60000,
});
console.log(result.english, result.korean, result.model, result.usage);
```

### 3) 번역만 필요할 때

```js
const { translated, provider, warnings } = await CamTranslate.translateFree(
  'No parking. Tow-away zone.',
  { from: 'en', to: 'ko' }
);
```

### 4) 직접 요청을 만들고 싶을 때

```js
const request = CamTranslate.buildProviderRequest({
  provider: 'claude',
  apiKey,
  image,
  model: 'claude-haiku-4-5',
});
// request = { url, headers, body } → fetch(request.url, { method: 'POST', headers: request.headers, body: request.body })
const raw = '```json\n{"english":"Exit","korean":"출구"}\n```';
CamTranslate.parseVisionJson(raw); // { english: 'Exit', korean: '출구', translation: '출구' }
```

### API 요약

| 함수 | 설명 |
| --- | --- |
| `cropImage(source, rect?, opts?)` | 캔버스/이미지/비디오에서 영역을 잘라 새 캔버스로. 작은 영역은 자동 확대(최대 2.5배) |
| `preprocessCanvas(canvas, {mode})` | `auto` / `gray` / `contrast` / `binary` / `off` 전처리 |
| `resizeImage(source, maxSize)` | 긴 변을 `maxSize` 이하로 줄인 캔버스 (Vision 토큰 절약) |
| `toDataUrl(image, {type, quality})` | data URL 변환 |
| `normalizeRect(rect, bounds)` | 사각형을 이미지 안으로 정리(음수 크기 뒤집기, 경계 자르기) |
| `recognizeFree(image, opts?)` | Tesseract.js OCR만. `{ text, confidence }` |
| `translateFree(text, opts?)` | 무료 번역. 긴 글은 문장 단위로 나눠 순서대로 요청. `{ translated, provider, chunks, warnings }` |
| `recognizeAndTranslateFree(image, opts?)` | 전처리→OCR→번역 한 번에. `{ english, korean, confidence, warnings }` |
| `buildVisionPrompt({targetLang})` | Vision용 프롬프트 문자열 |
| `parseVisionJson(raw)` | 코드펜스/설명/후행 쉼표가 섞인 응답도 파싱. `{ english, korean, translation }` |
| `buildProviderRequest({provider, apiKey, image, model?, targetLang?})` | 제공자별 `{ url, headers, body }` |
| `recognizeWithVision({provider, apiKey, image, ...})` | Vision 호출 + 파싱. `{ english, korean, provider, model, raw, usage }` |
| `extractProviderText(provider, json)` | 제공자 응답 JSON에서 텍스트만 추출 |
| `copyToClipboard(text)` | Clipboard API + textarea 폴백 |
| `loadTesseract()`, `releaseFreeWorker(lang?)` | OCR 엔진 로드/해제 (워커는 언어별로 재사용) |
| `CamTranslate.PROVIDERS` | 제공자별 기본 모델·키 발급 링크 정보 |
| `CamTranslate.CamError` | `code`로 분기하는 공통 오류 클래스 |

### 오류 코드

| code | 뜻 / 대처 |
| --- | --- |
| `NO_API_KEY` | Vision 엔진에 키가 없음 → 설정에서 입력 |
| `HTTP_401` / `HTTP_403` | 키가 틀렸거나 권한·결제 설정 문제 |
| `HTTP_429` | 제공자 사용량 한도 → 잠시 뒤 재시도 |
| `TRANSLATE_QUOTA` | MyMemory 무료 한도 소진 → Vision 엔진 사용 또는 다음 날 |
| `TRANSLATE_FAILED` / `TRANSLATE_EMPTY` | 번역 API 오류/빈 응답 |
| `OCR_INIT` / `OCR_FAILED` / `TESSERACT_LOAD` | OCR 엔진 로드·인식 실패(주로 네트워크) |
| `OCR_EMPTY` | 글자를 찾지 못함(앱 자체 코드) |
| `VISION_PARSE` | AI 응답이 JSON이 아님 |
| `VISION_BLOCKED` | 제공자가 이미지를 거부(안전 필터) |
| `VISION_NETWORK` / `VISION_TIMEOUT` | AI 서버 연결 실패 / 응답 지연 |
| `TRANSLATE_NETWORK` | 번역 API 연결 실패 |
| `NO_IMAGE` / `BAD_IMAGE` / `NO_CANVAS` | 입력 이미지 문제 |

## 개인정보와 보안

- 무료 엔진: 이미지는 기기 안에서만 처리되고, **인식된 영어 텍스트만** 무료 번역 API로 전송됩니다.
- Vision 엔진: **크롭한 이미지**가 선택한 제공자(OpenAI/Google/Anthropic)로 전송됩니다. 민감한 문서·신분증은 Vision 엔진 사용을 피하세요.
- API 키는 이 브라우저의 `localStorage`에만 저장되며, 이 앱에는 서버가 없습니다. 공용 기기에서는 사용 후 키를 지우세요.
- 서비스 워커는 같은 출처 파일만 캐시하고, 외부 API·CDN 요청은 가로채지 않습니다.

## 파일 구조

```
cam-translate-ko/
├── index.html               # 모바일 우선 PWA UI (라이브러리를 import)
├── src/cam-translate-lib.js # 재사용 라이브러리 (ES 모듈)
├── sw.js                    # 서비스 워커 (HTML Network-first, 정적 Cache-first)
├── manifest.webmanifest     # PWA 매니페스트
├── icon-192.png / icon-512.png / icon-maskable-512.png
├── tests/
│   ├── index.html           # 브라우저에서 여는 테스트 결과 페이지
│   └── run-tests.js         # 단위 테스트 39개
├── package.json
└── README.md
```

## 테스트

`tests/index.html`을 브라우저에서 열면 바로 실행됩니다(외부 의존성 없음).
문자열 처리, 청킹, Vision JSON 파싱(코드펜스·후행 쉼표·라벨 형식), 제공자별 요청 형태·헤더, 응답 파싱, 무료 번역 폴백과 한도 처리, 캔버스 크롭·전처리까지 검사합니다.

```bash
# 아무 정적 서버나 사용
python3 -m http.server 8080
# → http://localhost:8080/tests/index.html
```

## 처음 올리기 (GitHub Pages)

1. GitHub에서 **빈 저장소**를 만듭니다: 이름 `cam-translate-ko`, Public, README/.gitignore 없이.
2. 이 폴더에서:
   ```bash
   git init -b main
   git add -A && git commit -m "카메라 번역 PWA"
   git remote add origin https://github.com/<아이디>/cam-translate-ko.git
   git push -u origin main
   ```
3. 저장소 **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `(root)` → Save**.
4. 1~2분 뒤 `https://<아이디>.github.io/cam-translate-ko/` 가 열립니다. (HTTPS라 카메라 동작)

## 수정 후 배포할 때

- `sw.js`의 `CACHE_NAME`(예: `cam-translate-v1`)을 올려야 설치된 폰에 새 버전이 반영됩니다.
- 정적 파일만 있으므로 `main` 브랜치에 올리고 GitHub Pages를 `main` / `/`로 설정하면 끝입니다.

## 알려진 한계

- 무료 OCR은 **또렷한 인쇄체**에 강하고, 손글씨·심하게 기울어진 글씨·세로쓰기에는 약합니다. 그런 사진은 Vision 엔진이 훨씬 낫습니다.
- iPhone Safari는 메모리가 빠듯해 아주 큰 사진(수천만 화소)에서 OCR이 느려질 수 있습니다. 앱이 크롭 시 자동으로 확대/축소합니다.
- 무료 번역 API는 비공식·공개 엔드포인트라 예고 없이 한도나 정책이 바뀔 수 있습니다.
- Vision API 키는 브라우저에 저장되므로, 키를 공유하는 서비스(다수 사용자용)에는 서버 프록시가 필요합니다.
