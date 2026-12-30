# ADR-015: An Installable App Whose Worker Stores Only an Offline Notice

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted — 2026-12-30. Design: section 7 of [the design document](../superpowers/specs/2026-12-30-ui-cleanup-font-pwa-design.md).

## Context

The dashboard should be installable on phones and PCs. An installed app opens in its own window without the address bar, so a lost connection needs an explanation inside the app. The pages show the names, addresses and traffic of the monitored environment, and every one of them needs a login.

| Approach | For | Against |
|---|---|---|
| 1. A manifest only | Nothing to maintain | Without a connection the browser shows its own error page |
| 2. A manifest and a service worker that knows one offline page | The user sees what is wrong, and no data stays on the device | A service worker has to be maintained |
| 3. Pages and answers stored as well | The last values can be read offline | Operational data opens without a login, also after a logout, and old values can be mistaken for current ones |

## Decision

Approach 2.

- `app/public/sw.js` handles page navigations outside `/api/` and nothing else. It asks the network, and only when that call fails does it answer with `/offline.html`. Every answer of the server passes unchanged: a redirect to the login, a 401 and a 502 look as they do without the worker.
- The only thing it ever writes to a cache is `/offline.html`, at its installation. It fetches the page without cookies and refuses redirects, so a page of a logged-in user cannot get there.
- The cache is named after the content of `offline.html`. A changed page is a changed worker, which browsers then fetch again, and a test fails while the two differ. A new version takes over at once and removes the older caches of this app.
- `/manifest.webmanifest` and `/offline.html` join the paths that open without a login, by exact path. Browsers fetch the manifest without cookies even for a logged-in user. `/sw.js` and the icons were open before, by the rule for static files. None of them says anything about the environment.
- `/sw.js` is sent with `Cache-Control: no-cache`. It is registered in production builds only, and not on `/login` and `/chat-popup`.
- The settings page has the only offer to install. The banner that a browser would show over the page is suppressed.

## Consequences

- Offline, the app shows the notice and no values. A page that is already open keeps its values until the user leaves it, as before.
- Links to `/api/auth/*`, such as the login button, are not handled: without a connection they show the error page of the browser.
- A change to `offline.html` needs the new cache name in `sw.js`. The failing test prints it.
- The notice cannot use `t()` or the font of the app. It carries both languages itself and reads the saved language and theme of the app.
- The decision is about the service worker. What the pages keep in the browser themselves (settings, topology positions, the chat of an open tab) is as before.
- A worker outlives a rollback to an image without `sw.js`: browsers keep the last one, which only adds the notice. To remove it, release a `sw.js` that calls `self.registration.unregister()`.
- The login round trip of an app installed on an iPhone can only be checked on a device.

---

<a id="korean"></a>

# 한국어

## Status

승인됨(2026-12-30). 설계는 [설계 문서](../superpowers/specs/2026-12-30-ui-cleanup-font-pwa-design.md)의 7절에 있습니다.

## Context

대시보드를 휴대폰과 PC에 앱으로 설치할 수 있어야 합니다. 설치한 앱은 주소창 없는 별도 창으로 열리므로 연결이 끊기면 앱 안에서 알려야 합니다. 화면에는 모니터링하는 환경의 이름, 주소, 통신량이 나오고 모든 화면에 로그인이 필요합니다.

| 방식 | 장점 | 단점 |
|---|---|---|
| 1. 설치 정보만 둔다 | 관리할 것이 없다 | 연결이 끊기면 브라우저의 오류 화면이 나온다 |
| 2. 설치 정보와 오프라인 안내 하나만 아는 서비스 워커를 둔다 | 무엇이 문제인지 알 수 있고 기기에 데이터가 남지 않는다 | 서비스 워커를 관리해야 한다 |
| 3. 화면과 응답까지 저장한다 | 오프라인에서도 마지막 값을 본다 | 로그아웃한 뒤에도 로그인 없이 운영 데이터가 보이고 오래된 값을 현재 값으로 볼 수 있다 |

## Decision

방식 2를 선택했습니다.

- `app/public/sw.js`는 `/api/` 밖의 화면 이동만 처리합니다. 먼저 네트워크로 요청하고 그 호출이 실패했을 때만 `/offline.html`로 답합니다. 서버의 응답은 모두 그대로 전달하므로 로그인으로 가는 이동, 401, 502는 워커가 없을 때와 똑같이 보입니다.
- 캐시에 쓰는 것은 설치할 때 저장하는 `/offline.html` 하나입니다. 쿠키 없이 요청하고 다른 주소로 이동하는 응답은 거부하므로 로그인한 사용자의 화면이 저장되지 않습니다.
- 캐시 이름은 `offline.html`의 내용으로 정합니다. 안내가 바뀌면 워커도 바뀌어 브라우저가 둘 다 다시 받으며 둘이 맞지 않으면 테스트가 실패합니다. 새 버전은 바로 적용되고 이 앱의 이전 캐시를 지웁니다.
- 로그인 없이 열리는 주소에 `/manifest.webmanifest`와 `/offline.html`을 정확한 경로로 추가했습니다. 브라우저는 로그인한 사용자라도 설치 정보를 쿠키 없이 요청합니다. `/sw.js`와 아이콘은 정적 파일 규칙으로 이미 열려 있었습니다. 어느 파일에도 환경 정보는 없습니다.
- `/sw.js`는 `Cache-Control: no-cache`로 보냅니다. 운영 빌드에서만 등록하고 `/login`과 `/chat-popup`에서는 등록하지 않습니다.
- 설치 안내는 설정 화면에만 있습니다. 브라우저가 화면 위에 표시하는 설치 배너는 막습니다.

## Consequences

- 연결이 끊기면 앱은 안내만 보여 주고 값은 보여 주지 않습니다. 이미 열려 있는 화면의 값은 지금까지처럼 화면을 떠날 때까지 남습니다.
- 로그인 버튼처럼 `/api/auth/*`로 가는 링크는 처리하지 않습니다. 연결이 없으면 브라우저의 오류 화면이 나옵니다.
- `offline.html`을 고치면 `sw.js`의 캐시 이름도 바꿔야 합니다. 실패한 테스트가 새 이름을 알려 줍니다.
- 안내 화면은 `t()`와 앱의 글꼴을 쓸 수 없습니다. 두 언어의 문구를 직접 포함하고 앱에 저장한 언어와 테마를 읽습니다.
- 이 결정은 서비스 워커에만 해당합니다. 화면이 브라우저에 직접 저장하는 값(설정, 토폴로지 위치, 열린 탭의 대화)은 이전과 같습니다.
- `sw.js`가 없는 이미지로 되돌려도 브라우저에는 마지막 워커가 남으며 이 워커는 안내를 보여 주는 일만 합니다. 없애려면 `self.registration.unregister()`를 호출하는 `sw.js`를 배포합니다.
- iPhone에 설치한 앱의 로그인 왕복은 기기에서만 확인할 수 있습니다.
